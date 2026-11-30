"""Garantia, disputa, laudo técnico, arbitragem e denúncias/sanções (ADR-03, ADR-06; EDTS-446)."""

import pytest

from tests.scenario import BUYER, OTHER, SELLER, Scenario

MOD1 = "44444444-4444-4444-8444-444444444444"
MOD2 = "55555555-5555-4555-8555-555555555555"


@pytest.fixture
def s() -> Scenario:
    return Scenario()


def delivered_order(s: Scenario, **checkout) -> dict:
    order, qr = s.order_ready_to_scan(**checkout)
    r = s.confirm_delivery(order["id"], qrPayload=qr["payload"])
    assert r.status_code == 200, r.text
    return s.get(f"/orders/{order['id']}").json()


def laudo_completo(s: Scenario, dispute_id: str, user: str = BUYER) -> dict:
    body = {
        "relato": "O equipamento chegou sem ligar, oxidação visível na placa.",
        "videoUrl": "https://storage.steely.local/disputes-laudos/video-01.mp4",
        "serialNumberInformed": "SN-XYZ-001",
        "photoUrls": ["https://storage.steely.local/disputes-laudos/foto-01.jpg"],
    }
    return s.post(f"/disputas/{dispute_id}/laudos", user, body)


def mod_headers(s: Scenario, moderator: str) -> dict:
    return s.headers(moderator, role="moderador")


# ---------- garantia (janela de 7 dias) ----------

def test_garantia_dentro_do_prazo(s):
    order = delivered_order(s)
    r = s.post("/garantia/solicitacoes", BUYER, {"orderId": order["id"], "descricao": "Produto não liga."})
    assert r.status_code == 201, r.text
    body = r.json()
    assert body["reason"] == "DEVOLUCAO" and body["status"] == "ABERTA"
    assert s.get(f"/orders/{order['id']}").json()["escrow"]["status"] == "RETIDO"


def test_garantia_so_o_comprador_abre(s):
    order = delivered_order(s)
    r = s.post("/garantia/solicitacoes", SELLER, {"orderId": order["id"], "descricao": "Produto não liga."})
    assert r.status_code == 403


def test_garantia_fora_do_prazo_e_indeferida(s):
    order = delivered_order(s)
    s.clock.advance(days=7, seconds=1)
    r = s.post("/garantia/solicitacoes", BUYER, {"orderId": order["id"], "descricao": "Só notei agora."})
    assert r.status_code == 422 and r.json()["code"] == "DISPUTE_WINDOW_EXPIRED"


def test_garantia_antes_da_entrega_e_recusada(s):
    order = s.checkout().json()
    r = s.post("/garantia/solicitacoes", BUYER, {"orderId": order["id"], "descricao": "Ainda nem chegou."})
    assert r.status_code == 409


# ---------- abertura de disputa pausa o escrow ----------

def test_disputa_aberta_pausa_a_liberacao_do_escrow():
    # Prazo de resposta bem maior que a custódia para isolar o efeito da pausa da revelia.
    s = Scenario(dispute_response_days=60)
    order = delivered_order(s)
    r = s.post("/disputas", BUYER, {"orderId": order["id"], "descricao": "Vendedor sumiu após a venda."})
    assert r.status_code == 201, r.text
    assert s.get(f"/orders/{order['id']}").json()["escrow"]["status"] == "RETIDO"
    s.clock.advance(days=30)  # custódia venceria, mas a disputa bloqueia
    assert s.get(f"/orders/{order['id']}").json()["escrow"]["status"] == "RETIDO"


def test_nao_abre_duas_disputas_para_o_mesmo_pedido(s):
    order = delivered_order(s)
    s.post("/disputas", BUYER, {"orderId": order["id"], "descricao": "Primeira reclamação."})
    r = s.post("/disputas", BUYER, {"orderId": order["id"], "descricao": "Segunda reclamação."})
    assert r.status_code == 409 and r.json()["code"] == "DISPUTE_ALREADY_OPEN"


