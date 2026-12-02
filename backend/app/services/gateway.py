"""Gateway de pagamento em modo sandbox (ADR-03, adendo EDTS-455).

Suporta simulação local (padrão, sem chave) ou integração real com a API de teste da Stripe
quando `provider == "STRIPE_SANDBOX"` e `stripe_secret_key` (`sk_test_...`) estiver configurada.
"""

from __future__ import annotations

import logging
import uuid

import httpx

from app.core.errors import ProblemError
from app.domain.models import PaymentMethod

logger = logging.getLogger(__name__)
_STRIPE_API = "https://api.stripe.com/v1"


class SandboxGateway:
    def __init__(
        self,
        provider: str,
        *,
        stripe_secret_key: str = "",
        http_client: httpx.Client | None = None,
    ) -> None:
        key = stripe_secret_key.strip()
        if key and not key.startswith("sk_test_"):
            raise ValueError("STRIPE_SECRET_KEY deve ser uma chave de teste (`sk_test_...`).")
        self.provider = provider
        self._stripe_key = key
        self._http = http_client
        self._released: dict[str, bool] = {}
        self._refunded: dict[str, bool] = {}

    @property
    def _use_stripe(self) -> bool:
        return self.provider == "STRIPE_SANDBOX" and bool(self._stripe_key)

    def _request(self, method: str, path: str, data: dict[str, str] | None = None) -> dict:
        headers = {"Authorization": f"Bearer {self._stripe_key}"}
        try:
            if self._http is not None:
                res = self._http.request(method, f"{_STRIPE_API}{path}", data=data, headers=headers)
            else:
                with httpx.Client(timeout=10.0) as client:
                    res = client.request(method, f"{_STRIPE_API}{path}", data=data, headers=headers)
        except httpx.HTTPError as exc:
            logger.warning("Erro de rede na Stripe Sandbox: %s", exc)
            raise ProblemError(
                502, "PAYMENT_GATEWAY_ERROR", "Falha ao comunicar com a Stripe Sandbox."
            ) from exc

        if res.status_code >= 400:
            detail = ""
            try:
                detail = res.json().get("error", {}).get("message", "")
            except ValueError:
                detail = res.text[:200]
            logger.warning("Stripe Sandbox recusou (%s): %s", res.status_code, detail)
            raise ProblemError(
                502, "PAYMENT_GATEWAY_ERROR", f"Stripe Sandbox recusou a operação: {detail}"
            )
        return res.json()

    def charge(self, reference: str, amount_cents: int, method: PaymentMethod) -> str:
        """Cobra e mantém o valor em custódia. Devolve o identificador da transação."""
        if self._use_stripe and amount_cents >= 50:
            body = self._request(
                "POST",
                "/payment_intents",
                data={
                    "amount": str(amount_cents),
                    "currency": "brl",
                    "payment_method": "pm_card_visa",
                    "confirm": "true",
                    "capture_method": "manual",
                    "automatic_payment_methods[enabled]": "true",
                    "automatic_payment_methods[allow_redirects]": "never",
                    "description": f"Steely Escrow {reference} ({method.value})",
                },
            )
            transaction_id = str(body["id"])
            self._released[transaction_id] = False
            return transaction_id

        transaction_id = f"sbx_{uuid.uuid4().hex}"
        self._released[transaction_id] = False
        return transaction_id

    def release(self, transaction_id: str) -> None:
        """Repassa o valor retido ao vendedor; repetir não tem efeito."""
        if self._released.get(transaction_id):
            return
        if self._use_stripe and transaction_id.startswith("pi_"):
            self._request("POST", f"/payment_intents/{transaction_id}/capture")
            self._released[transaction_id] = True
            return
        if transaction_id not in self._released:
            raise KeyError("Transação desconhecida no gateway sandbox.")
        self._released[transaction_id] = True

    def refund(self, transaction_id: str) -> None:
        """Devolve o valor retido ao comprador (decisão de disputa, ADR-06); repetir não tem efeito."""
        if self._refunded.get(transaction_id):
            return
        if self._use_stripe and transaction_id.startswith("pi_"):
            if self._released.get(transaction_id):
                self._request("POST", "/refunds", data={"payment_intent": transaction_id})
            else:
                self._request("POST", f"/payment_intents/{transaction_id}/cancel")
            self._refunded[transaction_id] = True
            return
        if transaction_id not in self._released:
            raise KeyError("Transação desconhecida no gateway sandbox.")
        self._refunded[transaction_id] = True

    def is_released(self, transaction_id: str) -> bool:
        return self._released.get(transaction_id, False)

    def is_refunded(self, transaction_id: str) -> bool:
        return self._refunded.get(transaction_id, False)
