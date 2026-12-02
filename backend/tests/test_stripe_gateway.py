"""Testes do gateway Stripe Sandbox (`STRIPE_SANDBOX`, ADR-03)."""

import httpx
import pytest

from app.core.errors import ProblemError
from app.domain.models import PaymentMethod
from app.services.gateway import SandboxGateway


def test_stripe_rejeita_chave_live():
    with pytest.raises(ValueError, match="sk_test_"):
        SandboxGateway("STRIPE_SANDBOX", stripe_secret_key="sk_live_123")


def test_stripe_charge_capture_cancel_e_refund():
    calls: list[tuple[str, str]] = []
    counter = 0

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal counter
        calls.append((request.method, request.url.path))
        if request.url.path == "/v1/payment_intents":
            counter += 1
            return httpx.Response(
                200, json={"id": f"pi_test_{counter}", "status": "requires_capture"}
            )
        if request.url.path == "/v1/payment_intents/pi_test_1/capture":
            return httpx.Response(200, json={"id": "pi_test_1", "status": "succeeded"})
        if request.url.path == "/v1/payment_intents/pi_test_2/cancel":
            return httpx.Response(200, json={"id": "pi_test_2", "status": "canceled"})
        if request.url.path == "/v1/refunds":
            return httpx.Response(200, json={"id": "re_test_1", "status": "succeeded"})
        return httpx.Response(404)

    with httpx.Client(transport=httpx.MockTransport(handler)) as client:
        gw = SandboxGateway("STRIPE_SANDBOX", stripe_secret_key="sk_test_abc", http_client=client)
        tx1 = gw.charge("PED-1", 15000, PaymentMethod.CARTAO_SANDBOX)
        assert tx1 == "pi_test_1"
        gw.release(tx1)
        assert gw.is_released(tx1) is True
        gw.refund(tx1)
        assert gw.is_refunded(tx1) is True

        tx2 = gw.charge("PED-2", 20000, PaymentMethod.PIX_SANDBOX)
        gw.refund(tx2)
        assert gw.is_refunded(tx2) is True

    assert calls == [
        ("POST", "/v1/payment_intents"),
        ("POST", "/v1/payment_intents/pi_test_1/capture"),
        ("POST", "/v1/refunds"),
        ("POST", "/v1/payment_intents"),
        ("POST", "/v1/payment_intents/pi_test_2/cancel"),
    ]


def test_stripe_erro_devolve_502():
    def handler(_: httpx.Request) -> httpx.Response:
        return httpx.Response(402, json={"error": {"message": "Your card was declined."}})

    with httpx.Client(transport=httpx.MockTransport(handler)) as client:
        gw = SandboxGateway("STRIPE_SANDBOX", stripe_secret_key="sk_test_abc", http_client=client)
        with pytest.raises(ProblemError) as exc:
            gw.charge("PED-3", 5000, PaymentMethod.CARTAO_SANDBOX)
    assert exc.value.status == 502
