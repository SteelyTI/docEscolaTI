"""Leilões e lances (telas 042 e 043; ADR-15, STY037). Contrato igual ao do app (mockLeilao)."""

from datetime import timedelta

import pytest

from app.domain.models import Offer
from app.repositories.profiles import PublicProfile
from tests.scenario import BUYER, OFFER, OTHER, SELLER, Scenario

THIRD = "66666666-6666-4666-8666-666666666666"


@pytest.fixture
def s() -> Scenario:
    return Scenario()


def iso(dt):
    return dt.isoformat()


def criar(s: Scenario, *, start=None, hours=24, offer=OFFER, user=SELLER, **over):
    start = start or s.clock.now
    body = {
        "offerId": offer, "title": "RTX 3060 Ti 8GB Gigabyte OC",
        "startingPriceCents": 100_000, "minIncrementCents": 5_000,
        "startsAt": iso(start), "endsAt": iso(start + timedelta(hours=hours)),
        **over,
    }
    return s.post("/auctions", user, body)


def lance(s: Scenario, auction_id: str, user: str, amount: int, **extra):
    return s.post(f"/auctions/{auction_id}/bids", user, {"amountCents": amount, **extra})


@pytest.fixture
def leilao(s):
    resposta = criar(s)
    assert resposta.status_code == 201, resposta.text
    return resposta.json()


# ---------- criar ----------

def test_criar_leilao_devolve_o_formato_do_app(s):
    resposta = criar(s)

    corpo = resposta.json()
    assert resposta.status_code == 201
    assert corpo["status"] == "ABERTO" and corpo["isSeller"] is True and corpo["isLeading"] is False
    assert corpo["currentPriceCents"] == 0 and corpo["minNextBidCents"] == 100_000
    assert corpo["bidsCount"] == 0 and corpo["participants"] == 0 and corpo["winner"] is None
    assert corpo["antiSniping"] == {
        "enabled": True, "windowSeconds": 180, "extensionSeconds": 180, "maxExtensions": 10,
    }
    assert corpo["seller"]["id"] == SELLER and corpo["seller"]["displayName"] == "Você"


def test_leilao_futuro_nasce_agendado_e_abre_na_hora(s):
    leilao = criar(s, start=s.clock.now + timedelta(hours=2)).json()
    assert leilao["status"] == "AGENDADO"
    cedo = lance(s, leilao["id"], BUYER, 100_000)
    assert cedo.status_code == 409 and cedo.json()["code"] == "AUCTION_NOT_STARTED"

    s.clock.advance(hours=2, minutes=1)

    assert s.get(f"/auctions/{leilao['id']}", BUYER).json()["status"] == "ABERTO"
    assert lance(s, leilao["id"], BUYER, 100_000).status_code == 201


@pytest.mark.parametrize(
    "over, campo",
    [
        ({"hours": 0.5}, "endsAt"),
        ({"hours": 24 * 8}, "endsAt"),
        ({"minIncrementCents": 100}, "minIncrementCents"),
        ({"startingPriceCents": 0}, "startingPriceCents"),
        ({"title": "RTX"}, "title"),
    ],
)
def test_criar_valida_os_campos(s, over, campo):
    resposta = criar(s, **over)

    corpo = resposta.json()
    assert resposta.status_code == 422 and corpo["code"] == "VALIDATION_ERROR"
    assert campo in [e["field"] for e in corpo["errors"]]


def test_criar_recusa_anuncio_de_outra_pessoa_repetido_ou_inativo(s):
    assert criar(s, user=BUYER).status_code == 404
    assert criar(s).status_code == 201
    repetido = criar(s)
    assert repetido.status_code == 409 and repetido.json()["code"] == "AUCTION_ALREADY_EXISTS"
    s.services.offers.add(Offer(id="off-2", seller_id=SELLER, title="Fonte 650W", price_cents=1,
                                status="PAUSADA"))
    assert criar(s, offer="off-2").json()["code"] == "OFFER_NOT_AVAILABLE"


