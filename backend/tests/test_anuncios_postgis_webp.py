"""Anúncios (EDTS-373) com o repositório em memória: CRUD, pausar, boost, fotos, cursor,
busca por raio, favoritos e comparador. O SQL é conferido por `scripts/check_database.py`.
"""

import asyncio
import io
import uuid

import pytest
from PIL import Image

from app.core.config import Settings
from app.main import create_app
from tests.conftest import make_token

BASE = "/api/v1/anuncios"


def _auth(user_id: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {make_token(sub=user_id)}"}


def _novo(titulo: str, **over) -> dict:
    return {
        "titulo": titulo,
        "categoria": "gpu",
        "condicao": "USADO",
        "preco_centavos": 65000,
        "cidade": "Maringá",
        "estado": "PR",
        "latitude": -23.4271,
        "longitude": -51.9376,
        **over,
    }


def _criar(client, seller: str, titulo: str, **over) -> dict:
    response = client.post(f"{BASE}/", headers=_auth(seller), json=_novo(titulo, **over))
    assert response.status_code == 201, response.text
    return response.json()


def _jpeg_with_exif() -> bytes:
    image = Image.new("RGB", (800, 600), color=(29, 219, 106))
    exif = Image.Exif()
    exif[271] = "CameraTeste"  # Make
    buffer = io.BytesIO()
    image.save(buffer, format="JPEG", exif=exif)
    return buffer.getvalue()


def test_crud_pausar_boost_e_estatisticas(client):
    anuncio = _criar(
        client,
        "vendedor",
        "RTX 3060 Ti ASUS Dual 8GB",
        marca="ASUS",
        modelo_ou_sku="DUAL-RTX3060TI-O8G",
        specs={"VRAM": "8GB GDDR6"},
    )
    url = f"{BASE}/{anuncio['id']}"
    dono = _auth("vendedor")

    assert client.patch(url, headers=dono, json={"preco_centavos": 169000}).json()[
        "preco_centavos"
    ] == 169000
    assert client.post(f"{url}/pausar", headers=dono).json()["status"] == "PAUSADA"
    assert client.post(f"{url}/reativar", headers=dono).json()["status"] == "ATIVA"
    assert client.get(url).status_code == 200
    assert client.post(f"{url}/favorito", headers=_auth("comprador")).json()["is_favorited"]
    assert [a["id"] for a in client.get(f"{BASE}/favoritos/meus", headers=_auth("comprador"))
            .json()] == [anuncio["id"]]

    boost = client.post(
        f"{url}/boost",
        headers={**dono, "Idempotency-Key": str(uuid.uuid4())},
        json={"duracao_horas": 72, "moedas_custo": 50},
    )
    assert boost.status_code == 200, boost.text
    assert boost.json()["status"] == "BOOST_ATIVO"

    stats = client.get(f"{url}/estatisticas", headers=dono).json()
    assert (stats["views_count"], stats["favorites_count"], stats["boost_ativo"]) == (1, 1, True)

    assert client.delete(url, headers=dono).json()["status"] == "REMOVIDA"
    assert client.get(url).status_code == 404


def test_localizacao_publica_e_aproximada(client):
    anuncio = _criar(client, "vendedor", "Placa de vídeo")
    assert (anuncio["fuzzy_latitude"], anuncio["fuzzy_longitude"]) == (-23.43, -51.94)


def test_erros_no_formato_problem(client):
    anuncio = _criar(client, "vendedor", "Placa de vídeo")
    url = f"{BASE}/{anuncio['id']}"

    alheio = client.patch(url, headers=_auth("outra-pessoa"), json={"preco_centavos": 1})
    assert (alheio.status_code, alheio.json()["code"]) == (403, "FORBIDDEN")
    inexistente = client.get(f"{BASE}/nao-existe")
    assert (inexistente.status_code, inexistente.json()["code"]) == (404, "NOT_FOUND")
    sem_token = client.post(f"{BASE}/", json=_novo("Sem token"))
    assert sem_token.status_code == 401
    reservada = client.post(
        f"{BASE}/", headers=_auth("vendedor"), json=_novo("Placa", specs={"__x": "1"})
    )
    assert reservada.status_code == 422
    sem_chave = client.post(f"{url}/boost", headers=_auth("vendedor"), json={})
    assert sem_chave.json()["code"] == "IDEMPOTENCY_KEY_REQUIRED"


def test_anuncio_excluido_nao_volta(client):
    url = f"{BASE}/{_criar(client, 'vendedor', 'Placa de vídeo')['id']}"
    dono = _auth("vendedor")
    assert client.delete(url, headers=dono).status_code == 200

    for method, path in [
        ("post", "/reativar"),
        ("post", "/pausar"),
        ("post", "/favorito"),
        ("get", "/estatisticas"),
        ("delete", ""),
    ]:
        response = getattr(client, method)(f"{url}{path}", headers=dono)
        assert response.status_code == 404, (method, path)
    assert client.patch(url, headers=dono, json={"preco_centavos": 1}).status_code == 404
    assert client.get(url).status_code == 404


@pytest.mark.parametrize("situacao", ["RESERVADA", "VENDIDA", "FINALIZADA"])
def test_anuncio_em_negociacao_nao_muda(app, client, situacao):
    anuncio_id = _criar(client, "vendedor", "Placa de vídeo")["id"]
    asyncio.run(app.state.listings.update(anuncio_id, {"status": situacao}))

    for path in ["/reativar", "/pausar"]:
        response = client.post(f"{BASE}/{anuncio_id}{path}", headers=_auth("vendedor"))
        assert (response.status_code, response.json()["code"]) == (409, "OFFER_NOT_AVAILABLE")
    assert client.delete(f"{BASE}/{anuncio_id}", headers=_auth("vendedor")).status_code == 409


def test_preco_do_boost_e_do_servidor(client):
    url = f"{BASE}/{_criar(client, 'vendedor', 'Placa de vídeo')['id']}"

    def boost(hours: int, coins: int):
        return client.post(
            f"{url}/boost",
            headers={**_auth("vendedor"), "Idempotency-Key": str(uuid.uuid4())},
            json={"duracao_horas": hours, "moedas_custo": coins},
        )

    assert boost(168, 5).json()["code"] == "PRICE_CHANGED"
    assert boost(48, 30).status_code == 422
    assert boost(24, 20).json()["moedas_debitadas"] == 20
    client.post(f"{url}/pausar", headers=_auth("vendedor"))
    assert boost(24, 20).json()["code"] == "OFFER_NOT_AVAILABLE"


def test_upload_fotos_webp_sem_exif_limite_6(client):
    anuncio = _criar(client, "vendedor", "Ryzen 5 5600X", categoria="cpu")
    url = f"{BASE}/{anuncio['id']}/fotos"
    jpeg = _jpeg_with_exif()

    envio = client.post(
        url,
        headers=_auth("vendedor"),
        files=[("files", (f"f{i}.jpg", jpeg, "image/jpeg")) for i in range(2)],
    )
    assert envio.status_code == 200, envio.text
    fotos = envio.json()
    assert len(fotos) == 2
    assert all(p["format"] == "WEBP" and p["size_bytes"] <= 300 * 1024 for p in fotos)

    demais = client.post(
        url,
        headers=_auth("vendedor"),
        files=[("files", (f"f{i}.jpg", jpeg, "image/jpeg")) for i in range(5)],
    )
    assert demais.status_code == 422

    invalida = client.post(
        url, headers=_auth("vendedor"), files=[("files", ("x.jpg", b"texto", "image/jpeg"))]
    )
    assert invalida.status_code == 422


def test_cursor_busca_por_raio_e_comparador(client):
    maringa = _criar(
        client, "vendedor", "B550M", categoria="motherboard", specs={"Chipset": "B550"}
    )["id"]
    curitiba = _criar(
        client,
        "vendedor",
        "X570",
        categoria="motherboard",
        cidade="Curitiba",
        latitude=-25.42,
        longitude=-49.27,
        specs={"Chipset": "X570"},
    )["id"]

    primeira = client.get(f"{BASE}/?limit=1").json()
    assert primeira["has_more"] is True
    segunda = client.get(f"{BASE}/?limit=1&cursor={primeira['next_cursor']}").json()
    assert segunda["has_more"] is False
    assert {primeira["items"][0]["id"], segunda["items"][0]["id"]} == {maringa, curitiba}

    perto = client.get(f"{BASE}/busca?lat=-23.42&lon=-51.93&raio_km=25").json()
    assert [a["id"] for a in perto] == [maringa]

    comparacao = client.get(f"{BASE}/comparador?ids={maringa},{curitiba}").json()
    assert comparacao["specs_matrix"]["Chipset"] == {maringa: "B550", curitiba: "X570"}


def test_com_database_url_nunca_cai_na_memoria():
    app = create_app(Settings(_env_file=None, database_url="postgresql://u:p@localhost:1/db"))
    assert app.state.listings is None


def test_busca_tem_limite_e_pagina(client):
    for n in range(3):
        _criar(client, "vendedor", f"Placa de vídeo {n}")
    first = client.get(f"{BASE}/busca", params={"limit": 2}).json()
    rest = client.get(f"{BASE}/busca", params={"limit": 2, "offset": 2}).json()
    assert len(first) == 2 and len(rest) == 1
    assert {i["id"] for i in first}.isdisjoint({i["id"] for i in rest})
    assert client.get(f"{BASE}/busca", params={"limit": 0}).status_code == 422
    assert client.get(f"{BASE}/busca", params={"limit": 101}).status_code == 422


def test_titulo_e_descricao_com_contato_sao_recusados(client):
    contact = "chama no 44 99988-7766"
    refused = client.post(f"{BASE}/", headers=_auth("vendedor"), json=_novo(contact))
    assert refused.status_code == 422 and refused.json()["code"] == "PII_OR_CONTACT_DETECTED"
    anuncio = _criar(client, "vendedor", "Placa de vídeo RTX 3060 Ti 8GB")
    edit = client.patch(
        f"{BASE}/{anuncio['id']}", headers=_auth("vendedor"), json={"descricao": contact}
    )
    assert edit.status_code == 422 and edit.json()["code"] == "PII_OR_CONTACT_DETECTED"


def test_foto_acima_de_10_mb_e_recusada_com_413(client):
    anuncio = _criar(client, "vendedor", "Placa de vídeo com foto grande")
    big = b"\0" * (10 * 1024 * 1024 + 1)
    response = client.post(
        f"{BASE}/{anuncio['id']}/fotos",
        headers=_auth("vendedor"),
        files=[("files", ("grande.jpg", big, "image/jpeg"))],
    )
    assert response.status_code == 413 and response.json()["code"] == "PAYLOAD_TOO_LARGE"


def test_foto_larga_e_baixa_tambem_cabe_em_300_kb():
    import os

    from app.services.media_sanitizer import MAX_WEBP_BYTES, sanitize_to_webp_no_exif

    noise = Image.frombytes("RGB", (1600, 380), os.urandom(1600 * 380 * 3))
    buffer = io.BytesIO()
    noise.save(buffer, format="PNG")
    webp, width, height, _ = sanitize_to_webp_no_exif(buffer.getvalue())
    assert len(webp) <= MAX_WEBP_BYTES and width <= 1600 and height <= 380


def test_atualizacao_so_vale_na_situacao_esperada(app, client):
    from app.core.errors import ProblemError

    anuncio = _criar(client, "vendedor", "Placa de vídeo em negociação")
    repo = app.state.listings
    asyncio.run(repo.update(anuncio["id"], {"status": "RESERVADA"}))
    with pytest.raises(ProblemError) as caught:
        asyncio.run(
            repo.update(anuncio["id"], {"status": "PAUSADA"}, allowed_status=("ATIVA", "PAUSADA"))
        )
    assert caught.value.status == 409 and caught.value.code == "OFFER_NOT_AVAILABLE"
    assert asyncio.run(repo.get(anuncio["id"])).status == "RESERVADA"


def test_comparador_recusa_ids_repetidos_e_preco_gigante(client):
    anuncio = _criar(client, "vendedor", "Placa de vídeo para comparar")
    repeated = client.get(f"{BASE}/comparador", params={"ids": f"{anuncio['id']},{anuncio['id']}"})
    assert repeated.status_code == 422
    huge = client.post(f"{BASE}/", headers=_auth("vendedor"), json=_novo("Placa", preco_centavos=10**20))
    assert huge.status_code == 422
