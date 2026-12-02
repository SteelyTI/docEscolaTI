"""`/offers`: anúncios no formato do app (camelCase, `{data, meta}`, nomes do mobile)."""

import pytest

from app.repositories.listings import OfferActivity
from tests.scenario import BUYER, OTHER, SELLER, Scenario


@pytest.fixture
def s() -> Scenario:
    return Scenario()


def anunciar(s: Scenario, titulo: str, preco: int, *, categoria="gpu", condicao="USADO",
             lat=-23.42, lon=-51.93, user=SELLER) -> dict:
    resposta = s.post(
        "/anuncios/", user,
        {
            "titulo": titulo, "categoria": categoria, "condicao": condicao,
            "preco_centavos": preco, "cidade": "Maringá", "estado": "PR",
            "bairro_aproximado": "Zona 7", "latitude": lat, "longitude": lon,
        },
    )
    assert resposta.status_code == 201, resposta.text
    return resposta.json()


@pytest.fixture
def vitrine(s):
    return {
        "placa": anunciar(s, "Placa de vídeo 8GB GDDR6", 165_000),
        "cpu": anunciar(s, "Processador 8 núcleos AM4", 98_000, categoria="cpu", lat=-23.45, lon=-51.95),
        "sucata": anunciar(s, "Placa-mãe para sucata", 5_000, categoria="motherboard",
                           condicao="DEFEITO_SUCATA", lat=-23.9, lon=-51.5),
    }


# ---------- feed e busca ----------

def test_feed_no_formato_do_app(s, vitrine):
    resposta = s.get("/offers/feed", BUYER)

    corpo = resposta.json()
    assert resposta.status_code == 200
    assert corpo["meta"] == {"nextCursor": None, "limit": 20, "hasMore": False}
    primeiro = corpo["data"][0]
    assert set(primeiro) == {
        "id", "title", "priceCents", "category", "operationalState", "status", "neighborhood",
        "distanceKm", "boostedUntil", "inAuction", "sellerId", "coverUrl",
    }
    assert {o["category"] for o in corpo["data"]} == {"Placa de vídeo", "Processador", "Placa-mãe"}
    assert primeiro["status"] == "ATIVA" and primeiro["inAuction"] is False


def test_feed_filtra_por_nome_da_categoria_e_pagina(s, vitrine):
    so_cpu = s.get("/offers/feed?category=Processador", BUYER).json()
    assert [o["title"] for o in so_cpu["data"]] == ["Processador 8 núcleos AM4"]

    primeira = s.get("/offers/feed?limit=2", BUYER).json()
    assert len(primeira["data"]) == 2 and primeira["meta"]["hasMore"] is True
    segunda = s.get(f"/offers/feed?limit=2&cursor={primeira['meta']['nextCursor']}", BUYER).json()
    assert len(segunda["data"]) == 1 and segunda["meta"]["hasMore"] is False


def test_busca_por_texto_preco_e_estado(s, vitrine):
    def titulos(query: str) -> list[str]:
        return [o["title"] for o in s.get(f"/offers/search?{query}", BUYER).json()["data"]]

    assert titulos("q=placa&sort=price_asc") == ["Placa-mãe para sucata", "Placa de vídeo 8GB GDDR6"]
    assert titulos("q=placa&sort=price_desc")[0] == "Placa de vídeo 8GB GDDR6"
    assert titulos("minPriceCents=90000&maxPriceCents=100000") == ["Processador 8 núcleos AM4"]
    assert titulos("condition=NAO_FUNCIONA_CONHECIDO") == ["Placa-mãe para sucata"]
    assert len(titulos("condition=FUNCIONA")) == 2
    assert titulos("category=Placa de vídeo") == ["Placa de vídeo 8GB GDDR6"]


def test_busca_por_raio_traz_a_distancia_e_ordena_pelo_mais_perto(s, vitrine):
    resposta = s.get("/offers/search?lat=-23.42&lon=-51.93&radiusKm=25", BUYER).json()

    titulos = [o["title"] for o in resposta["data"]]
    assert titulos == ["Placa de vídeo 8GB GDDR6", "Processador 8 núcleos AM4"]
    assert resposta["data"][0]["distanceKm"] < resposta["data"][1]["distanceKm"]


