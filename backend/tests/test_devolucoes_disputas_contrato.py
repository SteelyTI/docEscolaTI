"""Contrato em inglês de devolução e disputa usado pelo app mobile (EDTS-470)."""

import pytest

from tests.scenario import API, BUYER, OTHER, SELLER, Scenario
from tests.test_disputas_arbitragem_denuncias import delivered_order

RETURN = {
    "reason": "NAO_LIGA",
    "description": "O equipamento chegou sem ligar, oxidação na placa.",
    "serialNumber": "SN-XYZ-001",
    "evidenceIds": ["ev-video-01"],
}
DISPUTE = {
    "type": "ITEM_DIFERENTE",
    "desiredSolution": "ESTORNO_TOTAL",
    "description": "O vendedor não respondeu e o item veio diferente.",
    "evidenceIds": ["ev-video-02"],
    "requestTechnician": True,
}


@pytest.fixture
def s() -> Scenario:
    return Scenario()


def devolucao(s, order, user=BUYER, **over):
    return s.post(f"/orders/{order['id']}/returns", user, {**RETURN, **over})


def disputa(s, order, user=BUYER, **over):
    return s.post(f"/orders/{order['id']}/disputes", user, {**DISPUTE, **over})


def test_devolucao_nasce_aguardando_vendedor_com_protocolo(s):
    order = delivered_order(s)
    r = devolucao(s, order)
    assert r.status_code == 201, r.text
    body = r.json()
    assert body["status"] == "AGUARDANDO_VENDEDOR" and body["protocol"].startswith("GAR-")
    assert body["serialNumber"] == "SN-XYZ-001" and body["evidenceIds"] == ["ev-video-01"]
    got = s.get(f"/returns/{body['id']}", SELLER)
    assert got.status_code == 200 and got.json()["id"] == body["id"]
    # a devolução pausa o escrow como a garantia em português
    assert s.get(f"/orders/{order['id']}").json()["escrow"]["status"] == "RETIDO"


def test_devolucao_exige_evidencias_com_errors(s):
    order = delivered_order(s)
    r = devolucao(s, order, description="", serialNumber="", evidenceIds=[])
    assert r.status_code == 422 and r.json()["code"] == "EVIDENCE_REQUIRED"
    assert {e["field"] for e in r.json()["errors"]} == {"description", "serialNumber", "evidenceIds"}


def test_devolucao_erros_de_estado(s):
    order = delivered_order(s)
    assert devolucao(s, order).status_code == 201
    again = devolucao(s, order)
    assert again.status_code == 409 and again.json()["code"] == "RETURN_ALREADY_OPEN"
    pending = disputa(s, order)
    assert pending.status_code == 409 and pending.json()["code"] == "RETURN_PENDING"


def test_devolucao_nao_entregue_e_fora_do_prazo(s):
    pedido, _ = s.order_ready_to_scan()
    r = devolucao(s, pedido)
    assert r.status_code == 422 and r.json()["code"] == "ORDER_NOT_DELIVERED"
    s2 = Scenario()
    order2 = delivered_order(s2)
    s2.clock.advance(days=7, seconds=1)
    late = devolucao(s2, order2)
    assert late.status_code == 422 and late.json()["code"] == "WARRANTY_EXPIRED"


def test_devolucao_so_do_comprador_e_404_para_estranhos(s):
    order = delivered_order(s)
    assert devolucao(s, order, user=SELLER).status_code == 403
    created = devolucao(s, order).json()
    assert s.get(f"/returns/{created['id']}", OTHER).json()["code"] == "RETURN_NOT_FOUND"
    assert s.get("/returns/nao-existe").json()["code"] == "RETURN_NOT_FOUND"


def test_devolucao_com_dado_pessoal_e_bloqueada(s):
    order = delivered_order(s)
    r = devolucao(s, order, description="Me chame no whatsapp 11 98888-7777 para combinar.")
    assert r.status_code == 422 and r.json()["code"] == "PII_OR_CONTACT_DETECTED"