def test_titulo_com_telefone_e_barrado(s):
    resposta = criar(s, title="Placa de vídeo, ligue (44) 99999-1234")

    assert resposta.status_code == 422 and resposta.json()["code"] == "PII_OR_CONTACT_DETECTED"


# ---------- lances ----------

def test_primeiro_lance_e_cobertura(s, leilao):
    primeiro = lance(s, leilao["id"], BUYER, 100_000)
    corpo = primeiro.json()
    assert primeiro.status_code == 201
    assert corpo["bid"]["mine"] is True and corpo["bid"]["status"] == "LEADING"
    assert corpo["auction"]["isLeading"] is True and corpo["auction"]["currentPriceCents"] == 100_000
    assert corpo["auction"]["minNextBidCents"] == 105_000 and corpo["extended"] is False

    coberto = lance(s, leilao["id"], OTHER, 105_000, lastSeenBid=100_000)
    assert coberto.status_code == 201
    visto_pelo_primeiro = s.get(f"/auctions/{leilao['id']}", BUYER).json()
    assert visto_pelo_primeiro["isLeading"] is False
    assert visto_pelo_primeiro["bidsCount"] == 2 and visto_pelo_primeiro["participants"] == 2


def test_regras_do_lance(s, leilao):
    id_ = leilao["id"]
    baixo = lance(s, id_, THIRD, 99_000)
    assert baixo.status_code == 422 and baixo.json()["code"] == "BID_TOO_LOW"
    proprio = lance(s, id_, SELLER, 100_000)
    assert proprio.status_code == 422 and proprio.json()["code"] == "OWN_AUCTION"

    lance(s, id_, BUYER, 100_000)
    de_novo = lance(s, id_, BUYER, 105_000, lastSeenBid=100_000)
    assert de_novo.status_code == 409 and de_novo.json()["code"] == "ALREADY_LEADING"
    # Sem cobrir pelo menos o incremento mínimo
    curto = lance(s, id_, OTHER, 102_000, lastSeenBid=100_000)
    assert curto.status_code == 422 and curto.json()["code"] == "BID_TOO_LOW"


def test_lance_desatualizado_devolve_o_estado_atual(s, leilao):
    id_ = leilao["id"]
    lance(s, id_, BUYER, 100_000)

    resposta = lance(s, id_, OTHER, 105_000, lastSeenBid=0)

    corpo = resposta.json()
    assert resposta.status_code == 409 and corpo["code"] == "BID_OUTDATED"
    assert corpo["auction"]["currentPriceCents"] == 100_000


def test_lance_nos_ultimos_3_minutos_prorroga_o_fim(s, leilao):
    fim = s.clock.now + timedelta(hours=24)
    s.clock.advance(hours=23, minutes=58)

    corpo = lance(s, leilao["id"], BUYER, 100_000).json()

    assert corpo["extended"] is True and corpo["auction"]["extensions"] == 1
    assert corpo["auction"]["endsAt"].startswith(iso(fim + timedelta(minutes=3))[:16])


def test_leilao_encerrado_mostra_o_vencedor_mascarado(s, leilao):
    s.services.profiles.profiles[BUYER] = PublicProfile("Marina Costa")
    lance(s, leilao["id"], BUYER, 100_000)
    s.clock.advance(hours=25)

    para_outra_pessoa = s.get(f"/auctions/{leilao['id']}", OTHER).json()
    para_o_vencedor = s.get(f"/auctions/{leilao['id']}", BUYER).json()

    assert para_outra_pessoa["status"] == "ENCERRADO" and para_outra_pessoa["isLeading"] is False
    assert para_outra_pessoa["winner"] == {
        "displayName": "M*** Costa", "amountCents": 100_000, "isMe": False,
    }
    assert para_o_vencedor["winner"]["isMe"] is True
    assert para_o_vencedor["winner"]["displayName"] == "Você"
    depois = lance(s, leilao["id"], OTHER, 105_000)
    assert depois.status_code == 409 and depois.json()["code"] == "AUCTION_ENDED"
    assert s.get(f"/auctions/{leilao['id']}/bids", OTHER).json()["data"][0]["status"] == "WON"


