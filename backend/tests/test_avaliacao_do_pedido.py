"""`GET` e `POST /orders/{id}/review`: avaliação depois da entrega (tela 037, STY012)."""

from app.repositories.profiles import PublicProfile
from tests.scenario import BUYER, OTHER, SELLER, Scenario
from tests.test_disputas_arbitragem_denuncias import delivered_order

NOTA = {"rating": 5, "tags": ["Resposta rápida", "Pontual no encontro"], "comment": "Tudo certo."}


def test_avaliar_depois_da_entrega_grava_e_atualiza_a_nota_do_avaliado():
    s = Scenario()
    s.services.profiles.profiles[SELLER] = PublicProfile("Lucas M.")
    order = delivered_order(s)
    assert s.get(f"/orders/{order['id']}/review", BUYER).json() is None
    r = s.post(f"/orders/{order['id']}/review", BUYER, NOTA)
    assert r.status_code == 201, r.text
    body = r.json()
    assert (body["rating"], body["reviewerId"], body["reviewedId"]) == (5, BUYER, SELLER)
    assert body["tags"] == NOTA["tags"] and body["orderId"] == order["id"]
    assert s.get(f"/orders/{order['id']}/review", BUYER).json()["id"] == body["id"]
    perfil = s.get(f"/users/{SELLER}/profile", OTHER).json()["reputation"]
    assert perfil["average"] == 5.0 and perfil["reviews"] == 1
    # o vendedor também avalia o comprador, e a nota dele é separada
    r2 = s.post(f"/orders/{order['id']}/review", SELLER, {"rating": 4})
    assert r2.status_code == 201 and r2.json()["reviewedId"] == BUYER
    assert s.get(f"/orders/{order['id']}/review", SELLER).json()["rating"] == 4


def test_nao_avalia_duas_vezes():
    s = Scenario()
    order = delivered_order(s)
    assert s.post(f"/orders/{order['id']}/review", BUYER, NOTA).status_code == 201
    r = s.post(f"/orders/{order['id']}/review", BUYER, NOTA)
    assert r.status_code == 409 and r.json()["code"] == "REVIEW_ALREADY_EXISTS"


def test_antes_da_entrega_nao_pode():
    s = Scenario()
    order = s.checkout().json()
    r = s.post(f"/orders/{order['id']}/review", BUYER, NOTA)
    assert r.status_code == 409 and r.json()["code"] == "REVIEW_NOT_ALLOWED"


def test_quem_nao_e_do_pedido_recebe_404():
    s = Scenario()
    order = delivered_order(s)
    assert s.post(f"/orders/{order['id']}/review", OTHER, NOTA).status_code == 404
    assert s.get(f"/orders/{order['id']}/review", OTHER).status_code == 404
    assert s.get("/orders/nao-existe/review", BUYER).status_code == 404


def test_validacao_da_nota_dos_pontos_e_do_comentario():
    s = Scenario()
    order = delivered_order(s)
    url = f"/orders/{order['id']}/review"
    for corpo in ({"rating": 0}, {"rating": 6}, {"rating": 5, "tags": ["x"] * 7},
                  {"rating": 5, "tags": ["a" * 41]}, {"rating": 5, "extra": 1}, {}):
        assert s.post(url, BUYER, corpo).status_code == 422, corpo
    pii = s.post(url, BUYER, {"rating": 5, "comment": "Me chame em fulano@exemplo.com"})
    assert pii.status_code == 422 and pii.json()["code"] == "PII_OR_CONTACT_DETECTED"
    assert s.get(url, BUYER).json() is None  # nada foi gravado
