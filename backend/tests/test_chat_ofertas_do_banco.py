"""Chat sobre anúncios do repositório de anúncios (o caminho usado com banco), sem banco.

O SQL das conversas é conferido por `scripts/check_database.py`.
"""

import asyncio

from fastapi.testclient import TestClient

from app.core.config import Settings
from app.main import create_app
from app.services.chat import ListingOfferLookup
from tests.conftest import SECRET, make_token

BUYER = "22222222-2222-4222-8222-222222222222"
SELLER = "33333333-3333-4333-8333-333333333333"


def _auth(user_id: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {make_token(sub=user_id)}"}


def test_conversa_sobre_anuncio_publicado_pela_api():
    app = create_app(Settings(_env_file=None, supabase_jwt_secret=SECRET))
    app.state.services.chat.offers = ListingOfferLookup(app.state.listings)
    client = TestClient(app)
    anuncio = client.post(
        "/api/v1/anuncios/",
        headers=_auth(SELLER),
        json={
            "titulo": "Placa de vídeo",
            "categoria": "gpu",
            "preco_centavos": 65000,
            "cidade": "Maringá",
            "estado": "PR",
            "latitude": 0,
            "longitude": 0,
        },
    ).json()["id"]

    aberta = client.post("/api/v1/chats", headers=_auth(BUYER), json={"offerId": anuncio})
    assert aberta.status_code == 201, aberta.text
    assert aberta.json()["offer"] == {
        "id": anuncio, "title": "Placa de vídeo", "priceCents": 65000, "status": "ATIVA",
    }
    url = f"/api/v1/chats/{aberta.json()['id']}"

    enviada = client.post(
        f"{url}/messages", headers=_auth(BUYER), json={"content": "Ainda está disponível?"}
    )
    assert enviada.status_code == 201, enviada.text
    contato = client.post(
        f"{url}/messages", headers=_auth(BUYER), json={"content": "me chama no 44 99988-7766"}
    )
    assert contato.json()["code"] == "PII_OR_CONTACT_DETECTED"
    assert client.get(url, headers=_auth(SELLER)).json()["unreadCount"] == 1

    # Reserva formalizada libera o contato entre as partes (STY021-RN03).
    asyncio.run(
        app.state.listings.update(anuncio, {"status": "RESERVADA", "reserved_for": BUYER})
    )
    liberado = client.post(
        f"{url}/messages", headers=_auth(BUYER), json={"content": "me chama no 44 99988-7766"}
    )
    assert liberado.status_code == 201, liberado.text

    # Reservado não pode ser excluído; a reserva desfeita volta a permitir.
    excluir = f"/api/v1/anuncios/{anuncio}"
    assert client.delete(excluir, headers=_auth(SELLER)).status_code == 409
    asyncio.run(app.state.listings.update(anuncio, {"status": "ATIVA", "reserved_for": None}))

    # Anúncio removido: o histórico fica só para leitura (STY021-RN07).
    assert client.delete(excluir, headers=_auth(SELLER)).status_code == 200
    assert client.get(url, headers=_auth(BUYER)).json()["readOnly"] is True
    depois = client.post(f"{url}/messages", headers=_auth(BUYER), json={"content": "oi"})
    assert depois.json()["code"] == "CHAT_READ_ONLY"

    inexistente = client.post(
        "/api/v1/chats", headers=_auth(BUYER), json={"offerId": "nao-existe"}
    )
    assert inexistente.status_code == 404
