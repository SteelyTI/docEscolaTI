"""Nome da outra pessoa no chat e no `/me`, e detalhe do encontro (`GET /meetups/{id}`)."""

import pytest

from app.repositories.profiles import FALLBACK_NAME, PublicProfile
from tests.scenario import BUYER, OFFER, OTHER, SELLER, Scenario


@pytest.fixture
def s() -> Scenario:
    return Scenario()


def test_conversa_mostra_o_nome_da_outra_pessoa(s):
    s.services.profiles.profiles[SELLER] = PublicProfile("Lucas M.")
    chat = s.post("/chats", BUYER, {"offerId": OFFER}).json()
    assert chat["other"] == {"id": SELLER, "displayName": "Lucas M.", "avatarUrl": None}
    # Para o vendedor, a outra pessoa é o comprador, que ainda não tem perfil cadastrado.
    from_seller = s.get(f"/chats/{chat['id']}", SELLER).json()
    assert from_seller["other"] == {"id": BUYER, "displayName": FALLBACK_NAME, "avatarUrl": None}
    listed = s.get("/chats", BUYER).json()["data"]
    assert listed[0]["other"]["displayName"] == "Lucas M."


def test_me_traz_o_nome_de_exibicao(s):
    s.services.profiles.profiles[BUYER] = PublicProfile("Marina C.")
    me = s.get("/me", BUYER).json()
    assert me["displayName"] == "Marina C." and me["avatarUrl"] is None
    # Sem perfil, usa o começo do e-mail do token em vez de deixar o campo vazio.
    assert s.get("/me", OTHER).json()["displayName"]


def test_so_as_partes_veem_o_encontro(s):
    order = s.checkout().json()
    meetup = s.post(
        f"/orders/{order['id']}/meetups", BUYER,
        {"scheduledAt": (s.clock.now.replace(hour=20)).isoformat(), "safePointId": "catuai-maringa"},
    ).json()
    for user in (BUYER, SELLER):
        found = s.get(f"/meetups/{meetup['id']}", user)
        assert found.status_code == 200 and found.json()["id"] == meetup["id"]
        assert found.json()["status"] == "PENDENTE"
    assert s.get(f"/meetups/{meetup['id']}", OTHER).status_code == 404
    assert s.get("/meetups/nao-existe", BUYER).status_code == 404