# ---------- laudo técnico ----------

def test_laudo_incompleto_e_recusado(s):
    order = delivered_order(s)
    dispute = s.post("/garantia/solicitacoes", BUYER, {"orderId": order["id"], "descricao": "O produto chegou e não liga mesmo na tomada."}).json()
    r = s.post(
        f"/disputas/{dispute['id']}/laudos", BUYER,
        {"relato": "", "videoUrl": "", "serialNumberInformed": ""},
    )
    assert r.status_code == 422 and r.json()["code"] == "EVIDENCE_INCOMPLETE"


def test_laudo_completo_move_para_analise_tecnica(s):
    order = delivered_order(s)
    dispute = s.post("/garantia/solicitacoes", BUYER, {"orderId": order["id"], "descricao": "O produto chegou e não liga mesmo na tomada."}).json()
    r = laudo_completo(s, dispute["id"])
    assert r.status_code == 201, r.text
    assert r.json()["serialNumberMatches"] is None  # anúncio não tem serial cadastrado
    assert s.get(f"/disputas/{dispute['id']}").json()["status"] == "EM_ANALISE_TECNICA"


# ---------- decisão da mesa de arbitragem ----------

def test_decisao_exige_papel_de_moderador(s):
    order = delivered_order(s)
    dispute = s.post("/disputas", BUYER, {"orderId": order["id"], "descricao": "Reclamação."}).json()
    r = s.client.post(
        f"/api/v1/arbitragem/disputas/{dispute['id']}/decisoes",
        headers=s.headers(BUYER, key="11111111-1111-4111-8111-000000000001"),
        json={"outcome": "RELEASE_SELLER", "motivo": "Sem evidência de defeito."},
    )
    assert r.status_code == 403 and r.json()["code"] == "MODERATOR_ROLE_REQUIRED"


def test_liberacao_ao_vendedor_finaliza_com_um_moderador(s):
    s.offer.price_cents = 40_000  # abaixo de R$ 500,00: RELEASE_SELLER não exige dupla aprovação
    order = delivered_order(s, amount=40_000)
    dispute = s.post("/disputas", BUYER, {"orderId": order["id"], "descricao": "Reclamação sem fundamento."}).json()
    r = s.client.post(
        f"/api/v1/arbitragem/disputas/{dispute['id']}/decisoes",
        headers=mod_headers(s, MOD1) | {"Idempotency-Key": "11111111-1111-4111-8111-000000000002"},
        json={"outcome": "RELEASE_SELLER", "motivo": "Produto conforme o anunciado."},
    )
    assert r.status_code == 200, r.text
    decision = r.json()
    assert decision["finalized"] is True and decision["requiresDualApproval"] is False
    done = s.get(f"/orders/{order['id']}").json()
    assert done["status"] == "COMPLETED" and done["escrow"]["finalType"] == "LIBERACAO_ANTECIPADA"


def test_estorno_ao_comprador_exige_dois_moderadores_distintos(s):
    order = delivered_order(s)
    dispute = s.post("/disputas", BUYER, {"orderId": order["id"], "descricao": "Produto não é o anunciado."}).json()
    url = f"/api/v1/arbitragem/disputas/{dispute['id']}/decisoes"
    body = {"outcome": "REFUND_BUYER", "motivo": "Serial divergente do anúncio."}

    first = s.client.post(
        url, headers=mod_headers(s, MOD1) | {"Idempotency-Key": "11111111-1111-4111-8111-000000000003"},
        json=body,
    )
    assert first.status_code == 200 and first.json()["finalized"] is False
    assert s.get(f"/disputas/{dispute['id']}").json()["status"] == "AGUARDANDO_DUPLA_APROVACAO"
    assert s.get(f"/orders/{order['id']}").json()["escrow"]["status"] == "RETIDO"

    same = s.client.post(
        url, headers=mod_headers(s, MOD1) | {"Idempotency-Key": "11111111-1111-4111-8111-000000000004"},
        json=body,
    )
    assert same.status_code == 403 and same.json()["code"] == "DISTINCT_SECOND_MODERATOR_REQUIRED"

    second = s.client.post(
        url, headers=mod_headers(s, MOD2) | {"Idempotency-Key": "11111111-1111-4111-8111-000000000005"},
        json=body,
    )
    assert second.status_code == 200, second.text
    assert second.json()["finalized"] is True
    done = s.get(f"/orders/{order['id']}").json()
    assert done["status"] == "REFUNDED" and done["escrow"]["status"] == "ESTORNADO"
    assert done["escrow"]["finalType"] == "ESTORNO"


