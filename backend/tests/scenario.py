"""Atalhos para os testes de negócio. Todos os dados são fictícios."""

import uuid
from datetime import UTC, datetime, timedelta

from fastapi.testclient import TestClient

from app.core.config import Settings
from app.domain.models import Offer
from app.main import create_app
from tests.conftest import SECRET, make_token

BUYER = "11111111-1111-4111-8111-111111111111"
SELLER = "22222222-2222-4222-8222-222222222222"
OTHER = "33333333-3333-4333-8333-333333333333"
OFFER = "aaaaaaaa-0000-4000-8000-000000000001"
API = "/api/v1"


class FakeClock:
    def __init__(self) -> None:
        self.now = datetime(2026, 11, 9, 12, 0, tzinfo=UTC)

    def __call__(self) -> datetime:
        return self.now

    def advance(self, **delta) -> None:
        self.now += timedelta(**delta)


class Scenario:
    def __init__(self, **settings) -> None:
        self.clock = FakeClock()
        self.app = create_app(
            Settings(_env_file=None, supabase_jwt_secret=SECRET, **settings), clock=self.clock
        )
        self.services = self.app.state.services
        self.client = TestClient(self.app, raise_server_exceptions=False)
        self.offer = self.services.offers.add(
            Offer(
                id=OFFER, seller_id=SELLER, title="RTX 3060 Ti 8GB Gigabyte OC",
                price_cents=165_000, min_price_cents=145_000, allows_trade=True,
            )
        )

    @staticmethod
    def headers(user: str, *, key: str | None = None, **claims) -> dict[str, str]:
        headers = {"Authorization": f"Bearer {make_token(sub=user, **claims)}"}
        if key is not None:
            headers["Idempotency-Key"] = key
        return headers

    def get(self, path: str, user: str = BUYER, **kwargs):
        return self.client.get(API + path, headers=self.headers(user), **kwargs)

    def post(self, path: str, user: str = BUYER, body=None, *, key=None, **claims):
        """POST com uma Idempotency-Key nova, a menos que o teste informe outra."""
        headers = self.headers(user, key=key or str(uuid.uuid4()), **claims)
        return self.client.post(API + path, headers=headers, json=body)

    # ---------- passos do fluxo ----------

    def checkout(
        self, method: str = "PIX_SANDBOX", amount: int = 165_000, user: str = BUYER, coins: int = 0
    ):
        body = {"offerId": OFFER, "paymentMethod": method, "expectedAmountCents": amount}
        if coins:
            body["coinsDiscount"] = coins
        return self.post("/checkout", user, body)

    def confirmed_meetup(self, order_id: str, *, in_hours: int = 6) -> dict:
        meetup = self.post(
            f"/orders/{order_id}/meetups", BUYER,
            {
                "safePointId": "catuai-maringa",
                "scheduledAt": (self.clock.now + timedelta(hours=in_hours)).isoformat(),
            },
        )
        assert meetup.status_code == 201, meetup.text
        confirmed = self.post(f"/meetups/{meetup.json()['id']}/confirm", SELLER)
        assert confirmed.status_code == 200, confirmed.text
        return confirmed.json()

    def order_ready_to_scan(self, **checkout) -> tuple[dict, dict]:
        """Pedido pago, encontro confirmado, QR gerado e relógio na hora marcada."""
        response = self.checkout(**checkout)
        assert response.status_code == 201, response.text
        order = response.json()
        self.confirmed_meetup(order["id"])
        qr = self.post(f"/orders/{order['id']}/qr-code", BUYER)
        assert qr.status_code == 201, qr.text
        self.clock.advance(hours=6)
        return order, qr.json()

    def confirm_delivery(self, order_id: str, user: str = SELLER, *, key=None, **body):
        return self.post(f"/orders/{order_id}/delivery-confirmation", user, body, key=key)
