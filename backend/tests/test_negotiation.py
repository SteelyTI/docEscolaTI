"""Chat (tela 022), propostas (023 e 024) e notificações (002)."""

import pytest

from app.domain.models import OfferStatus
from tests.scenario import BUYER, OFFER, OTHER, SELLER, Scenario

CONTACT = "Me chama no 44 99988-7766 ou teste@example.com"


@pytest.fixture
def s() -> Scenario:
    return Scenario()


def open_chat(s: Scenario, user: str = BUYER) -> str:
    r = s.post("/chats", user, {"offerId": OFFER})
    assert r.status_code in (200, 201), r.text
    return r.json()["id"]


def send(s: Scenario, chat_id: str, text: str, user: str = BUYER):
    return s.post(f"/chats/{chat_id}/messages", user, {"content": text})


def propose(s: Scenario, amount: int = 155_000, user: str = BUYER, **extra):
    return s.post(f"/offers/{OFFER}/proposals", user, {"amountCents": amount, **extra})


# ---------- chat ----------

def test_abre_uma_conversa_por_comprador(s):
    first = s.post("/chats", BUYER, {"offerId": OFFER})
    again = s.post("/chats", BUYER, {"offerId": OFFER})
    assert first.status_code == 201 and again.status_code == 200
    assert first.json()["id"] == again.json()["id"]
    assert s.post("/chats", SELLER, {"offerId": OFFER}).json()["code"] == "OWN_OFFER"


def test_pii_bloqueada_com_422_e_nada_gravado(s):
    chat = open_chat(s)
    r = send(s, chat, CONTACT)
    body = r.json()
    assert r.status_code == 422 and body["code"] == "PII_OR_CONTACT_DETECTED"
    assert r.headers["content-type"].startswith("application/problem+json")
    assert {e["code"] for e in body["errors"]} == {"PHONE", "EMAIL"}
    assert "99988" not in r.text and "example.com" not in r.text
    assert s.get(f"/chats/{chat}/messages").json()["data"] == []
    assert s.get("/notifications", SELLER).json()["data"] == []


def test_log_da_censura_nao_tem_o_dado(s, caplog):
    caplog.set_level("INFO", logger="steely.moderation")
    send(s, open_chat(s), CONTACT)
    assert "PHONE" in caplog.text and "99988" not in caplog.text


def test_telefone_quebrado_em_varias_mensagens(s):
    chat = open_chat(s)
    assert send(s, chat, "44 999").status_code == 201
    assert send(s, chat, "88-7766").json()["code"] == "PII_OR_CONTACT_DETECTED"


def test_mensagem_limpa_chega_e_marca_leitura(s):
    chat = open_chat(s)
    assert send(s, chat, "A placa nunca foi aberta?").status_code == 201
    assert s.get(f"/chats/{chat}", SELLER).json()["unreadCount"] == 1
    page = s.get(f"/chats/{chat}/messages", SELLER).json()
    assert page["data"][0]["content"] == "A placa nunca foi aberta?"
    assert s.get(f"/chats/{chat}", SELLER).json()["unreadCount"] == 0


def test_terceiro_nao_enxerga_a_conversa(s):
    chat = open_chat(s)
    assert s.get(f"/chats/{chat}", OTHER).status_code == 404
    assert send(s, chat, "oi", OTHER).status_code == 404
    assert s.get("/chats", OTHER).json()["data"] == []


def test_contato_liberado_so_para_quem_reservou(s):
    mine, other = open_chat(s), open_chat(s, OTHER)
    proposal = propose(s).json()
    assert send(s, mine, CONTACT).status_code == 422  # proposta pendente não é reserva
    s.post(f"/proposals/{proposal['id']}/accept", SELLER)
    assert s.get(f"/chats/{mine}").json()["contactsReleased"] is True
    assert send(s, mine, CONTACT).status_code == 201
    assert send(s, mine, CONTACT, SELLER).status_code == 201
    assert send(s, other, CONTACT, OTHER).status_code == 422
    assert send(s, other, CONTACT, SELLER).status_code == 422


def test_oferta_encerrada_fica_so_leitura(s):
    chat = open_chat(s)
    s.offer.status = OfferStatus.REMOVIDA
    assert send(s, chat, "ainda tem?").json()["code"] == "CHAT_READ_ONLY"
    assert s.get(f"/chats/{chat}").json()["readOnly"] is True


# ---------- propostas ----------

def test_proposta_com_troca(s):
    r = propose(
        s, tradeItem={"description": "Ryzen 5 3600", "estimatedValueCents": 42_000},
        message="Consigo retirar amanhã às 18h.",
    )
    assert r.status_code == 201
    assert r.json()["cashAmountCents"] == 113_000 and r.json()["status"] == "PENDENTE"
    received = s.get("/proposals", SELLER).json()["data"]
    assert [p["id"] for p in received] == [r.json()["id"]]
    note = s.get("/notifications", SELLER).json()
    assert note["unreadCount"] == 1 and note["data"][0]["type"] == "PROPOSAL_RECEIVED"


@pytest.mark.parametrize(
    ("amount", "extra", "code"),
    [
        (144_999, {}, "PROPOSAL_BELOW_MINIMUM"),
        (150_000, {"message": "zap 44 99988-7766"}, "PII_OR_CONTACT_DETECTED"),
        (
            150_000,
            {"tradeItem": {"description": "GTX", "estimatedValueCents": 150_000}},
            "VALIDATION_ERROR",
        ),
    ],
)
def test_proposta_recusada_na_entrada(s, amount, extra, code):
    r = propose(s, amount, **extra)
    assert r.status_code == 422 and r.json()["code"] == code
    assert s.get("/proposals", SELLER).json()["data"] == []


