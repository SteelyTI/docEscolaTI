import uuid

import pytest

from app.core.errors import ProblemError
from app.domain.models import Currency, EntryType
from tests.scenario import BUYER, OTHER, Scenario


@pytest.fixture
def s() -> Scenario:
    return Scenario()


def deposit(s: Scenario, amount: int, **kw):
    return s.post(
        "/wallet/deposits", BUYER, {"amountCents": amount, "method": "PIX_SANDBOX"}, **kw
    )


def withdraw(s: Scenario, amount: int, *, aal="aal2", **kw):
    return s.post("/wallet/withdrawals", BUYER, {"amountCents": amount}, aal=aal, **kw)


def assert_materialized_matches_ledger(s: Scenario, user: str) -> None:
    wallet = s.services.wallet.get(user)
    entries = [e for e in s.services.ctx.store.ledger if e.user_id == user]
    coins = [e for e in entries if e.currency is Currency.COINS]
    brl = [e for e in entries if e.currency is Currency.BRL]
    assert wallet.coins_available == sum(e.delta_available for e in coins)
    assert wallet.coins_pending == sum(e.delta_pending for e in coins)
    assert wallet.brl_available_cents == sum(e.delta_available for e in brl)
    assert wallet.brl_sales_held_cents + wallet.brl_purchases_held_cents == sum(
        e.delta_locked for e in brl
    )


def test_exige_autenticacao(s):
    assert s.client.get("/api/v1/wallet").status_code == 401


def test_saldo_inicial_zerado(s):
    body = s.get("/wallet").json()
    assert body["money"] == {
        "availableCents": 0, "salesHeldCents": 0, "purchasesHeldCents": 0, "simulated": True,
    }
    assert body["coins"]["available"] == 0 and not body["isFrozen"]


def test_deposito_atualiza_saldo_e_extrato(s):
    r = deposit(s, 50_000)
    assert r.status_code == 201 and r.json()["wallet"]["money"]["availableCents"] == 50_000
    page = s.get("/wallet/statement", params={"currency": "BRL"}).json()
    assert [e["type"] for e in page["data"]] == ["DEPOSIT"]
    assert page["meta"] == {"nextCursor": None, "limit": 20, "hasMore": False}
    assert_materialized_matches_ledger(s, BUYER)


def test_deposito_exige_idempotencia_e_nao_duplica(s):
    r = s.client.post(
        "/api/v1/wallet/deposits", headers=s.headers(BUYER),
        json={"amountCents": 100, "method": "PIX_SANDBOX"},
    )
    assert r.status_code == 400 and r.json()["code"] == "IDEMPOTENCY_KEY_REQUIRED"
    key = str(uuid.uuid4())
    first, second = deposit(s, 100, key=key), deposit(s, 100, key=key)
    assert first.json() == second.json() and second.headers["idempotent-replayed"] == "true"
    assert s.get("/wallet").json()["money"]["availableCents"] == 100


@pytest.mark.parametrize("amount", [0, -1, 10.5, "100"])
def test_valor_invalido(s, amount):
    assert deposit(s, amount).status_code == 422


def test_teto_do_deposito(s):
    r = deposit(s, 5_000_001)
    assert r.status_code == 422 and r.json()["code"] == "DEPOSIT_LIMIT_EXCEEDED"


def test_saque_exige_segundo_fator_e_permite_reenviar_a_mesma_chave(s):
    deposit(s, 10_000)
    key = str(uuid.uuid4())
    r = withdraw(s, 4_000, aal="aal1", key=key)
    assert r.status_code == 403 and r.json()["code"] == "MFA_REQUIRED"
    r = withdraw(s, 4_000, key=key)  # depois do 2FA, a mesma intenção passa
    assert r.status_code == 201 and r.json()["wallet"]["money"]["availableCents"] == 6_000
    assert r.json()["entry"]["amount"] == -4_000


def test_saque_maior_que_saldo(s):
    deposit(s, 1_000)
    r = withdraw(s, 1_001)
    assert r.status_code == 409 and r.json()["code"] == "INSUFFICIENT_BALANCE"
    assert s.get("/wallet").json()["money"]["availableCents"] == 1_000


def test_carteira_congelada_so_consulta(s):
    deposit(s, 1_000)
    s.services.wallet.get(BUYER).is_frozen = True
    assert withdraw(s, 100).json()["code"] == "WALLET_FROZEN"
    assert deposit(s, 100).json()["code"] == "WALLET_FROZEN"
    assert s.get("/wallet").json()["isFrozen"] is True


