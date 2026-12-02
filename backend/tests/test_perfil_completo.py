"""`GET /me/profile` e `GET /users/{id}/profile` (EDTS-383, EDTS-415)."""

from datetime import UTC, datetime

from app.repositories.profiles import PublicProfile
from tests.scenario import BUYER, OTHER, SELLER, Scenario


def anunciar(s: Scenario, titulo: str) -> dict:
    r = s.post(
        "/anuncios/", SELLER,
        {"titulo": titulo, "categoria": "gpu", "condicao": "USADO", "preco_centavos": 100_000,
         "cidade": "Maringá", "estado": "PR", "bairro_aproximado": "Zona 7",
         "latitude": -23.42, "longitude": -51.93},
    )
    assert r.status_code == 201, r.text
    return r.json()


def com_perfil(s: Scenario) -> None:
    s.services.profiles.profiles[SELLER] = PublicProfile(
        "Lucas M.", verified=True, bio="Monto PCs.", trust_score=98, average=4.9, reviews=41,
        deals=57, member_since=datetime(2025, 8, 10, tzinfo=UTC),
    )


def test_meu_perfil_traz_reputacao_e_contagem_de_anuncios():
    s = Scenario()
    com_perfil(s)
    anunciar(s, "Placa de vídeo 8GB")
    anunciar(s, "Placa de vídeo 12GB")
    r = s.get("/me/profile", SELLER)
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["displayName"] == "Lucas M." and body["bio"] == "Monto PCs."
    assert body["trustScore"] == 98 and body["verified"] is True
    assert body["reputation"] == {"average": 4.9, "reviews": 41, "deals": 57, "criteria": []}
    assert body["listings"] == {"active": 2, "paused": 0} and body["activeOffers"] == 2
    assert body["memberSince"].startswith("2025-08-10")


def test_meu_perfil_sem_cadastro_usa_o_nome_padrao():
    s = Scenario()
    body = s.get("/me/profile", BUYER).json()
    assert body["displayName"] == "Usuário Steely" and body["reputation"]["reviews"] == 0


def test_perfil_publico_nao_expoe_bio_nem_contagem_de_pausados():
    s = Scenario()
    com_perfil(s)
    anunciar(s, "Placa de vídeo 8GB")
    r = s.get(f"/users/{SELLER}/profile", OTHER)
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["displayName"] == "Lucas M." and body["activeOffers"] == 1
    assert "bio" not in body and "listings" not in body and "email" not in body


def test_perfil_de_quem_nao_existe_e_404_e_pede_login():
    s = Scenario()
    assert s.get(f"/users/{BUYER}/profile", OTHER).status_code == 404
    assert s.get("/users/qualquer/profile", OTHER).status_code == 404
    assert s.client.get("/api/v1/me/profile").status_code == 401


def test_detalhe_do_anuncio_traz_a_nota_do_vendedor():
    s = Scenario()
    com_perfil(s)
    offer = anunciar(s, "Placa de vídeo 8GB")
    seller = s.get(f"/offers/{offer['id']}", OTHER).json()["seller"]
    assert (seller["trustScore"], seller["average"], seller["reviews"]) == (98, 4.9, 41)
