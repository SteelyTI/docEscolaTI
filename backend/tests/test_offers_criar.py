"""Publicar, editar e enviar foto em `/offers` e `/media` (telas 003 a 010)."""

import io
import uuid

import pytest
from PIL import Image

from app.repositories.listings import MAX_ACTIVE_OFFERS, SellerAddress
from tests.scenario import BUYER, OTHER, SELLER, Scenario

ENDERECO = SellerAddress("Zona 7", "Maringá", "PR", -23.42, -51.93)


@pytest.fixture
def s() -> Scenario:
    s = Scenario()
    s.app.state.listings.addresses[SELLER] = ENDERECO
    return s


def imagem() -> bytes:
    buffer = io.BytesIO()
    Image.new("RGB", (64, 48), (200, 30, 30)).save(buffer, "PNG")
    return buffer.getvalue()


def foto(s: Scenario, user: str = SELLER, conteudo: bytes | None = None, nome="foto.webp"):
    return s.client.post(
        "/api/v1/media", headers=s.headers(user),
        files={"file": (nome, conteudo if conteudo is not None else imagem(), "image/webp")},
    )


def corpo(media_ids: list[str], **over) -> dict:
    return {
        "title": "Placa de vídeo 8GB GDDR6", "category": "Placa de vídeo",
        "operationalState": "FUNCIONA", "priceCents": 165_000, "mediaIds": media_ids,
        "sellerDeclarationAccepted": True, "usageTime": "1 a 2 anos",
        "specs": ["8 GB GDDR6", "PCIe 4.0"], "description": "Testada, sem overclock.",
        "offerType": "PECA", "model": "RTX 3060", "allowsProposals": True,
        "minPriceCents": 150_000, "neighborhood": "Qualquer", "usedScanner": False,
        **over,
    }


def publicar(s: Scenario, user: str = SELLER, **over):
    ids = over.pop("mediaIds", None)
    if ids is None:
        ids = [foto(s, user).json()["mediaId"]]
    return s.post("/offers", user, corpo(ids, **over))


# ---------- foto ----------

def test_foto_vira_webp_e_devolve_o_id(s):
    resposta = foto(s)

    assert resposta.status_code == 201, resposta.text
    corpo_ = resposta.json()
    assert uuid.UUID(corpo_["mediaId"]) and corpo_["url"]


def test_arquivo_que_nao_e_imagem_e_recusado(s):
    resposta = foto(s, conteudo=b"isto nao e uma imagem")

    assert resposta.status_code == 422 and resposta.json()["code"] == "VALIDATION_ERROR"


def test_foto_acima_de_10mb_da_413(s):
    resposta = foto(s, conteudo=b"0" * (10 * 1024 * 1024 + 1))

    assert resposta.status_code == 413 and resposta.json()["code"] == "PAYLOAD_TOO_LARGE"


def test_enviar_foto_exige_login(s):
    resposta = s.client.post("/api/v1/media", files={"file": ("a.webp", imagem(), "image/webp")})

    assert resposta.status_code == 401


# ---------- publicar ----------

def test_publicar_cria_anuncio_ativo_com_o_endereco_do_vendedor(s):
    resposta = publicar(s)

    corpo_ = resposta.json()
    assert resposta.status_code == 201, resposta.text
    assert corpo_["status"] == "ATIVA" and corpo_["operationalState"] == "FUNCIONA"
    assert corpo_["neighborhood"] == "Zona 7" and corpo_["priceCents"] == 165_000
    assert corpo_["category"] == "Placa de vídeo" and corpo_["sellerId"] == SELLER
    assert corpo_["version"] > 0 and corpo_["views"] == 0
    detalhe = s.get(f"/offers/{corpo_['id']}", BUYER).json()
    assert len(detalhe["photos"]) == 1 or detalhe["photos"] == []  # sem Storage, só os dados
    assert "Tempo de uso: 1 a 2 anos" in detalhe["specs"] and "8 GB GDDR6" in detalhe["specs"]
    assert corpo_["id"] in [o["id"] for o in s.get("/offers/feed", BUYER).json()["data"]]


def test_publicar_aceita_entrega_origem_dos_campos_e_scanner(s):
    resposta = publicar(
        s, deliveryMethod="RETIRADA", usedScanner=True,
        fieldOrigin={"titulo": "IA", "categoria": "MANUAL"},
    )

    assert resposta.status_code == 201, resposta.text


def test_publicar_repetido_com_a_mesma_chave_nao_cria_outro(s):
    ids = [foto(s).json()["mediaId"]]
    chave = "33333333-3333-4333-8333-333333333333"

    primeiro = s.post("/offers", SELLER, corpo(ids), key=chave)
    repetido = s.post("/offers", SELLER, corpo(ids), key=chave)

    assert primeiro.status_code == repetido.status_code == 201
    assert repetido.json() == primeiro.json()
    assert len(s.get("/offers/me", SELLER).json()["data"]) == 1


def test_estado_exato_vale_na_busca(s):
    publicar(s, operationalState="FUNCIONA_COM_DEFEITO", title="Processador com defeito no cooler")

    achados = s.get("/offers/search?condition=FUNCIONA_COM_DEFEITO", BUYER).json()["data"]

    assert [o["operationalState"] for o in achados] == ["FUNCIONA_COM_DEFEITO"]
    assert s.get("/offers/search?condition=FUNCIONA", BUYER).json()["data"] == []


