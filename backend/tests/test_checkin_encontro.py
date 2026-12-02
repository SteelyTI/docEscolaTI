"""POST /meetups/{id}/check-in: "Cheguei" do comprador e do vendedor (tela 027, EDTS-416)."""

from datetime import timedelta

from tests.scenario import BUYER, OTHER, SELLER, Scenario


def pronto(s: Scenario) -> str:
    order = s.checkout().json()
    return s.confirmed_meetup(order["id"])["id"]


def test_checkin_registra_a_hora_do_servidor_e_e_idempotente():
    s = Scenario()
    meetup_id = pronto(s)
    s.clock.advance(hours=6)
    r = s.post(f"/meetups/{meetup_id}/check-in", BUYER, {})
    assert r.status_code == 200, r.text
    first = r.json()["checkIns"]
    assert first["buyer"] and first["seller"] is None
    s.clock.advance(minutes=5)
    again = s.post(f"/meetups/{meetup_id}/check-in", BUYER, {}).json()["checkIns"]
    assert again["buyer"] == first["buyer"]
    both = s.post(f"/meetups/{meetup_id}/check-in", SELLER, {}).json()["checkIns"]
    assert both["buyer"] and both["seller"]
    assert s.get(f"/meetups/{meetup_id}", BUYER).json()["checkIns"] == both


def test_checkin_exige_encontro_confirmado():
    s = Scenario()
    order = s.checkout().json()
    meetup = s.post(
        f"/orders/{order['id']}/meetups", BUYER,
        {"safePointId": "catuai-maringa",
         "scheduledAt": (s.clock.now + timedelta(hours=1)).isoformat()},
    )
    r = s.post(f"/meetups/{meetup.json()['id']}/check-in", BUYER, {})
    assert r.status_code == 409 and r.json()["code"] == "MEETUP_NOT_CONFIRMED"


def test_checkin_fora_da_janela():
    s = Scenario()
    meetup_id = pronto(s)  # marcado para daqui a 6 h
    r = s.post(f"/meetups/{meetup_id}/check-in", BUYER, {})
    assert r.status_code == 409 and r.json()["code"] == "MEETUP_WINDOW_CLOSED"
    s.clock.advance(hours=8)
    r = s.post(f"/meetups/{meetup_id}/check-in", BUYER, {})
    assert r.status_code == 409 and r.json()["code"] == "MEETUP_WINDOW_CLOSED"


def test_checkin_de_quem_nao_e_do_pedido_e_404():
    s = Scenario()
    meetup_id = pronto(s)
    s.clock.advance(hours=6)
    assert s.post(f"/meetups/{meetup_id}/check-in", OTHER, {}).status_code == 404
