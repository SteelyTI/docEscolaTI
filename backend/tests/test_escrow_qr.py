"""Checkout, custódia de 7 dias (ADR-03), QR Code Ed25519 e leitura offline (ADR-23)."""

import base64
import uuid
from datetime import datetime, timedelta

import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey

from app.core.errors import ProblemError
from app.domain.models import EntryType, OfferStatus
from app.security.qr_signature import QrSigner
from tests.scenario import BUYER, OFFER, OTHER, SELLER, Scenario


@pytest.fixture
def s() -> Scenario:
    return Scenario()


def money(s: Scenario, user: str) -> dict:
    return s.get("/wallet", user).json()["money"]


def parse(value: str) -> datetime:
    return datetime.fromisoformat(value)


# ---------- checkout ----------

def test_checkout_retem_sem_iniciar_o_prazo(s):
    r = s.checkout()
    order = r.json()
    assert r.status_code == 201 and order["status"] == "AWAITING_MEETUP"
    assert order["number"] == "STY-1001"
    assert order["escrow"]["status"] == "RETIDO" and order["escrow"]["custodyReleasesAt"] is None
    assert money(s, BUYER)["purchasesHeldCents"] == 165_000
    assert money(s, SELLER) | {"salesHeldCents": 165_000} == money(s, SELLER)
    assert money(s, SELLER)["availableCents"] == 0
    s.clock.advance(days=30)  # sem entrega, nunca libera
    assert s.get(f"/orders/{order['id']}").json()["escrow"]["status"] == "RETIDO"


def give_coins(s: Scenario, amount: int = 200) -> None:
    s.services.wallet.earn_coins(BUYER, amount, EntryType.SCANNER_REWARD, "Scanner IA")


def coins(s: Scenario) -> int:
    return s.get("/wallet").json()["coins"]["available"]


def test_checkout_registra_o_gateway(s):
    order = s.checkout("CARTAO_SANDBOX").json()
    escrow = order["escrow"]
    assert order["paymentMethod"] == "CARTAO_SANDBOX"
    assert escrow["gatewayProvider"] == "ASAAS_SANDBOX"
    assert escrow["gatewayTransactionId"].startswith("sbx_")
    assert escrow["custodyReleaseStatus"] == "AGUARDANDO_QR"
    assert (order["paidCents"], order["discountCents"]) == (165_000, 0)


def test_desconto_em_moedas_nao_reduz_o_que_o_vendedor_recebe(s):
    give_coins(s)
    preview = s.get("/checkout/preview", params={"offer_id": OFFER}).json()
    assert (preview["coinsAvailable"], preview["maxCoinsDiscount"]) == (200, 200)
    r = s.checkout(amount=164_820, coins=180)
    order = r.json()
    assert r.status_code == 201, r.text
    assert (order["amountCents"], order["paidCents"]) == (165_000, 164_820)
    assert (order["coinsDiscountUsed"], order["discountCents"]) == (180, 180)
    assert order["escrow"]["amountCents"] == 165_000
    assert money(s, BUYER)["purchasesHeldCents"] == 164_820
    assert money(s, SELLER)["salesHeldCents"] == 165_000
    assert coins(s) == 20
    spent = s.get("/wallet/statement", params={"category": "GASTO"}).json()["data"][0]
    assert spent["type"] == "SERVICE_DISCOUNT" and spent["referenceId"] == order["id"]
    assert spent["consumedLots"][0]["amount"] == 180


@pytest.mark.parametrize(
    ("price", "limit"),
    [(165_000, 500), (2_000, 300)],  # máximo fixo e 15% do valor
)
def test_teto_do_desconto(s, price, limit):
    s.offer.price_cents = price
    for _ in range(3):
        give_coins(s)
        s.clock.advance(days=1)
    r = s.checkout(amount=price - limit - 1, coins=limit + 1)
    assert r.status_code == 422 and r.json()["code"] == "COIN_DISCOUNT_LIMIT_EXCEEDED"
    assert coins(s) == 600
    assert s.checkout(amount=price - limit, coins=limit).status_code == 201


