"""ESG (tela 050) e pedidos de ONG (tela 051). Dados fictícios."""

import asyncio
from datetime import UTC, datetime

import pytest
from fastapi.testclient import TestClient

from app.domain.models import (
    Escrow,
    EscrowStatus,
    Offer,
    OfferStatus,
    Order,
    OrderStatus,
    PaymentMethod,
)
from tests.scenario import BUYER, OFFER, OTHER, SELLER, Scenario


@pytest.fixture
def s() -> Scenario:
    return Scenario()


def add_offer(s: Scenario, id_: str, title: str, owner: str = SELLER, **kw) -> Offer:
    return s.services.offers.add(Offer(id=id_, seller_id=owner, title=title, price_cents=10_000, **kw))


def add_sale(s: Scenario, title: str, when: datetime, status=OrderStatus.COMPLETED) -> None:
    store = s.services.ctx.store
    oid = store.new_id()
    store.escrows[oid] = Escrow(
        id=store.new_id(), order_id=oid, amount_cents=10_000, held_at=when,
        gateway_provider="sandbox", gateway_transaction_id="tx", status=EscrowStatus.LIBERADO,
    )
    store.orders[oid] = Order(
        id=oid, seq=store.next_seq(), number=store.next_order_number(),
        offer_id="x", offer_title=title, buyer_id=BUYER, seller_id=SELLER,
        amount_cents=10_000, paid_cents=10_000, payment_method=PaymentMethod.PIX_SANDBOX,
        created_at=when, status=status, delivered_at=when,
    )


# ---------- login ----------

def test_rotas_pedem_login(s):
    client = TestClient(s.app, raise_server_exceptions=False)
    for method, path in [
        ("get", "/esg/me"), ("get", "/esg/methodology"), ("get", "/ong/requests"),
        ("get", "/ong/requests/r1"), ("post", "/ong/requests/r1/donations"),
    ]:
        headers = {"Idempotency-Key": "5f0a1d2e-3b4c-4d5e-8f60-718293a4b5c6"}
        assert getattr(client, method)(f"/api/v1{path}", headers=headers).status_code == 401, path


# ---------- ESG ----------

def test_esg_periodo_invalido(s):
    r = s.get("/esg/me?period=SEMANA")
    assert r.status_code == 400 and r.json()["code"] == "INVALID_PERIOD"


def test_esg_sem_vendas_vem_zerado(s):
    body = s.get("/esg/me?period=ALL", SELLER).json()
    assert body["period"] == "ALL" and body["totalKg"] == 0 and body["monthly"] == []
    assert body["currentMonth"] == "2026-11" and body["regionPercentile"] is None
    assert body["sources"]["ecopoint"]["estimated"] is True


def test_esg_conta_vendas_entregues_por_periodo(s):
    add_sale(s, "RTX 3060 Ti", datetime(2026, 11, 2, tzinfo=UTC))
    add_sale(s, "Memória DDR4 16GB", datetime(2026, 9, 20, tzinfo=UTC))
    add_sale(s, "Gabinete Gamer", datetime(2026, 11, 3, tzinfo=UTC), OrderStatus.AWAITING_MEETUP)

    month = s.get("/esg/me?period=MONTH", SELLER).json()
    assert month["totalKg"] == 1.25 and month["items"] == 1 and month["co2Kg"] == 42.5
    assert month["monthly"] == [{"month": "2026-11", "kg": 1.25}]
    assert month["deltaKg"] == 1.25

    quarter = s.get("/esg/me?period=QUARTER", SELLER).json()
    assert [m["month"] for m in quarter["monthly"]] == ["2026-09", "2026-10", "2026-11"]
    assert quarter["totalKg"] == 1.295 and quarter["sources"]["sales"]["count"] == 2

    assert s.get("/esg/me?period=MONTH", BUYER).json()["totalKg"] == 0  # só quem vendeu


def test_esg_periodo_padrao_e_ano(s):
    assert s.get("/esg/me").json()["period"] == "YEAR"


def test_metodologia(s):
    body = s.get("/esg/methodology").json()
    assert body["version"] == "v1.0-2026" and len(body["factors"]) == 8
    assert body["factors"][0] == {
        "category": "Placa de vídeo", "avgMassKg": 1.25, "co2Kg": 42.5, "mineralsG": 185.0,
    }