def test_devolucao_vira_deferida_por_revelia(s):
    order = delivered_order(s)
    created = devolucao(s, order).json()
    s.clock.advance(days=3, seconds=1)
    got = s.get(f"/returns/{created['id']}").json()
    assert got["status"] == "DEFERIDA_REVELIA" and got["resolvedAt"] is not None


def test_disputa_abre_lista_e_detalha(s):
    order = delivered_order(s)
    r = disputa(s, order)
    assert r.status_code == 201, r.text
    d = r.json()
    assert d["number"].startswith("DSP-") and d["status"] == "ABERTA"
    assert d["desiredSolution"] == "ESTORNO_TOTAL" and d["requestTechnician"] is True
    listed = s.get("/disputes", SELLER).json()
    assert [i["id"] for i in listed["data"]] == [d["id"]]
    assert set(listed["data"][0]) == {"id", "number", "orderId", "status", "createdAt"}
    assert s.get(f"/disputes?orderId={order['id']}").json()["data"][0]["id"] == d["id"]
    assert s.get("/disputes?orderId=outro").json()["data"] == []
    assert s.get("/disputes", OTHER).json()["data"] == []
    assert s.get(f"/disputes/{d['id']}", SELLER).json()["id"] == d["id"]
    assert s.get(f"/disputes/{d['id']}", OTHER).json()["code"] == "DISPUTE_NOT_FOUND"
    again = disputa(s, order)
    assert again.status_code == 409 and again.json()["code"] == "DISPUTE_ALREADY_OPEN"
    ret = devolucao(s, order)
    assert ret.status_code == 409 and ret.json()["code"] == "DISPUTE_ALREADY_OPEN"


def test_disputa_validacao_e_devolucao_fora_da_lista(s):
    order = delivered_order(s)
    bad = disputa(s, order, desiredSolution="OUTRA", description="curta")
    assert bad.status_code == 422 and bad.json()["code"] == "VALIDATION_ERROR"
    assert bad.json()["errors"]
    created = devolucao(s, order).json()
    assert s.get("/disputes").json()["data"] == []
    assert s.get(f"/disputes/{created['id']}").json()["code"] == "DISPUTE_NOT_FOUND"


def test_evidencias_da_disputa(s):
    order = delivered_order(s)
    d = disputa(s, order).json()
    video = {"kind": "VIDEO", "mediaId": "m1", "url": "https://x.supabase.co/v.mp4",
             "sizeBytes": 1000, "durationMs": 12000}
    r = s.post(f"/disputes/{d['id']}/evidences", SELLER, video)
    assert r.status_code == 201 and r.json()["kind"] == "VIDEO"
    text = s.post(f"/disputes/{d['id']}/evidences", BUYER, {"kind": "TEXT", "tag": "SERIAL", "text": "SN-1"})
    assert text.status_code == 201
    got = s.get(f"/disputes/{d['id']}", BUYER).json()
    kinds = sorted((e["kind"], e["tag"]) for e in got["evidences"])
    assert kinds == [("TEXT", "SERIAL"), ("VIDEO", None)]
    big = s.post(f"/disputes/{d['id']}/evidences", BUYER, {**video, "sizeBytes": 60 * 1024 * 1024})
    assert big.status_code == 413 and big.json()["code"] == "EVIDENCE_TOO_LARGE"
    long = s.post(f"/disputes/{d['id']}/evidences", BUYER, {**video, "durationMs": 31_000})
    assert long.status_code == 422 and long.json()["code"] == "EVIDENCE_TOO_LONG"
    local = s.post(f"/disputes/{d['id']}/evidences", BUYER, {**video, "url": "file:///data/v.mp4"})
    assert local.json()["code"] == "VALIDATION_ERROR"
    pii = s.post(f"/disputes/{d['id']}/evidences", BUYER,
                 {"kind": "TEXT", "tag": "RELATO", "text": "Escreva para fulano@exemplo.com"})
    assert pii.json()["code"] == "PII_OR_CONTACT_DETECTED"
    assert s.post("/disputes/nao-existe/evidences", BUYER, {"kind": "TEXT", "text": "oi"}).json()["code"] == "DISPUTE_NOT_FOUND"


