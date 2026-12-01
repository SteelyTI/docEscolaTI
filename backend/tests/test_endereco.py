"""Endereço aproximado do vendedor: `GET` e `PUT /me/address` (RB-06)."""

import io

import pytest
from PIL import Image

from tests.scenario import BUYER, SELLER, Scenario

BODY = {
    "neighborhood": "Zona 7", "city": "Maringá", "state": "pr",
    "latitude": -23.42174, "longitude": -51.93219,
}


@pytest.fixture
def s() -> Scenario:
    return Scenario()


def put(s: Scenario, user: str = SELLER, **over):
    return s.client.put("/api/v1/me/address", headers=s.headers(user), json={**BODY, **over})


def test_sem_endereco_o_get_da_404(s):
    resposta = s.get("/me/address", SELLER)

    assert resposta.status_code == 404 and resposta.json()["code"] == "NOT_FOUND"


def test_cadastrar_arredonda_a_posicao_e_poe_a_uf_em_maiuscula(s):
    resposta = put(s)

    assert resposta.status_code == 200, resposta.text
    assert resposta.json() == {
        "neighborhood": "Zona 7", "city": "Maringá", "state": "PR",
        "latitude": -23.42, "longitude": -51.93,
    }
    assert s.get("/me/address", SELLER).json() == resposta.json()
    assert s.get("/me/address", BUYER).status_code == 404  # cada pessoa tem o seu


def test_trocar_o_endereco_substitui_o_anterior(s):
    put(s)

    nova = put(s, neighborhood="Sarandi centro", city="Sarandi", latitude=-23.44, longitude=-51.87)

    assert nova.status_code == 200
    assert s.get("/me/address", SELLER).json()["city"] == "Sarandi"


@pytest.mark.parametrize(
    "over",
    [
        {"latitude": 40.7, "longitude": -74.0},  # Nova York
        {"latitude": -51.93, "longitude": -23.42},  # invertida
        {"state": "Paraná"},
        {"neighborhood": "Rua das Flores, 123 - ligue 44 99999-1234"},
        {"city": "x"},
        {"latitude": 123.0},
        {"rua": "Rua das Flores, 123"},  # campo que não existe: o endereço exato nunca entra
    ],
)
def test_endereco_invalido_e_recusado(s, over):
    resposta = put(s, **over)

    assert resposta.status_code == 422, resposta.text
    assert s.get("/me/address", SELLER).status_code == 404


def test_exige_login(s):
    assert s.client.get("/api/v1/me/address").status_code == 401
    assert s.client.put("/api/v1/me/address", json=BODY).status_code == 401


def test_com_endereco_cadastrado_da_para_publicar(s):
    assert _publicar(s).json()["code"] == "ADDRESS_REQUIRED"

    put(s)

    publicado = _publicar(s)
    assert publicado.status_code == 201, publicado.text
    assert publicado.json()["neighborhood"] == "Zona 7"
    # A busca por raio passa a ter de onde medir a distância.
    perto = s.get("/offers/search?lat=-23.42&lon=-51.93&radiusKm=5", BUYER).json()["data"]
    assert [o["id"] for o in perto] == [publicado.json()["id"]] and perto[0]["distanceKm"] == 0.0


def _publicar(s: Scenario):
    buffer = io.BytesIO()
    Image.new("RGB", (64, 48), (10, 120, 200)).save(buffer, "PNG")
    foto = s.client.post(
        "/api/v1/media", headers=s.headers(SELLER),
        files={"file": ("a.webp", buffer.getvalue(), "image/webp")},
    ).json()["mediaId"]
    return s.post("/offers", SELLER, {
        "title": "Placa de vídeo 8GB", "category": "Placa de vídeo", "operationalState": "FUNCIONA",
        "priceCents": 100_000, "mediaIds": [foto], "sellerDeclarationAccepted": True,
    })