def test_leilao_inexistente_e_404(s):
    assert s.get("/auctions/nao-existe").json()["code"] == "AUCTION_NOT_FOUND"
    assert lance(s, "nao-existe", BUYER, 1).status_code == 404


def test_lista_de_lances_pagina_e_mascara_os_nomes(s, leilao):
    id_ = leilao["id"]
    s.services.profiles.profiles[BUYER] = PublicProfile("Lucas Martins")
    lance(s, id_, BUYER, 100_000)
    lance(s, id_, OTHER, 105_000)
    lance(s, id_, BUYER, 110_000)

    primeira = s.get(f"/auctions/{id_}/bids?limit=2", SELLER).json()

    assert [b["amountCents"] for b in primeira["data"]] == [110_000, 105_000]
    assert primeira["meta"] == {"nextCursor": "2", "limit": 2, "hasMore": True}
    assert primeira["data"][0]["bidderName"] == "L*** Martins" and primeira["data"][0]["mine"] is False
    segunda = s.get(f"/auctions/{id_}/bids?limit=2&cursor=2", SELLER).json()
    assert [b["amountCents"] for b in segunda["data"]] == [100_000]
    assert segunda["meta"]["hasMore"] is False and segunda["meta"]["nextCursor"] is None
    assert s.get(f"/auctions/{id_}/bids?cursor=abc", SELLER).status_code == 422


# ---------- captcha depois de lances seguidos ----------

def test_terceiro_lance_em_1_minuto_exige_captcha(s, leilao, monkeypatch):
    id_ = leilao["id"]
    verificados = []

    async def verificar(token, ip=None):
        verificados.append(token)
        return token == "valido"

    monkeypatch.setattr(s.app.state.captcha_gate._verifier, "verify", verificar)
    assert lance(s, id_, BUYER, 1).status_code == 422
    assert lance(s, id_, BUYER, 2).status_code == 422

    sem_token = lance(s, id_, BUYER, 100_000)
    assert sem_token.status_code == 403 and sem_token.json()["code"] == "CAPTCHA_REQUIRED"

    headers = s.headers(BUYER, key="11111111-1111-4111-8111-111111111111") | {
        "X-Turnstile-Token": "valido"
    }
    com_token = s.client.post(
        f"/api/v1/auctions/{id_}/bids", headers=headers, json={"amountCents": 100_000}
    )
    assert com_token.status_code == 201 and verificados == ["valido"]
    # Resolvido o captcha, a contagem recomeça.
    assert lance(s, id_, OTHER, 105_000).status_code == 201


def test_lance_exige_idempotency_key_e_repete_a_resposta(s, leilao):
    url = f"/api/v1/auctions/{leilao['id']}/bids"
    sem_chave = s.client.post(
        url, headers={"Authorization": s.headers(BUYER)["Authorization"]}, json={"amountCents": 100_000}
    )
    assert sem_chave.status_code == 400 and sem_chave.json()["code"] == "IDEMPOTENCY_KEY_REQUIRED"
    headers = s.headers(BUYER, key="22222222-2222-4222-8222-222222222222")
    primeira = s.client.post(url, headers=headers, json={"amountCents": 100_000})
    repetida = s.client.post(url, headers=headers, json={"amountCents": 100_000})
    assert primeira.status_code == repetida.status_code == 201
    assert repetida.headers.get("Idempotent-Replayed") == "true" and repetida.json() == primeira.json()
    assert s.get(f"/auctions/{leilao['id']}", SELLER).json()["bidsCount"] == 1