def test_evidencia_em_disputa_encerrada_da_409(s):
    order = delivered_order(s)
    d = disputa(s, order).json()
    s.clock.advance(days=3, seconds=1)  # revelia decide a favor do comprador
    r = s.post(f"/disputes/{d['id']}/evidences", BUYER, {"kind": "TEXT", "text": "Mais um detalhe do defeito."})
    assert r.status_code == 409 and r.json()["code"] == "DISPUTE_CLOSED"


def test_rotas_em_portugues_continuam(s):
    order = delivered_order(s)
    r = s.post("/garantia/solicitacoes", BUYER, {"orderId": order["id"], "descricao": "Produto não liga."})
    assert r.status_code == 201
    assert s.get("/disputas").json()[0]["id"] == r.json()["id"]
    # a devolução aberta pela rota em português também aparece em /returns
    assert s.get(f"/returns/{r.json()['id']}").json()["protocol"].startswith("GAR-")


def test_disputa_idempotency_key_obrigatoria(s):
    order = delivered_order(s)
    r = s.client.post(API + f"/orders/{order['id']}/disputes", json=DISPUTE, headers=s.headers(BUYER))
    assert r.status_code == 400 and r.json()["code"] == "IDEMPOTENCY_KEY_REQUIRED"


def test_garantia_do_pedido(s):
    pedido, _ = s.order_ready_to_scan()
    w = s.get(f"/orders/{pedido['id']}/warranty").json()
    assert w["eligible"] is False and w["code"] == "ORDER_NOT_DELIVERED" and w["endsAt"] is None
    s2 = Scenario()
    order = delivered_order(s2)
    w = s2.get(f"/orders/{order['id']}/warranty").json()
    assert w["eligible"] is True and w["code"] is None and w["days"] == 7
    assert w["returnId"] is None and w["disputeId"] is None
    created = devolucao(s2, order).json()
    w = s2.get(f"/orders/{order['id']}/warranty").json()
    assert w["eligible"] is False and w["code"] == "RETURN_ALREADY_OPEN"
    assert w["returnId"] == created["id"] and w["returnStatus"] == "AGUARDANDO_VENDEDOR"
    assert s2.get(f"/orders/{order['id']}/warranty", SELLER).json()["code"] == "NOT_ORDER_BUYER"
    assert s2.get(f"/orders/{order['id']}/warranty", OTHER).json()["code"] == "ORDER_NOT_FOUND"
    s2.clock.advance(days=3, seconds=1)  # revelia estorna; a devolução aparece como deferida
    assert s2.get(f"/orders/{order['id']}/warranty").json()["returnStatus"] == "DEFERIDA_REVELIA"


def test_evidencia_do_pedido(s):
    order = delivered_order(s)
    video = {"kind": "VIDEO", "mediaId": "m1", "url": "https://x.supabase.co/v.mp4",
             "sizeBytes": 1000, "durationMs": 12000}
    r = s.post(f"/orders/{order['id']}/evidences", BUYER, video)
    assert r.status_code == 201 and r.json()["id"] == video["url"]
    txt = s.post(f"/orders/{order['id']}/evidences", BUYER, {"kind": "TEXT", "tag": "SERIAL", "text": "SN-1"})
    assert txt.status_code == 201 and txt.json()["id"].startswith("text-")
    assert s.post(f"/orders/{order['id']}/evidences", SELLER, video).json()["code"] == "NOT_ORDER_BUYER"
    assert s.post(f"/orders/{order['id']}/evidences", OTHER, video).json()["code"] == "ORDER_NOT_FOUND"
    big = s.post(f"/orders/{order['id']}/evidences", BUYER, {**video, "sizeBytes": 60 * 1024 * 1024})
    assert big.status_code == 413
    pii = s.post(f"/orders/{order['id']}/evidences", BUYER,
                 {"kind": "TEXT", "tag": "RELATO", "text": "Escreva para fulano@exemplo.com"})
    assert pii.json()["code"] == "PII_OR_CONTACT_DETECTED"
    # o id devolvido serve em evidenceIds
    assert devolucao(s, order, evidenceIds=[r.json()["id"]]).status_code == 201
