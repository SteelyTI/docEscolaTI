"""Cancelamento do pedido antes da entrega (versão em memória).

O SQL da versão com banco é conferido por `scripts/check_database.py`.
"""

import pytest

from app.domain.models import EntryType, OfferStatus
from tests.scenario import BUYER, OFFER, OTHER, SELLER, Scenario

PRICE = 165_000
COINS = 100


@pytest.fixture
def s() -> Scenario:
    return Scenario()


def cancel(s: Scenario, order_id: str, user: str = BUYER, body=None):
    return s.post(f"/orders/{order_id}/cancel", user, body)


def paid_order(s: Scenario, coins: int = 0) -> dict:
    if coins:
        s.services.wallet.earn_coins(BUYER, coins, EntryType.SCANNER_REWARD, "Scanner IA")
    response = s.checkout(amount=PRICE - coins, coins=coins)
    assert response.status_code == 201, response.text
    return response.json()


def test_cancelar_estorna_o_pago_devolve_moedas_e_reabre_o_anuncio(s):
    order = paid_order(s, COINS)
    done = cancel(s, order["id"], body={"reason": "Desisti da compra"})
    assert done.status_code == 200, done.text
    body = done.json()
    assert body["status"] == "CANCELLED"
    assert body["escrow"]["status"] == "ESTORNADO"
    assert body["timeline"][-1]["label"] == "Desisti da compra"

    buyer = s.get("/wallet").json()
    assert buyer["money"]["availableCents"] == PRICE - COINS
    assert buyer["money"]["purchasesHeldCents"] == 0
    assert buyer["coins"]["available"] == COINS
    assert s.get("/wallet", SELLER).json()["money"]["salesHeldCents"] == 0
    assert s.services.offers.get(OFFER).status is OfferStatus.ATIVA
    # O anúncio reaberto pode ser comprado de novo.
    assert s.checkout(user=OTHER).status_code == 201


def test_cancelar_duas_vezes_nao_devolve_em_dobro(s):
    order = paid_order(s, COINS)
    assert cancel(s, order["id"]).status_code == 200
    assert cancel(s, order["id"], SELLER).status_code == 200
    assert s.get("/wallet").json()["coins"]["available"] == COINS
    assert s.get("/wallet").json()["money"]["availableCents"] == PRICE - COINS


def test_so_as_partes_cancelam(s):
    order = paid_order(s)
    assert cancel(s, order["id"], OTHER).status_code == 404


def test_depois_da_entrega_nao_cancela(s):
    order, qr = s.order_ready_to_scan()
    assert s.confirm_delivery(order["id"], qrPayload=qr["payload"]).status_code == 200
    refused = cancel(s, order["id"], SELLER)
    assert refused.status_code == 409 and refused.json()["code"] == "ORDER_NOT_CANCELLABLE"


def test_na_janela_do_encontro_so_o_vendedor_cancela(s):
    order, qr = s.order_ready_to_scan()
    blocked = cancel(s, order["id"])
    assert blocked.status_code == 409 and blocked.json()["code"] == "MEETUP_IN_PROGRESS"
    done = cancel(s, order["id"], SELLER)
    assert done.status_code == 200, done.text
    assert done.json()["meetup"]["status"] == "CANCELADO"
    late = s.confirm_delivery(order["id"], qrPayload=qr["payload"])
    assert late.status_code == 409


def test_motivo_com_contato_e_recusado(s):
    order = paid_order(s)
    r = cancel(s, order["id"], body={"reason": "me chama no 44 99988-7766"})
    assert r.status_code == 422 and r.json()["code"] == "PII_OR_CONTACT_DETECTED"
    assert s.get(f"/orders/{order['id']}").json()["status"] == "AWAITING_MEETUP"


def test_cancelamento_exige_chave_de_idempotencia(s):
    order = paid_order(s)
    r = s.client.post(f"/api/v1/orders/{order['id']}/cancel", headers=s.headers(BUYER))
    assert r.status_code == 400 and r.json()["code"] == "IDEMPOTENCY_KEY_REQUIRED"