def test_uma_pendente_por_comprador_e_nunca_no_proprio_anuncio(s):
    propose(s)
    assert propose(s).json()["code"] == "PROPOSAL_ALREADY_PENDING"
    assert propose(s, user=SELLER).json()["code"] == "OWN_OFFER"


def test_vez_de_responder_e_limite_de_tres_rodadas(s):
    pid = propose(s).json()["id"]
    assert s.post(f"/proposals/{pid}/accept", BUYER).json()["code"] == "PROPOSAL_NOT_YOUR_TURN"
    for user in (SELLER, BUYER, SELLER):
        r = s.post(f"/proposals/{pid}/counter", user, {"amountCents": 158_000})
        assert r.status_code == 200, r.text
    r = s.post(f"/proposals/{pid}/counter", BUYER, {"amountCents": 158_000})
    assert r.json()["code"] == "COUNTER_LIMIT_REACHED"
    r = s.post(f"/proposals/{pid}/accept", BUYER)
    assert r.json()["status"] == "ACEITA" and s.offer.status is OfferStatus.RESERVADA


def test_aceite_reserva_e_cancela_as_concorrentes(s):
    mine = propose(s).json()["id"]
    other = propose(s, 160_000, OTHER).json()["id"]
    s.post(f"/proposals/{mine}/accept", SELLER)
    assert s.get(f"/proposals/{other}", OTHER).json()["status"] == "CANCELADA"
    assert s.checkout(user=OTHER).json()["code"] == "OFFER_NOT_AVAILABLE"
    preview = s.get("/checkout/preview", params={"offerId": OFFER}).json()
    assert preview["amountCents"] == 155_000 and preview["proposalId"] == mine


def test_recusar_e_cancelar(s):
    pid = propose(s).json()["id"]
    assert s.post(f"/proposals/{pid}/reject", SELLER).json()["status"] == "RECUSADA"
    pid = propose(s).json()["id"]
    assert s.post(f"/proposals/{pid}/reject", BUYER).json()["status"] == "CANCELADA"
    assert s.post(f"/proposals/{pid}/accept", SELLER).json()["code"] == "PROPOSAL_NOT_PENDING"
    assert s.get(f"/proposals/{pid}", OTHER).status_code == 404


def test_proposta_expira_em_24h(s):
    pid = propose(s).json()["id"]
    s.clock.advance(hours=24)
    assert s.get(f"/proposals/{pid}").json()["status"] == "EXPIRADA"


def test_reserva_nao_paga_volta_ao_catalogo(s):
    pid = propose(s).json()["id"]
    s.post(f"/proposals/{pid}/accept", SELLER)
    s.clock.advance(hours=48)
    assert s.get(f"/proposals/{pid}").json()["status"] == "EXPIRADA"
    assert s.offer.status is OfferStatus.ATIVA and s.offer.reserved_for is None


# ---------- notificações ----------

def test_marcar_notificacoes_como_lidas(s):
    chat = open_chat(s)
    send(s, chat, "primeira")
    send(s, chat, "segunda")
    items = s.get("/notifications", SELLER).json()["data"]
    assert s.post(f"/notifications/{items[0]['id']}/read", OTHER).status_code == 404
    assert s.post(f"/notifications/{items[0]['id']}/read", SELLER).json()["readAt"]
    assert s.post("/notifications/read-all", SELLER).json() == {"updated": 1}
    assert s.get("/notifications", SELLER).json()["unreadCount"] == 0
    empty = s.get("/notifications", SELLER, params={"category": "CONTA"}).json()
    assert empty["data"] == []


# ---------- resumo do checkout: os nomes que o site e o app mandam ----------

def test_preview_do_checkout_le_offerId_e_proposalId(s):
    preco_cheio = s.get("/checkout/preview", params={"offerId": OFFER})
    assert preco_cheio.status_code == 200 and preco_cheio.json()["proposalId"] is None

    mine = propose(s).json()["id"]
    s.post(f"/proposals/{mine}/accept", SELLER)
    da_proposta = s.get("/checkout/preview", params={"offerId": OFFER, "proposalId": mine})
    assert da_proposta.status_code == 200
    assert da_proposta.json()["amountCents"] == 155_000 and da_proposta.json()["proposalId"] == mine


def test_preview_do_checkout_recusa_proposta_que_nao_vale_mais(s):
    sem_proposta = s.get("/checkout/preview", params={"offerId": OFFER, "proposalId": "qualquer"})
    assert sem_proposta.status_code == 409 and sem_proposta.json()["code"] == "PROPOSAL_NOT_ACCEPTED"

    mine = propose(s).json()["id"]
    s.post(f"/proposals/{mine}/accept", SELLER)
    outra = s.get("/checkout/preview", params={"offerId": OFFER, "proposalId": "outra-proposta"})
    assert outra.status_code == 409 and outra.json()["code"] == "PROPOSAL_NOT_ACCEPTED"


def test_preview_do_checkout_exige_offerId(s):
    for params in ({}, {"offer_id": OFFER}, {"proposalId": "x"}):
        resposta = s.get("/checkout/preview", params=params)
        assert resposta.status_code == 422, params
        assert resposta.json()["errors"][0]["field"] == "query.offerId"
