"""`PATCH /me/profile`, `POST /me/avatar` e os campos novos do perfil (EDTS-383)."""

import io

from PIL import Image

from app.repositories.listings import SellerAddress
from app.repositories.profiles import PublicProfile
from tests.scenario import BUYER, OTHER, SELLER, Scenario


def cenario() -> Scenario:
    s = Scenario()
    s.services.profiles.profiles[SELLER] = PublicProfile("Lucas M.", bio="Monto PCs.", verified=True)
    return s


def imagem(tamanho=(64, 48)) -> bytes:
    buffer = io.BytesIO()
    Image.new("RGB", tamanho, (30, 120, 200)).save(buffer, "PNG")
    return buffer.getvalue()


def avatar(s: Scenario, conteudo: bytes, user=SELLER):
    return s.client.post(
        "/api/v1/me/avatar", headers=s.headers(user),
        files={"file": ("foto.png", conteudo, "image/png")},
    )


def test_perfil_traz_os_campos_que_o_app_espera():
    s = cenario()
    s.app.state.listings.addresses[SELLER] = SellerAddress("Zona 7", "Maringá", "PR", -23.4, -51.9)
    body = s.get("/me/profile", SELLER).json()
    assert body["region"] == "Zona 7, Maringá – PR"
    assert body["emailMasked"] == "an•••@example.com"
    assert body["emailVerified"] is True and body["twoFactorEnabled"] is False
    assert body["coins"] == 0 and body["esg"] == {"kgAvoided": 0.0, "badges": []}
    assert body["reputation"]["criteria"] == [] and isinstance(body["version"], int)
    assert s.get(f"/users/{SELLER}/profile", OTHER).json()["region"] == "Zona 7, Maringá – PR"


def test_coins_vem_da_carteira():
    s = cenario()
    from app.domain.models import EntryType

    s.services.wallet.earn_coins(SELLER, 40, EntryType.SCANNER_REWARD, "Scanner IA")
    assert s.get("/me/profile", SELLER).json()["coins"] == 40


def test_editar_nome_e_bio_muda_a_versao():
    s = cenario()
    antes = s.get("/me/profile", SELLER).json()
    r = s.client.patch(
        "/api/v1/me/profile", headers=s.headers(SELLER),
        json={"displayName": "  Lucas Martins ", "bio": "Gosto de reaproveitar peças.",
              "region": "ignorada", "version": antes["version"]},
    )
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["displayName"] == "Lucas Martins" and body["bio"] == "Gosto de reaproveitar peças."
    assert body["version"] != antes["version"]
    # a versão antiga agora conflita
    velha = s.client.patch(
        "/api/v1/me/profile", headers=s.headers(SELLER),
        json={"displayName": "Outro Nome", "version": antes["version"]},
    )
    assert velha.status_code == 409 and velha.json()["code"] == "CONFLICT"


def test_validacoes_da_edicao():
    s = cenario()

    def patch(**body):
        return s.client.patch("/api/v1/me/profile", headers=s.headers(SELLER), json=body)

    assert patch(displayName="A").status_code == 422
    assert patch(displayName="x" * 41).status_code == 422
    assert patch(displayName="lucas@exemplo.com").status_code == 422
    assert patch(displayName="Ligue 4499 9999").status_code == 422
    pii = patch(displayName="Lucas M.", bio="Me chame em fulano@exemplo.com")
    assert pii.status_code == 422 and pii.json()["code"] == "PII_OR_CONTACT_DETECTED"
    assert patch(displayName="Lucas M.", bio="x" * 301).status_code == 422
    assert s.get("/me/profile", SELLER).json()["bio"] == "Monto PCs."  # nada mudou
    sem_perfil = s.client.patch(
        "/api/v1/me/profile", headers=s.headers(BUYER), json={"displayName": "Marina C."}
    )
    assert sem_perfil.status_code == 404


def test_avatar_vira_webp_e_aparece_no_perfil():
    s = cenario()
    r = avatar(s, imagem())
    assert r.status_code == 200, r.text
    url = r.json()["avatarUrl"]
    assert url and url.endswith(".webp")
    assert s.get("/me/profile", SELLER).json()["avatarUrl"] == url
    assert s.get(f"/users/{SELLER}/profile", OTHER).json()["avatarUrl"] == url


def test_avatar_invalido_ou_grande_demais():
    s = cenario()
    assert avatar(s, b"isto nao e imagem").status_code == 422
    assert avatar(s, b"0" * (5 * 1024 * 1024 + 1)).status_code == 413
    assert avatar(s, imagem(), user=BUYER).status_code == 404  # sem perfil