# ---------- ONG ----------

def test_mural_pagina_por_cursor(s):
    first = s.get("/ong/requests?limit=2").json()
    assert [r["id"] for r in first["data"]] == ["r1", "r2"] and first["meta"]["hasMore"]
    second = s.get(f"/ong/requests?limit=2&cursor={first['meta']['nextCursor']}").json()
    assert [r["id"] for r in second["data"]] == ["r3"] and not second["meta"]["hasMore"]
    ong = first["data"][0]["ong"]
    assert ong["distanceKm"] is None and first["data"][0]["openUntil"] == "2027-01-15"


def test_detalhe_traz_so_meus_itens_compativeis(s):
    add_offer(s, "o-mem", "Memória RAM 8GB")
    add_offer(s, "o-cpu", "Processador Ryzen 5")  # outra categoria
    add_offer(s, "o-outro", "Memória RAM 16GB", owner=OTHER)
    add_offer(s, "o-vendida", "Memória RAM 4GB", status=OfferStatus.VENDIDA)
    body = s.get("/ong/requests/r1", SELLER).json()
    assert body["id"] == "r1" and body["goal"] == 8
    assert {i["offerId"] for i in body["compatibleItems"]} == {"o-mem", OFFER}
    assert {"offerId": OFFER, "title": "RTX 3060 Ti 8GB Gigabyte OC", "status": "ATIVA"} in (
        body["compatibleItems"]
    )
    assert s.get("/ong/requests/r1", BUYER).json()["compatibleItems"] == []


def test_pedido_inexistente(s):
    r = s.get("/ong/requests/nao-existe")
    assert r.status_code == 404 and r.json()["code"] == "REQUEST_NOT_FOUND"


def donate(s, request="r1", offer=OFFER, user=SELLER, **extra):
    return s.post(f"/ong/requests/{request}/donations", user, {"offerId": offer, **extra})


def test_doacao_feliz_e_reflete_no_mural(s):
    r = donate(s, message="Boa sorte com o laboratório!")
    body = r.json()
    assert r.status_code == 201 and body["status"] == "AGUARDANDO_ENTREGA"
    assert body["requestId"] == "r1" and body["offerId"] == OFFER and body["coinsEarned"] == 0
    assert body["coinsOnDelivery"] == 15 and body["protocolCode"].startswith("DON-")
    assert s.get("/ong/requests/r1").json()["received"] == 3  # só sobe na entrega
    again = donate(s)
    assert again.status_code == 409 and again.json()["code"] == "ITEM_NOT_AVAILABLE"
    assert s.get("/ong/requests/r1", SELLER).json()["compatibleItems"] == []


def test_doacao_erros(s):
    add_offer(s, "o-cpu", "Processador Ryzen 5")
    r = donate(s, offer="o-cpu")
    assert r.status_code == 422 and r.json()["code"] == "ITEM_NOT_COMPATIBLE"
    r = donate(s, offer="nao-existe")
    assert r.status_code == 404 and r.json()["code"] == "OFFER_NOT_FOUND"
    r = donate(s, user=BUYER)  # anúncio de outra pessoa
    assert r.status_code == 404 and r.json()["code"] == "OFFER_NOT_FOUND"
    r = donate(s, request="nao-existe")
    assert r.status_code == 404 and r.json()["code"] == "REQUEST_NOT_FOUND"
    r = donate(s, message="me liga 44 99988-7766")
    assert r.status_code == 422 and r.json()["code"] == "PII_OR_CONTACT_DETECTED"
    assert s.get("/ong/requests/r1").json()["received"] == 3  # nada gravado
    s.services.ong.repository._requests["r1"].received = 8
    r = donate(s)
    assert r.status_code == 409 and r.json()["code"] == "REQUEST_FULFILLED"


def test_doacao_exige_idempotency_key_e_repete_a_resposta(s):
    path = "/api/v1/ong/requests/r1/donations"
    headers = s.headers(SELLER)
    assert s.client.post(path, headers=headers, json={"offerId": OFFER}).status_code == 400
    key = "5f0a1d2e-3b4c-4d5e-8f60-718293a4b5c6"
    first = s.post("/ong/requests/r1/donations", SELLER, {"offerId": OFFER}, key=key)
    second = s.post("/ong/requests/r1/donations", SELLER, {"offerId": OFFER}, key=key)
    assert first.status_code == second.status_code == 201 and first.json() == second.json()
    assert s.services.ong.repository._requests["r1"].pending == 1


