"""`POST /returns/{id}/respond`: o vendedor recusa a devolução e justifica (PRM-30, EDTS-470)."""

from tests.scenario import BUYER, OTHER, SELLER, Scenario
from tests.test_devolucoes_disputas_contrato import devolucao
from tests.test_disputas_arbitragem_denuncias import delivered_order

JUSTIFICATIVA = {"decision": "REJECT", "message": "O item foi testado na entrega e ligava normalmente."}


def aberta() -> tuple[Scenario, dict, dict]:
    s = Scenario()
    order = delivered_order(s)
    created = devolucao(s, order).json()
    assert created["status"] == "AGUARDANDO_VENDEDOR"
    return s, order, created


def test_vendedor_recusa_e_a_devolucao_vai_para_analise():
    s, _, ret = aberta()
    r = s.post(f"/returns/{ret['id']}/respond", SELLER, JUSTIFICATIVA)
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["status"] == "EM_DISPUTA"
    assert any(e["submittedBy"] == SELLER and e["text"] == JUSTIFICATIVA["message"]
               for e in body["evidences"])
    assert s.get(f"/returns/{ret['id']}", BUYER).json()["status"] == "EM_DISPUTA"


def test_resposta_do_vendedor_impede_a_revelia():
    s, order, ret = aberta()
    s.post(f"/returns/{ret['id']}/respond", SELLER, JUSTIFICATIVA)
    s.clock.advance(days=4)  # passou o prazo de 3 dias
    assert s.get(f"/returns/{ret['id']}", BUYER).json()["status"] == "EM_DISPUTA"
    assert s.get(f"/orders/{order['id']}", BUYER).json()["escrow"]["status"] == "RETIDO"


def test_so_o_vendedor_responde_e_so_uma_vez():
    s, _, ret = aberta()
    r = s.post(f"/returns/{ret['id']}/respond", BUYER, JUSTIFICATIVA)
    assert r.status_code == 403 and r.json()["code"] == "NOT_ORDER_SELLER"
    assert s.post(f"/returns/{ret['id']}/respond", OTHER, JUSTIFICATIVA).status_code == 404
    assert s.post(f"/returns/{ret['id']}/respond", SELLER, JUSTIFICATIVA).status_code == 200
    again = s.post(f"/returns/{ret['id']}/respond", SELLER, JUSTIFICATIVA)
    assert again.status_code == 409 and again.json()["code"] == "RETURN_ALREADY_ANSWERED"


def test_depois_do_prazo_a_devolucao_ja_foi_decidida():
    s, _, ret = aberta()
    s.clock.advance(days=3, seconds=1)  # revelia estorna
    r = s.post(f"/returns/{ret['id']}/respond", SELLER, JUSTIFICATIVA)
    assert r.status_code == 409 and r.json()["code"] == "RETURN_CLOSED"


def test_validacao_e_dado_pessoal():
    s, _, ret = aberta()
    url = f"/returns/{ret['id']}/respond"
    for body in ({"decision": "ACCEPT", "message": "Aceito a devolução."},
                 {"decision": "REJECT", "message": "curto"}, {"decision": "REJECT"}):
        assert s.post(url, SELLER, body).status_code == 422, body
    pii = s.post(url, SELLER, {"decision": "REJECT", "message": "Fale comigo em fulano@exemplo.com ok"})
    assert pii.status_code == 422 and pii.json()["code"] == "PII_OR_CONTACT_DETECTED"
    assert s.post("/returns/nao-existe/respond", SELLER, JUSTIFICATIVA).status_code == 404