def test_busca_valida_os_parametros(s, vitrine):
    for query in ("minPriceCents=500&maxPriceCents=100", "condition=QUEBRADO", "radiusKm=500",
                  "sort=aleatorio", "cursor=abc"):
        assert s.get(f"/offers/search?{query}", BUYER).status_code == 422, query


def test_busca_pagina_por_deslocamento(s, vitrine):
    primeira = s.get("/offers/search?limit=2&sort=price_asc", BUYER).json()
    assert [o["priceCents"] for o in primeira["data"]] == [5_000, 98_000]
    assert primeira["meta"] == {"nextCursor": "2", "limit": 2, "hasMore": True}
    segunda = s.get("/offers/search?limit=2&sort=price_asc&cursor=2", BUYER).json()
    assert [o["priceCents"] for o in segunda["data"]] == [165_000]
    assert segunda["meta"]["hasMore"] is False


def test_rotas_pedem_login(s):
    for caminho in ("/offers/feed", "/offers/search", "/offers/me", f"/users/{SELLER}/offers"):
        assert s.client.get(f"/api/v1{caminho}").status_code == 401


# ---------- detalhe, meus anúncios e vendedor ----------

def test_detalhe_conta_visualizacao_so_de_quem_nao_e_o_dono(s, vitrine):
    id_ = vitrine["placa"]["id"]

    visto = s.get(f"/offers/{id_}", BUYER).json()
    assert visto["views"] == 1 and visto["seller"]["id"] == SELLER
    assert visto["seller"]["displayName"] and visto["auctionId"] is None
    assert visto["description"] is None and visto["photos"] == [] and visto["specs"] == []
    assert s.get(f"/offers/{id_}", SELLER).json()["views"] == 1  # o dono não soma
    assert s.get("/offers/nao-existe", BUYER).status_code == 404


def test_meus_anuncios_trazem_so_os_meus_e_nao_os_removidos(s, vitrine):
    anunciar(s, "Fonte 650W de outra pessoa", 30_000, categoria="psu", user=OTHER)
    s.post(f"/offers/{vitrine['sucata']['id']}/cancel", SELLER)

    minhas = s.get("/offers/me", SELLER).json()["data"]

    assert {o["title"] for o in minhas} == {"Placa de vídeo 8GB GDDR6", "Processador 8 núcleos AM4"}
    primeira = minhas[0]
    assert {"views", "chats", "openProposals", "hasSchedule", "version", "createdAt"} <= set(primeira)
    assert isinstance(primeira["version"], int)


def test_anuncios_ativos_de_uma_pessoa(s, vitrine):
    s.post(f"/offers/{vitrine['cpu']['id']}/pause", SELLER, {"reason": "Viagem"})

    ativos = s.get(f"/users/{SELLER}/offers", BUYER).json()["data"]

    assert {o["title"] for o in ativos} == {"Placa de vídeo 8GB GDDR6", "Placa-mãe para sucata"}
    assert s.get(f"/users/{OTHER}/offers", BUYER).json()["data"] == []


# ---------- pausar, reabrir e cancelar ----------

def test_pausar_e_reabrir(s, vitrine):
    id_ = vitrine["placa"]["id"]

    sem_motivo = s.post(f"/offers/{id_}/pause", SELLER, {})
    assert sem_motivo.status_code == 422

    pausado = s.post(f"/offers/{id_}/pause", SELLER, {"reason": "Vou revisar o preço"})
    assert pausado.status_code == 200 and pausado.json()["status"] == "PAUSADA"
    assert id_ not in [o["id"] for o in s.get("/offers/feed", BUYER).json()["data"]]
    de_novo = s.post(f"/offers/{id_}/pause", SELLER, {"reason": "Outra vez"})
    assert de_novo.status_code == 409 and de_novo.json()["code"] == "OFFER_INVALID_STATUS"

    reaberto = s.post(f"/offers/{id_}/reactivate", SELLER)
    assert reaberto.status_code == 200 and reaberto.json()["status"] == "ATIVA"
    assert s.post(f"/offers/{id_}/reactivate", SELLER).json()["code"] == "OFFER_INVALID_STATUS"