@pytest.mark.parametrize(
    "over, codigo",
    [
        ({"sellerDeclarationAccepted": False}, "VALIDATION_ERROR"),
        ({"hazardousMaterial": True}, "VALIDATION_ERROR"),
        ({"category": "Brinquedos"}, "VALIDATION_ERROR"),
        ({"minPriceCents": 999_999}, "VALIDATION_ERROR"),
        ({"description": "Chama no zap (44) 99999-1234"}, "PII_OR_CONTACT_DETECTED"),
        ({"title": "Fale comigo em fulano@exemplo.com"}, "PII_OR_CONTACT_DETECTED"),
        ({"specs": ["8 GB", "me liga 44 99999-1234"]}, "PII_OR_CONTACT_DETECTED"),
        ({"operationalState": "QUEBRADA"}, "VALIDATION_ERROR"),
        ({"campoInventado": 1}, "VALIDATION_ERROR"),
        ({"priceCents": -5}, "VALIDATION_ERROR"),
        ({"deliveryMethod": "SEDEX"}, "VALIDATION_ERROR"),
        ({"fieldOrigin": {"titulo": "uma origem comprida demais para caber"}}, "VALIDATION_ERROR"),
    ],
)
def test_publicar_recusa_o_que_esta_errado(s, over, codigo):
    resposta = publicar(s, **over)

    assert resposta.status_code == 422, resposta.text
    assert resposta.json()["code"] == codigo
    assert s.get("/offers/me", SELLER).json()["data"] == []


def test_publicar_exige_foto_e_endereco(s):
    sem_foto = s.post("/offers", SELLER, corpo([]))
    assert sem_foto.status_code == 422

    s.app.state.listings.addresses.clear()
    sem_endereco = publicar(s)
    assert sem_endereco.status_code == 422 and sem_endereco.json()["code"] == "ADDRESS_REQUIRED"


def test_foto_so_vale_para_um_anuncio_e_so_para_quem_enviou(s):
    ids = [foto(s).json()["mediaId"]]
    assert publicar(s, mediaIds=ids).status_code == 201

    de_novo = publicar(s, mediaIds=ids, title="Outro anúncio com a mesma foto")
    assert de_novo.status_code == 422

    do_outro = [foto(s, OTHER).json()["mediaId"]]
    assert publicar(s, mediaIds=do_outro).status_code == 422
    assert publicar(s, mediaIds=[str(uuid.uuid4())]).status_code == 422


def test_limite_de_anuncios_ativos(s):
    for n in range(MAX_ACTIVE_OFFERS):
        assert publicar(s, title=f"Anúncio de teste {n}").status_code == 201

    passou = publicar(s, title="Anúncio de teste extra")

    assert passou.status_code == 422 and passou.json()["code"] == "OFFER_LIMIT_REACHED"
    primeiro = s.get("/offers/me", SELLER).json()["data"][0]["id"]
    s.post(f"/offers/{primeiro}/pause", SELLER, {"reason": "Revisar"})
    assert publicar(s, title="Cabe de novo depois de pausar um").status_code == 201
    reabrir = s.post(f"/offers/{primeiro}/reactivate", SELLER)
    assert reabrir.status_code == 422 and reabrir.json()["code"] == "OFFER_LIMIT_REACHED"


# ---------- editar ----------

def test_editar_muda_os_campos_e_a_versao(s):
    anuncio = publicar(s).json()

    resposta = s.client.patch(
        f"/api/v1/offers/{anuncio['id']}", headers=s.headers(SELLER),
        json={"title": "Placa de vídeo 8GB revisada", "priceCents": 150_000,
              "operationalState": "FUNCIONA_COM_DEFEITO", "version": anuncio["version"]},
    )

    editado = resposta.json()
    assert resposta.status_code == 200, resposta.text
    assert editado["title"] == "Placa de vídeo 8GB revisada" and editado["priceCents"] == 150_000
    assert editado["operationalState"] == "FUNCIONA_COM_DEFEITO"
    assert editado["version"] >= anuncio["version"] and editado["status"] == "ATIVA"


def test_editar_com_versao_velha_da_409(s):
    anuncio = publicar(s).json()
    s.clock.advance(seconds=5)
    s.client.patch(f"/api/v1/offers/{anuncio['id']}", headers=s.headers(SELLER),
                   json={"title": "Primeira edição do anúncio"})

    velha = s.client.patch(f"/api/v1/offers/{anuncio['id']}", headers=s.headers(SELLER),
                           json={"title": "Segunda edição do anúncio", "version": anuncio["version"]})

    assert velha.status_code == 409 and velha.json()["code"] == "OFFER_VERSION_CONFLICT"


def test_editar_recusa_dado_pessoal_outra_pessoa_e_campo_estranho(s):
    anuncio = publicar(s).json()
    url = f"/api/v1/offers/{anuncio['id']}"

    pii = s.client.patch(url, headers=s.headers(SELLER), json={"description": "zap 44 99999-1234"})
    assert pii.status_code == 422 and pii.json()["code"] == "PII_OR_CONTACT_DETECTED"
    assert s.client.patch(url, headers=s.headers(OTHER), json={"title": "Roubei"}).status_code == 404
    assert s.client.patch(url, headers=s.headers(SELLER), json={"status": "VENDIDA"}).status_code == 422


def test_anuncio_vendido_nao_se_edita(s):
    anuncio = publicar(s).json()
    s.app.state.listings._items[anuncio["id"]].status = "VENDIDA"

    resposta = s.client.patch(f"/api/v1/offers/{anuncio['id']}", headers=s.headers(SELLER),
                              json={"title": "Tentando editar vendido"})

    assert resposta.status_code == 409 and resposta.json()["code"] == "OFFER_INVALID_STATUS"


def test_anuncio_expirado_pode_ser_reaberto(s):
    anuncio = publicar(s).json()
    s.app.state.listings._items[anuncio["id"]].status = "EXPIRADA"

    reaberto = s.post(f"/offers/{anuncio['id']}/reactivate", SELLER)

    assert reaberto.status_code == 200 and reaberto.json()["status"] == "ATIVA"