def test_valor_acima_do_limiar_tambem_exige_dupla_aprovacao(s):
    s.offer.price_cents = 60_000  # acima de R$ 500,00 (ADR-06)
    order = delivered_order(s, amount=60_000)
    dispute = s.post("/disputas", BUYER, {"orderId": order["id"], "descricao": "Valor alto em disputa."}).json()
    r = s.client.post(
        f"/api/v1/arbitragem/disputas/{dispute['id']}/decisoes",
        headers=mod_headers(s, MOD1) | {"Idempotency-Key": "11111111-1111-4111-8111-000000000006"},
        json={"outcome": "RELEASE_SELLER", "motivo": "Garantia expirada."},
    )
    assert r.status_code == 200 and r.json()["requiresDualApproval"] is True


def test_revelia_do_vendedor_estorna_automaticamente(s):
    order = delivered_order(s)
    s.post("/disputas", BUYER, {"orderId": order["id"], "descricao": "Produto com defeito."})
    s.clock.advance(days=3, seconds=1)  # PRM-30: vendedor tinha 3 dias para responder
    s.services.run_due_jobs()
    done = s.get(f"/orders/{order['id']}").json()
    assert done["status"] == "REFUNDED" and done["escrow"]["status"] == "ESTORNADO"


def test_escalamento_dentro_do_prazo_vai_ao_segundo_nivel(s):
    s.offer.price_cents = 40_000  # abaixo de R$ 500,00: decisão de um só moderador
    order = delivered_order(s, amount=40_000)
    dispute = s.post("/disputas", BUYER, {"orderId": order["id"], "descricao": "Reclamação sobre o produto."}).json()
    s.client.post(
        f"/api/v1/arbitragem/disputas/{dispute['id']}/decisoes",
        headers=mod_headers(s, MOD1) | {"Idempotency-Key": "11111111-1111-4111-8111-000000000007"},
        json={"outcome": "RELEASE_SELLER", "motivo": "Sem evidência de defeito."},
    )
    ok = s.post(f"/disputas/{dispute['id']}/escalonar", BUYER)
    assert ok.status_code == 200 and ok.json()["escalationLevel"] == 2
    # A decisão de nível 1 já liberou o valor; o nível 2 decide uma nova rodada, não reverte
    # automaticamente o que já foi pago (fora do escopo desta tarefa).

    second = s.client.post(
        f"/api/v1/arbitragem/disputas/{dispute['id']}/decisoes",
        headers=mod_headers(s, MOD2) | {"Idempotency-Key": "11111111-1111-4111-8111-000000000008"},
        json={"outcome": "RELEASE_SELLER", "motivo": "Mantida a decisão de nível 1."},
    )
    assert second.status_code == 200 and second.json()["escalationLevel"] == 2