def test_doacao_rejeita_campo_extra(s):
    r = donate(s, userId="x")
    assert r.status_code == 422 and r.json()["code"] == "VALIDATION_ERROR"


def test_ecopontos_filtra_por_cidade_e_pede_login(s):
    assert len(s.get("/ong/ecopontos").json()) == 3
    first = s.get("/ong/ecopontos").json()[0]
    assert first["ecopontoType"] == "ECOPONTO" and first["mailIn"] is False
    assert first["preparation"] == []
    curitiba = s.get("/ong/ecopontos?cidade=curitiba").json()
    assert [e["id"] for e in curitiba] == ["eco-cwb-01"] and curitiba[0]["openingHours"]
    assert s.get("/ong/ecopontos?estado=SP").json() == []
    assert TestClient(s.app).get("/api/v1/ong/ecopontos").status_code == 401


def test_entrega_confirmada_credita_as_moedas_e_conta_no_pedido(s):
    donation = donate(s).json()
    repo = s.services.ong.repository
    assert asyncio.run(repo.confirm_delivery(donation["id"], BUYER, "k1")) == 15
    assert asyncio.run(repo.confirm_delivery(donation["id"], BUYER, "k1")) == 0  # repetir não paga
    request = s.get("/ong/requests/r1").json()
    assert request["received"] == 4


# ---------- quem confirma a entrega (ONG destinatária ou moderação; nunca o doador) ----------

def confirm(s, donation_id, user):
    return s.post(f"/ong/donations/{donation_id}/confirm-delivery", user)


def test_ong_verificada_do_pedido_confirma_e_o_doador_recebe_as_moedas(s):
    donation = donate(s).json()
    s.services.ong.repository.verified_ongs.add("o1")  # dona do pedido r1

    ok = confirm(s, donation["id"], "o1")

    assert ok.status_code == 200, ok.text
    assert ok.json() == {"donationId": donation["id"], "status": "ENTREGUE", "coinsAwarded": 15}
    assert confirm(s, donation["id"], "o1").json()["coinsAwarded"] == 0  # repetir não paga
    assert s.get("/ong/requests/r1").json()["received"] == 4


def test_moderador_confirma_inclusive_pedido_sem_ong(s):
    donation = donate(s).json()
    s.services.ong.repository.staff.add(OTHER)

    assert confirm(s, donation["id"], OTHER).json()["coinsAwarded"] == 15


def test_doador_nunca_confirma_a_propria_entrega_nem_sendo_moderador(s):
    donation = donate(s).json()
    s.services.ong.repository.staff.add(SELLER)

    negado = confirm(s, donation["id"], SELLER)

    assert negado.status_code == 403 and negado.json()["code"] == "FORBIDDEN"
    assert s.get("/ong/requests/r1").json()["received"] == 3


def test_quem_nao_e_a_ong_do_pedido_nem_moderador_nao_confirma(s):
    donation = donate(s).json()
    repo = s.services.ong.repository
    repo.verified_ongs.add("o2")  # ONG verificada, mas de outro pedido

    assert confirm(s, donation["id"], "o2").status_code == 403
    assert confirm(s, donation["id"], BUYER).status_code == 403
    # A ONG certa, sem verificação, também não.
    assert confirm(s, donation["id"], "o1").status_code == 403


def test_confirmar_doacao_que_nao_existe_e_404_e_exige_chave(s):
    assert confirm(s, "nao-existe", BUYER).status_code == 404
    sem_chave = s.client.post(
        "/api/v1/ong/donations/x/confirm-delivery",
        headers={"Authorization": s.headers(BUYER)["Authorization"]},
    )
    assert sem_chave.status_code == 400 and sem_chave.json()["code"] == "IDEMPOTENCY_KEY_REQUIRED"


def test_categorias_do_banco_sem_acento_batem_com_as_do_app():
    from app.repositories.ong import canonical_category, normalize

    assert canonical_category("Placa de video") == "Placa de vídeo"
    assert canonical_category("Placa-mae") == "Placa-mãe"
    assert canonical_category("Outra coisa") == "Outra coisa"
    assert normalize("Memória RAM") == "memoria ram"
