"""Publicar com `usedScanner: true` credita as moedas do Scanner IA (EDTS-381, ADR-10)."""

from app.domain.models import EntryType
from tests.scenario import SELLER, Scenario
from tests.test_offers_criar import ENDERECO, publicar


def novo() -> Scenario:
    s = Scenario()
    s.app.state.listings.addresses[SELLER] = ENDERECO
    return s


def moedas(s: Scenario) -> int:
    return s.get("/wallet", SELLER).json()["coins"]["available"]


def test_publicar_com_scanner_credita_as_moedas():
    s = novo()
    r = publicar(s, usedScanner=True)
    assert r.status_code == 201, r.text
    assert r.json()["rewardCoins"] == 20 and moedas(s) == 20
    extrato = s.get("/wallet/statement?currency=COINS", SELLER).json()
    assert any(e["type"] == EntryType.SCANNER_REWARD for e in extrato["data"])


def test_publicar_sem_scanner_nao_credita():
    s = novo()
    r = publicar(s, usedScanner=False)
    assert r.json()["rewardCoins"] == 0 and moedas(s) == 0


def test_reenvio_com_a_mesma_chave_nao_credita_duas_vezes():
    s = novo()
    from tests.test_offers_criar import corpo, foto

    ids = [foto(s).json()["mediaId"]]
    chave = "7d1f6c1e-3f0b-4a55-9d5a-0d0f3f3f7a11"
    primeiro = s.post("/offers", SELLER, corpo(ids, usedScanner=True), key=chave)
    repetido = s.post("/offers", SELLER, corpo(ids, usedScanner=True), key=chave)
    assert primeiro.status_code == repetido.status_code == 201
    assert moedas(s) == 20


def test_teto_diario_limita_o_credito():
    s = novo()
    s.services.ctx.settings.coin_daily_cap = 30
    publicar(s, usedScanner=True)
    publicar(s, usedScanner=True)
    assert moedas(s) == 30