def test_so_o_dono_mexe_no_anuncio(s, vitrine):
    id_ = vitrine["placa"]["id"]

    for acao, corpo in (("pause", {"reason": "x"}), ("reactivate", None), ("cancel", None)):
        assert s.post(f"/offers/{id_}/{acao}", OTHER, corpo).status_code == 404


def test_cancelar_tira_do_feed_e_nao_aparece_mais(s, vitrine):
    id_ = vitrine["placa"]["id"]

    cancelado = s.post(f"/offers/{id_}/cancel", SELLER)

    assert cancelado.status_code == 200 and cancelado.json()["status"] == "CANCELADA"
    assert s.get(f"/offers/{id_}", BUYER).status_code == 404
    assert s.post(f"/offers/{id_}/cancel", SELLER).status_code == 404


@pytest.mark.parametrize(
    "activity, acao, corpo, codigo",
    [
        (OfferActivity(has_negotiation=True), "pause", {"reason": "x"}, "OFFER_HAS_SCHEDULE"),
        (OfferActivity(auction_id="l1"), "pause", {"reason": "x"}, "OFFER_IN_AUCTION"),
        (OfferActivity(has_negotiation=True), "cancel", None, "OFFER_HAS_ACTIVE_LINKS"),
        (OfferActivity(auction_id="l1"), "cancel", None, "OFFER_HAS_ACTIVE_LINKS"),
    ],
)
def test_pedido_ou_leilao_em_andamento_trava_pausar_e_cancelar(
    s, vitrine, monkeypatch, activity, acao, corpo, codigo
):
    id_ = vitrine["placa"]["id"]

    async def atividade(ids):
        return {i: activity for i in ids}

    monkeypatch.setattr(s.app.state.listings, "activity", atividade)

    resposta = s.post(f"/offers/{id_}/{acao}", SELLER, corpo)

    assert resposta.status_code == 409 and resposta.json()["code"] == codigo


def test_atividade_do_anuncio_aparece_nos_meus_anuncios_e_no_card(s, vitrine, monkeypatch):
    id_ = vitrine["placa"]["id"]

    async def atividade(ids):
        return {i: OfferActivity(chats=3, open_proposals=2, auction_id="l9") for i in ids if i == id_}

    monkeypatch.setattr(s.app.state.listings, "activity", atividade)

    meu = next(o for o in s.get("/offers/me", SELLER).json()["data"] if o["id"] == id_)
    assert (meu["chats"], meu["openProposals"], meu["inAuction"], meu["auctionId"]) == (3, 2, True, "l9")
    card = next(o for o in s.get("/offers/feed", BUYER).json()["data"] if o["id"] == id_)
    assert card["inAuction"] is True
    assert s.get(f"/offers/{id_}", BUYER).json()["auctionId"] == "l9"


# ---------- referência de preço ----------

def test_referencia_de_preco_traz_menor_e_maior(s):
    anunciar(s, "Placa de vídeo 8GB GDDR6", 165_000)
    anunciar(s, "Placa de vídeo 8GB GDDR6 usada", 155_000)
    anunciar(s, "Placa de vídeo 8GB GDDR6 seminova", 180_000)
    anunciar(s, "Processador 8 núcleos AM4", 98_000, categoria="cpu")
    r = s.get("/offers/price-reference?category=Placa de vídeo&title=Placa de vídeo 8GB", BUYER)
    assert r.status_code == 200, r.text
    assert r.json() == {"minCents": 155_000, "maxCents": 180_000}


def test_referencia_de_preco_sem_amostra_e_404_e_categoria_invalida_422(s):
    anunciar(s, "Placa de vídeo 8GB GDDR6", 165_000)
    r = s.get("/offers/price-reference?category=gpu&title=Placa de vídeo 8GB", BUYER)
    assert r.status_code == 404 and r.json()["code"] == "PRICE_REFERENCE_NOT_FOUND"
    r = s.get("/offers/price-reference?category=xyz&title=Placa", BUYER)
    assert r.status_code == 422
    assert s.get("/offers/price-reference?category=gpu", BUYER).status_code == 422
