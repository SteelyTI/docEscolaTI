"""`POST /meetups/{id}/route`: rota até o encontro pela Google Routes API (ADR-26, tela 027)."""

import json

import httpx

from app.services.routes import RoutesClient, decode_polyline
from tests.scenario import BUYER, OTHER, SELLER, Scenario

# Exemplo da documentação do Google: (38.5, -120.2), (40.7, -120.95), (43.252, -126.453)
CODIFICADA = "_p~iF~ps|U_ulLnnqC_mqNvxq`@"
ORIGEM = {"originLat": -23.42, "originLng": -51.93, "mode": "WALK"}


def google(status=200, payload=None, calls=None):
    def handler(request: httpx.Request) -> httpx.Response:
        if calls is not None:
            calls.append(request)
        body = payload if payload is not None else {"routes": [{
            "distanceMeters": 1200, "duration": "900s",
            "polyline": {"encodedPolyline": CODIFICADA},
            "legs": [{"steps": [
                {"distanceMeters": 700, "navigationInstruction": {"instructions": "Siga em frente"}},
                {"distanceMeters": 500, "navigationInstruction": {"instructions": "Chegue ao destino"}},
                {"distanceMeters": 0},
            ]}],
        }]}
        return httpx.Response(status, json=body)

    return handler


def cenario(handler=None, chave="chave-de-teste") -> tuple[Scenario, str]:
    s = Scenario(google_routes_api_key=chave)
    client = httpx.AsyncClient(transport=httpx.MockTransport(handler or google()))
    s.app.state.routes = RoutesClient(s.app.state.settings, client)
    order = s.checkout().json()
    return s, s.confirmed_meetup(order["id"])["id"]


def test_decodifica_a_polyline_do_google():
    assert decode_polyline(CODIFICADA) == [
        {"lat": 38.5, "lng": -120.2}, {"lat": 40.7, "lng": -120.95},
        {"lat": 43.252, "lng": -126.453},
    ]


def test_rota_devolve_distancia_tempo_pontos_e_passos():
    calls: list[httpx.Request] = []
    s, meetup = cenario(google(calls=calls))
    r = s.post(f"/meetups/{meetup}/route", BUYER, ORIGEM)
    assert r.status_code == 200, r.text
    body = r.json()
    assert (body["distanceMeters"], body["durationSeconds"], body["mode"]) == (1200, 900, "WALK")
    assert len(body["polyline"]) == 3 and body["polyline"][0] == {"lat": 38.5, "lng": -120.2}
    assert body["steps"] == [
        {"instruction": "Siga em frente", "distanceMeters": 700},
        {"instruction": "Chegue ao destino", "distanceMeters": 500},
    ]
    sent = calls[0]
    payload = json.loads(sent.content)
    assert sent.headers["x-goog-api-key"] == "chave-de-teste"
    assert payload["travelMode"] == "WALK" and "routingPreference" not in payload
    assert payload["destination"] == {"address": "Shopping Catuaí Maringá, Maringá - PR"}
    assert payload["origin"]["location"]["latLng"] == {"latitude": -23.42, "longitude": -51.93}
    assert "chave-de-teste" not in r.text


def test_dirigindo_usa_o_transito_em_tempo_real():
    calls: list[httpx.Request] = []
    s, meetup = cenario(google(calls=calls))
    s.post(f"/meetups/{meetup}/route", SELLER, {**ORIGEM, "mode": "DRIVE"})
    assert json.loads(calls[0].content)["routingPreference"] == "TRAFFIC_AWARE"


def test_local_fora_da_lista_usa_o_endereco_informado():
    calls: list[httpx.Request] = []
    s = Scenario(google_routes_api_key="k")
    s.app.state.routes = RoutesClient(
        s.app.state.settings, httpx.AsyncClient(transport=httpx.MockTransport(google(calls=calls)))
    )
    order = s.checkout().json()
    from datetime import timedelta

    meetup = s.post(
        f"/orders/{order['id']}/meetups", BUYER,
        {"customPlace": {"name": "Praça da Catedral", "address": "Av. Getúlio Vargas, 100"},
         "acceptUnsafePlace": True,
         "scheduledAt": (s.clock.now + timedelta(hours=6)).isoformat()},
    ).json()
    assert s.post(f"/meetups/{meetup['id']}/route", BUYER, ORIGEM).status_code == 200
    assert json.loads(calls[0].content)["destination"] == {"address": "Av. Getúlio Vargas, 100"}


def test_so_comprador_e_vendedor_pedem_a_rota():
    s, meetup = cenario()
    assert s.post(f"/meetups/{meetup}/route", OTHER, ORIGEM).status_code == 404
    assert s.post("/meetups/nao-existe/route", BUYER, ORIGEM).status_code == 404


def test_encontro_cancelado_nao_tem_rota():
    s, meetup = cenario()
    assert s.post(f"/meetups/{meetup}/cancel", BUYER).status_code == 200
    r = s.post(f"/meetups/{meetup}/route", BUYER, ORIGEM)
    assert r.status_code == 409 and r.json()["code"] == "MEETUP_NOT_ACTIVE"


def test_validacao_da_origem_e_do_modo():
    s, meetup = cenario()
    for body in ({**ORIGEM, "mode": "BIKE"}, {**ORIGEM, "originLat": 91}, {"originLat": 1}):
        assert s.post(f"/meetups/{meetup}/route", BUYER, body).status_code == 422


def test_sem_chave_ou_google_fora_do_ar_e_503():
    s, meetup = cenario(chave="")
    r = s.post(f"/meetups/{meetup}/route", BUYER, ORIGEM)
    assert r.status_code == 503 and r.json()["code"] == "ROUTES_UNAVAILABLE"
    s, meetup = cenario(google(status=500, payload={"error": "x"}))
    assert s.post(f"/meetups/{meetup}/route", BUYER, ORIGEM).status_code == 503


def test_google_sem_rota_vira_422():
    s, meetup = cenario(google(status=200, payload={}))
    r = s.post(f"/meetups/{meetup}/route", BUYER, ORIGEM)
    assert r.status_code == 422 and r.json()["code"] == "ROUTE_NOT_FOUND"
    s, meetup = cenario(google(status=400, payload={"error": "x"}))
    assert s.post(f"/meetups/{meetup}/route", BUYER, ORIGEM).status_code == 422