@pytest.mark.parametrize(
    ("method", "amount", "spend", "code"),
    [
        ("SALDO_CARTEIRA", 165_000, 0, "VALIDATION_ERROR"),
        ("PIX_SANDBOX", 100, 0, "PRICE_CHANGED"),
        ("PIX_SANDBOX", 165_000, 100, "PRICE_CHANGED"),  # total sem o desconto
        ("PIX_SANDBOX", 164_700, 300, "INSUFFICIENT_BALANCE"),
    ],
)
def test_checkout_recusado_nao_altera_nada(s, method, amount, spend, code):
    give_coins(s)
    assert s.checkout(method, amount, coins=spend).json()["code"] == code
    assert s.offer.status is OfferStatus.ATIVA
    assert s.get("/orders").json()["data"] == [] and coins(s) == 200


def test_carteira_congelada_nao_usa_moedas(s):
    give_coins(s)
    s.services.wallet.get(BUYER).is_frozen = True
    assert s.checkout(amount=164_900, coins=100).json()["code"] == "WALLET_FROZEN"
    assert s.checkout().status_code == 201  # sem moedas, o PIX segue


def test_falha_no_gateway_nao_gasta_moedas(s, monkeypatch):
    def fail(*_args):
        raise ProblemError(502, "PAYMENT_GATEWAY_ERROR", "Gateway indisponível.")

    give_coins(s)
    monkeypatch.setattr(s.services.gateway, "charge", fail)
    assert s.checkout(amount=164_900, coins=100).status_code == 502
    assert coins(s) == 200 and s.offer.status is OfferStatus.ATIVA
    assert money(s, SELLER)["salesHeldCents"] == 0


def test_checkout_idempotente_e_oferta_vendida_uma_vez(s):
    key = str(uuid.uuid4())
    body = {"offerId": OFFER, "paymentMethod": "PIX_SANDBOX", "expectedAmountCents": 165_000}
    first = s.post("/checkout", BUYER, body, key=key)
    again = s.post("/checkout", BUYER, body, key=key)
    assert first.json() == again.json() and again.headers["idempotent-replayed"] == "true"
    assert s.checkout().json()["code"] == "OFFER_NOT_AVAILABLE"
    assert s.checkout(user=OTHER).json()["code"] == "OFFER_NOT_AVAILABLE"
    assert money(s, SELLER)["salesHeldCents"] == 165_000


def test_checkout_nao_aceita_campo_extra(s):
    body = {
        "offerId": OFFER, "paymentMethod": "PIX_SANDBOX", "expectedAmountCents": 165_000,
        "coins": 180,
    }
    assert s.post("/checkout", BUYER, body).status_code == 422


def test_pedido_so_para_os_participantes(s):
    order = s.checkout().json()
    assert s.get(f"/orders/{order['id']}", OTHER).status_code == 404
    seller = s.get("/orders", SELLER, params={"role": "VENDEDOR"}).json()["data"]
    assert [o["id"] for o in seller] == [order["id"]]


# ---------- agendamento ----------

def test_regras_do_agendamento(s):
    order = s.checkout().json()
    url = f"/orders/{order['id']}/meetups"
    when = (s.clock.now + timedelta(hours=30)).isoformat()
    ok = {"safePointId": "catuai-maringa", "scheduledAt": when}
    assert s.post(url, SELLER, ok).status_code == 403
    custom = {"customPlace": {"name": "Praça", "address": "Centro de Maringá"}, "scheduledAt": when}
    assert s.post(url, BUYER, custom).json()["code"] == "UNSAFE_PLACE_NOT_ACCEPTED"
    meetup = s.post(url, BUYER, custom | {"acceptUnsafePlace": True}).json()
    assert s.post(url, BUYER, ok).json()["code"] == "MEETUP_ALREADY_ACTIVE"
    confirm = f"/meetups/{meetup['id']}/confirm"
    assert s.post(confirm, SELLER).json()["code"] == "UNSAFE_PLACE_NOT_ACCEPTED"
    assert s.post(confirm, SELLER, {"acceptUnsafePlace": True}).json()["status"] == "CONFIRMADO"