def test_escalamento_fora_do_prazo_e_recusado(s):
    s.offer.price_cents = 40_000
    order = delivered_order(s, amount=40_000)
    dispute = s.post("/disputas", BUYER, {"orderId": order["id"], "descricao": "Reclamação sobre o produto."}).json()
    s.client.post(
        f"/api/v1/arbitragem/disputas/{dispute['id']}/decisoes",
        headers=mod_headers(s, MOD1) | {"Idempotency-Key": "11111111-1111-4111-8111-000000000009"},
        json={"outcome": "RELEASE_SELLER", "motivo": "Sem evidência de defeito."},
    )
    s.clock.advance(days=10, seconds=1)  # vence o prazo de 10 dias para pedir escalamento (PRM-33)
    late = s.post(f"/disputas/{dispute['id']}/escalonar", BUYER)
    assert late.status_code == 409 and late.json()["code"] == "ESCALATION_WINDOW_CLOSED"


# ---------- denúncias e sanções ----------

def test_denuncia_e_sancao_de_advertencia(s):
    r = s.post(
        "/denuncias", BUYER,
        {"reportedUserId": SELLER, "reason": "CONDUTA_INADEQUADA", "description": "Linguagem ofensiva no chat."},
    )
    assert r.status_code == 201, r.text
    complaint = r.json()

    julgada = s.client.post(
        f"/api/v1/denuncias/{complaint['id']}/decisao",
        headers=mod_headers(s, MOD1) | {"Idempotency-Key": "11111111-1111-4111-8111-000000000009"},
        json={"procedente": True, "motivo": "Confirmado pelo histórico do chat."},
    )
    assert julgada.status_code == 200 and julgada.json()["status"] == "PROCEDENTE"

    sancao = s.client.post(
        f"/api/v1/denuncias/{complaint['id']}/sancao",
        headers=mod_headers(s, MOD1) | {"Idempotency-Key": "11111111-1111-4111-8111-00000000000a"},
        json={"tipo": "WARNING", "motivo": "Primeira ocorrência."},
    )
    assert sancao.status_code == 200
    assert sancao.json()["finalized"] is True and sancao.json()["requiresDualApproval"] is False


def test_banimento_definitivo_exige_dois_moderadores(s):
    complaint = s.post(
        "/denuncias", BUYER, {"reportedUserId": SELLER, "reason": "GOLPE", "description": "Recebeu e não entregou."}
    ).json()
    s.client.post(
        f"/api/v1/denuncias/{complaint['id']}/decisao",
        headers=mod_headers(s, MOD1) | {"Idempotency-Key": "11111111-1111-4111-8111-00000000000b"},
        json={"procedente": True, "motivo": "Reincidência confirmada."},
    )
    url = f"/api/v1/denuncias/{complaint['id']}/sancao"
    body = {"tipo": "PERMANENT_BAN", "motivo": "Reincidência de golpe."}

    first = s.client.post(
        url, headers=mod_headers(s, MOD1) | {"Idempotency-Key": "11111111-1111-4111-8111-00000000000c"}, json=body
    )
    assert first.status_code == 200 and first.json()["finalized"] is False

    same = s.client.post(
        url, headers=mod_headers(s, MOD1) | {"Idempotency-Key": "11111111-1111-4111-8111-00000000000d"}, json=body
    )
    assert same.status_code == 403 and same.json()["code"] == "DISTINCT_SECOND_MODERATOR_REQUIRED"

    second = s.client.post(
        url, headers=mod_headers(s, MOD2) | {"Idempotency-Key": "11111111-1111-4111-8111-00000000000e"}, json=body
    )
    assert second.status_code == 200 and second.json()["finalized"] is True


def test_sancao_exige_denuncia_procedente(s):
    complaint = s.post(
        "/denuncias", BUYER, {"reportedUserId": OTHER, "reason": "SPAM", "description": "Mensagens repetidas."}
    ).json()
    r = s.client.post(
        f"/api/v1/denuncias/{complaint['id']}/sancao",
        headers=mod_headers(s, MOD1) | {"Idempotency-Key": "11111111-1111-4111-8111-00000000000f"},
        json={"tipo": "WARNING", "motivo": "Ainda não julgada."},
    )
    assert r.status_code == 422 and r.json()["code"] == "COMPLAINT_NOT_PROCEDENTE"