def test_cada_um_ve_so_a_propria_carteira(s):
    deposit(s, 1_000)
    assert s.get("/wallet", OTHER).json()["money"]["availableCents"] == 0
    assert s.get("/wallet/statement", OTHER, params={"currency": "BRL"}).json()["data"] == []


def test_paginacao_do_extrato(s):
    for amount in (1, 2, 3):
        deposit(s, amount)
    first = s.get("/wallet/statement", params={"currency": "BRL", "limit": 2}).json()
    assert [e["amount"] for e in first["data"]] == [3, 2] and first["meta"]["hasMore"]
    rest = s.get(
        "/wallet/statement",
        params={"currency": "BRL", "limit": 2, "cursor": first["meta"]["nextCursor"]},
    ).json()
    assert [e["amount"] for e in rest["data"]] == [1]
    assert s.get("/wallet/statement", params={"cursor": "%%%"}).status_code == 422


# ---------- moedas FIFO (ADR-10) ----------

def test_gasto_consome_o_lote_mais_antigo_primeiro(s):
    wallet = s.services.wallet
    a = wallet.earn_coins(BUYER, 100, EntryType.SCANNER_REWARD, "Scanner IA")
    s.clock.advance(days=1)
    b = wallet.earn_coins(BUYER, 100, EntryType.ECOPONTO_REWARD, "Ecoponto")
    wallet.debit_coins_fifo(BUYER, 120, EntryType.BOOST_PURCHASE, "Impulsionamento")

    entry = s.get("/wallet/statement", params={"category": "GASTO"}).json()["data"][0]
    assert entry["consumedLots"] == [
        {"lotEntryId": a.id, "amount": 100}, {"lotEntryId": b.id, "amount": 20},
    ]
    lots = s.get("/wallet/coins/lots").json()["data"]
    assert [(x["entryId"], x["remainingAmount"]) for x in lots] == [(b.id, 80)]
    assert s.get("/wallet").json()["coins"]["available"] == 80
    assert_materialized_matches_ledger(s, BUYER)


def test_gasto_sem_saldo_nao_altera_nada(s):
    wallet = s.services.wallet
    wallet.earn_coins(BUYER, 10, EntryType.CAPTCHA_REWARD, "Captcha")
    with pytest.raises(ProblemError):
        wallet.debit_coins_fifo(BUYER, 11, EntryType.BOOST_PURCHASE, "Boost")
    assert wallet.get(BUYER).coins_available == 10
    assert wallet.active_lots(BUYER)[0].remaining_amount == 10


def test_teto_diario_e_mensal(s):
    wallet = s.services.wallet
    assert wallet.earn_coins(BUYER, 500, EntryType.SCANNER_REWARD, "a").delta_available == 200
    assert wallet.earn_coins(BUYER, 1, EntryType.SCANNER_REWARD, "b") is None
    s.clock.advance(days=1)
    assert wallet.earn_coins(BUYER, 1, EntryType.SCANNER_REWARD, "c").delta_available == 1


def test_teto_mensal_de_3000_moedas(s):
    wallet = s.services.wallet
    s.clock.now = s.clock.now.replace(day=1)
    granted = 0
    for _ in range(20):
        entry = wallet.earn_coins(BUYER, 200, EntryType.SCANNER_REWARD, "Scanner IA")
        granted += entry.delta_available if entry else 0
        s.clock.advance(days=1)
    assert granted == 3000


def test_aviso_e_expiracao_em_365_dias(s):
    s.services.wallet.earn_coins(BUYER, 120, EntryType.REVIEW_REWARD, "Avaliação")
    s.clock.advance(days=340)
    soon = s.get("/wallet").json()["coins"]["expiringSoon"]
    assert soon["amount"] == 120 and soon["withinDays"] == 30
    s.clock.advance(days=26)
    assert s.get("/wallet").json()["coins"]["available"] == 0
    types = [e["type"] for e in s.get("/wallet/statement").json()["data"]]
    assert types == ["DEBIT_EXPIRATION", "REVIEW_REWARD"]
    s.get("/wallet")  # a varredura repetida não expira de novo
    assert len(s.get("/wallet/statement").json()["data"]) == 2
    assert_materialized_matches_ledger(s, BUYER)