def test_agendamento_sem_resposta_expira(s):
    order = s.checkout().json()
    s.post(
        f"/orders/{order['id']}/meetups", BUYER,
        {"safePointId": "catuai-maringa",
         "scheduledAt": (s.clock.now + timedelta(days=3)).isoformat()},
    )
    s.clock.advance(hours=24)
    assert s.get(f"/orders/{order['id']}").json()["meetup"]["status"] == "EXPIRADO"


# ---------- QR Code ----------

def test_qr_exige_comprador_e_encontro_confirmado(s):
    order = s.checkout().json()
    url = f"/orders/{order['id']}/qr-code"
    assert s.post(url, BUYER).json()["code"] == "MEETUP_NOT_CONFIRMED"
    s.confirmed_meetup(order["id"])
    assert s.post(url, SELLER).status_code == 403
    assert s.post(url, OTHER).status_code == 404


def test_qr_verificavel_offline_com_a_chave_publica(s):
    order, qr = s.order_ready_to_scan()
    key = s.client.get("/api/v1/qr/public-key").json()
    assert key["algorithm"] == "Ed25519" and key["keyId"] == qr["keyId"]
    public = Ed25519PublicKey.from_public_bytes(base64.b64decode(key["publicKey"]))
    claims = jwt.decode(
        qr["payload"], public, algorithms=["EdDSA"],
        options={"verify_exp": False, "verify_nbf": False, "verify_iat": False},
    )
    assert claims["orderId"] == order["id"] and claims["jti"] == qr["jti"]
    assert claims["exp"] - claims["nbf"] == 7200  # 1 h antes e depois (PRM-24)
    assert not {"email", "address", "name"} & claims.keys()


def test_entrega_inicia_7_dias_e_libera_uma_vez(s):
    order, qr = s.order_ready_to_scan()
    delivered_at = s.clock.now
    r = s.confirm_delivery(order["id"], qrPayload=qr["payload"])
    assert r.status_code == 200, r.text
    assert parse(r.json()["deliveredAt"]) == delivered_at
    assert parse(r.json()["custodyReleasesAt"]) == delivered_at + timedelta(hours=168)
    escrow = s.get(f"/orders/{order['id']}").json()["escrow"]
    assert escrow["custodyReleaseStatus"] == "EM_GARANTIA_7D"
    coins = s.get("/wallet").json()["coins"]
    assert coins["pending"] == 50 and coins["available"] == 0
    assert parse(coins["pendingReleaseAt"]) == delivered_at + timedelta(days=7)

    s.clock.advance(days=7, seconds=-1)
    assert money(s, SELLER)["availableCents"] == 0
    s.clock.advance(seconds=1)
    assert money(s, SELLER)["availableCents"] == 165_000
    assert money(s, SELLER)["availableCents"] == 165_000  # varredura repetida
    assert money(s, BUYER)["purchasesHeldCents"] == 0
    done = s.get(f"/orders/{order['id']}").json()
    assert done["status"] == "COMPLETED" and done["escrow"]["status"] == "LIBERADO"
    assert done["escrow"]["finalType"] == "LIBERACAO_AUTOMATICA"
    assert done["escrow"]["custodyReleaseStatus"] == "LIBERADO_GATEWAY"
    assert s.services.gateway.is_released(done["escrow"]["gatewayTransactionId"])
    assert [e["code"] for e in done["timeline"]] == [
        "PAYMENT_HELD", "MEETUP_REQUESTED", "MEETUP_CONFIRMED", "DELIVERED", "ESCROW_RELEASED",
    ]
    coins = s.get("/wallet").json()["coins"]
    assert coins["pending"] == 0 and coins["available"] == 50
    assert len(s.get("/wallet/coins/lots").json()["data"]) == 1
    assert s.offer.status is OfferStatus.FINALIZADA


def test_disputa_aberta_bloqueia_a_liberacao(s):
    order, qr = s.order_ready_to_scan()
    s.confirm_delivery(order["id"], qrPayload=qr["payload"])
    s.services.ctx.store.orders[order["id"]].has_open_dispute = True
    s.clock.advance(days=8)
    assert money(s, SELLER)["availableCents"] == 0
    assert s.get(f"/orders/{order['id']}").json()["escrow"]["status"] == "RETIDO"


def test_qr_de_uso_unico_e_reenvio_com_a_mesma_chave(s):
    order, qr = s.order_ready_to_scan()
    key = str(uuid.uuid4())
    first = s.confirm_delivery(order["id"], key=key, qrPayload=qr["payload"])
    again = s.confirm_delivery(order["id"], key=key, qrPayload=qr["payload"])
    assert again.headers["idempotent-replayed"] == "true" and again.json() == first.json()
    r = s.confirm_delivery(order["id"], qrPayload=qr["payload"])
    assert r.status_code == 409 and r.json()["code"] == "QR_ALREADY_USED"
    assert s.get("/wallet").json()["coins"]["pending"] == 50


def test_so_o_vendedor_confirma(s):
    order, qr = s.order_ready_to_scan()
    assert s.confirm_delivery(order["id"], BUYER, qrPayload=qr["payload"]).status_code == 403
    assert s.confirm_delivery(order["id"], OTHER, qrPayload=qr["payload"]).status_code == 404


def test_assinatura_adulterada_ou_de_outra_chave(s):
    order, qr = s.order_ready_to_scan()
    claims = jwt.decode(qr["payload"], options={"verify_signature": False})
    forged = QrSigner.ephemeral().sign(claims)
    header, body, signature = qr["payload"].split(".")
    tampered = f"{header}.{body}.{'A' if signature[0] != 'A' else 'B'}{signature[1:]}"
    for payload in (forged, tampered, "lixo"):
        r = s.confirm_delivery(order["id"], qrPayload=payload)
        assert r.status_code == 422 and r.json()["code"] == "QR_SIGNATURE_INVALID"
    assert s.get(f"/orders/{order['id']}").json()["status"] == "AWAITING_MEETUP"


def test_qr_de_outro_pedido(s):
    order, _ = s.order_ready_to_scan()
    claims = {"jti": "x", "orderId": "outro", "nbf": 0, "exp": 1}
    payload = s.services.meetups.signer.sign(claims)
    r = s.confirm_delivery(order["id"], qrPayload=payload)
    assert r.json()["code"] == "QR_ORDER_MISMATCH"


def test_novo_codigo_antes_da_janela_e_cancelamento_revogam(s):
    order = s.checkout().json()
    s.confirmed_meetup(order["id"])
    url = f"/orders/{order['id']}/qr-code"
    old, new = s.post(url, BUYER).json(), s.post(url, BUYER).json()
    assert old["jti"] != new["jti"]
    s.clock.advance(hours=6)
    r = s.confirm_delivery(order["id"], qrPayload=old["payload"])
    assert r.json()["code"] == "QR_REVOKED"
    meetup = s.get(f"/orders/{order['id']}").json()["meetup"]
    s.post(f"/meetups/{meetup['id']}/cancel", SELLER)
    r = s.confirm_delivery(order["id"], qrPayload=new["payload"])
    assert r.json()["code"] == "QR_REVOKED"


def test_comprador_nao_invalida_leitura_feita_sem_rede(s):
    order, qr = s.order_ready_to_scan()
    scanned = s.clock.now  # o vendedor leu sem rede
    same = s.post(f"/orders/{order['id']}/qr-code", BUYER).json()
    assert same == qr
    meetup = s.get(f"/orders/{order['id']}").json()["meetup"]
    r = s.post(f"/meetups/{meetup['id']}/cancel", BUYER)
    assert r.status_code == 409 and r.json()["code"] == "MEETUP_IN_PROGRESS"
    s.clock.advance(hours=24)
    r = s.confirm_delivery(order["id"], qrPayload=qr["payload"], scannedAt=scanned.isoformat())
    assert r.status_code == 200, r.text


def test_comprador_reagenda_depois_do_prazo_de_sincronizacao(s):
    order, _ = s.order_ready_to_scan()
    meetup = s.get(f"/orders/{order['id']}").json()["meetup"]
    s.clock.advance(hours=74)
    assert s.post(f"/meetups/{meetup['id']}/cancel", BUYER).status_code == 200


def test_codigo_manual_com_digito_nao_ascii(s):
    order, _ = s.order_ready_to_scan()
    arabic_digits = "".join(chr(0x0660 + n) for n in range(1, 7))
    r = s.confirm_delivery(order["id"], manualCode=arabic_digits)
    assert r.status_code == 422 and r.json()["code"] == "VALIDATION_ERROR"


def test_fora_da_janela(s):
    order, qr = s.order_ready_to_scan()
    s.clock.advance(hours=-2)
    r = s.confirm_delivery(order["id"], qrPayload=qr["payload"])
    assert r.json()["code"] == "QR_NOT_YET_VALID"
    s.clock.advance(hours=4)
    r = s.confirm_delivery(order["id"], qrPayload=qr["payload"])
    assert r.status_code == 422 and r.json()["code"] == "QR_EXPIRED"
    r = s.post(f"/orders/{order['id']}/qr-code", BUYER)
    assert r.json()["code"] == "MEETUP_WINDOW_CLOSED"


def test_leitura_offline_sincronizada_conta_do_relogio_do_servidor(s):
    order, qr = s.order_ready_to_scan()
    scanned = s.clock.now
    s.clock.advance(hours=48)
    r = s.confirm_delivery(order["id"], qrPayload=qr["payload"], scannedAt=scanned.isoformat())
    assert r.status_code == 200, r.text
    assert parse(r.json()["deliveredAt"]) == s.clock.now
    assert parse(r.json()["custodyReleasesAt"]) == s.clock.now + timedelta(days=7)


@pytest.mark.parametrize(("hours_late", "scan_offset"), [(80, 0), (48, 5)])
def test_sincronizacao_tardia_demais_ou_leitura_fora_da_janela(s, hours_late, scan_offset):
    order, qr = s.order_ready_to_scan()
    scanned = s.clock.now + timedelta(hours=scan_offset)
    s.clock.advance(hours=hours_late)
    r = s.confirm_delivery(order["id"], qrPayload=qr["payload"], scannedAt=scanned.isoformat())
    assert r.json()["code"] == "QR_EXPIRED"


def test_codigo_manual_e_limite_de_tentativas(s):
    order, qr = s.order_ready_to_scan()
    wrong = "000000" if qr["manualCode"] != "000000" else "111111"
    for _ in range(5):
        assert s.confirm_delivery(order["id"], manualCode=wrong).json()["code"] == "QR_CODE_INVALID"
    r = s.confirm_delivery(order["id"], manualCode=qr["manualCode"])
    assert r.json()["code"] == "QR_CODE_INVALID"  # revogado
    new = s.post(f"/orders/{order['id']}/qr-code", BUYER).json()
    assert s.confirm_delivery(order["id"], manualCode=new["manualCode"]).status_code == 200


def test_exige_exatamente_uma_origem(s):
    order, qr = s.order_ready_to_scan()
    assert s.confirm_delivery(order["id"]).status_code == 422
    r = s.confirm_delivery(order["id"], qrPayload=qr["payload"], manualCode=qr["manualCode"])
    assert r.status_code == 422


# ---------- configuração ----------

def test_sem_chave_fora_do_local_o_qr_falha_fechado():
    s = Scenario(environment="production")
    r = s.client.get("/api/v1/qr/public-key")
    assert r.status_code == 503 and r.json()["code"] == "QR_SIGNING_UNAVAILABLE"


def test_chave_configurada_e_estavel_entre_instancias():
    seed = base64.b64encode(bytes(range(32))).decode()  # chave só de teste
    a = Scenario(environment="production", qr_signing_private_key=seed)
    b = Scenario(environment="production", qr_signing_private_key=seed)
    key = "/api/v1/qr/public-key"
    assert a.client.get(key).json() == b.client.get(key).json()
    with pytest.raises(ValueError, match="32 bytes"):
        QrSigner.from_base64("curta")


def test_seed_de_demonstracao_so_no_local():
    from app.core.config import Settings
    from app.main import create_app

    local = create_app(Settings(_env_file=None, demo_seed=True))
    prod = create_app(Settings(_env_file=None, demo_seed=True, environment="production"))
    assert local.state.services.ctx.store.offers
    assert not prod.state.services.ctx.store.offers
