"""Checkout e pedidos (telas 027 a 031)."""

from datetime import datetime

from fastapi import APIRouter
from pydantic import Field

from app.api.deps import Cursor, Idempotent, Limit, Svc, User
from app.api.meetups import MeetupOut
from app.core.schemas import CamelModel, Page, RequestModel, paginate
from app.domain.models import (
    CustodyReleaseStatus,
    EscrowFinalType,
    EscrowStatus,
    Order,
    OrderStatus,
    Party,
    PaymentMethod,
)
from app.services import Services
from app.services.wallet import COIN_VALUE_CENTS

router = APIRouter(tags=["pedidos"])


class CheckoutIn(RequestModel):
    offer_id: str
    payment_method: PaymentMethod
    expected_amount_cents: int = Field(
        gt=0, strict=True,
        description="Total exibido ao comprador, já com desconto; se mudou, 409 PRICE_CHANGED",
    )
    coins_discount: int = Field(0, ge=0, strict=True, description="Moedas usadas como desconto")
    proposal_id: str | None = None


class CheckoutPreview(CamelModel):
    offer_id: str
    offer_title: str
    proposal_id: str | None = None
    amount_cents: int
    platform_fee_cents: int = 0
    coins_available: int
    max_coins_discount: int = Field(description="Quantas moedas este comprador pode usar agora")
    coin_value_cents: int
    payment_methods: list[PaymentMethod]
    gateway_provider: str
    custody_days: int
    sandbox: bool = True


class EscrowOut(CamelModel):
    status: EscrowStatus
    amount_cents: int = Field(description="Valor que o vendedor recebe na liberação")
    gateway_provider: str
    gateway_transaction_id: str
    custody_release_status: CustodyReleaseStatus
    held_at: datetime
    custody_releases_at: datetime | None = Field(
        None, description="Nulo até a confirmação da entrega"
    )
    finalized_at: datetime | None = None
    final_type: EscrowFinalType | None = None


class TimelineOut(CamelModel):
    code: str
    label: str
    at: datetime


class OrderOut(CamelModel):
    id: str
    number: str
    offer_id: str
    offer_title: str
    buyer_id: str
    seller_id: str
    proposal_id: str | None = None
    status: OrderStatus
    amount_cents: int
    platform_fee_cents: int = 0
    payment_method: PaymentMethod
    coins_discount_used: int
    discount_cents: int = Field(description="Desconto em moedas, bancado pela plataforma")
    paid_cents: int = Field(description="Cobrado no gateway")
    cashback_coins: int
    escrow: EscrowOut
    meetup: MeetupOut | None = None
    timeline: list[TimelineOut]
    created_at: datetime
    delivered_at: datetime | None = None
    completed_at: datetime | None = None


def order_out(services: Services, order: Order) -> OrderOut:
    meetup = services.meetups.for_order(order.id)
    data = {k: v for k, v in vars(order).items() if k not in ("timeline", "seq")}
    return OrderOut(
        **data,
        discount_cents=order.discount_cents,
        escrow=EscrowOut.model_validate(services.orders.escrow(order)),
        meetup=MeetupOut.model_validate(meetup) if meetup else None,
        timeline=[TimelineOut.model_validate(e) for e in order.timeline],
    )


@router.get("/checkout/preview", response_model=CheckoutPreview, summary="Resumo do pagamento")
async def checkout_preview(offer_id: str, user: User, services: Svc):
    quote = services.orders.quote(user.id, offer_id)
    return CheckoutPreview(
        offer_id=quote.offer.id, offer_title=quote.offer.title, proposal_id=quote.proposal_id,
        amount_cents=quote.amount_cents,
        coins_available=services.wallet.get(user.id).coins_available,
        max_coins_discount=services.orders.max_coin_discount(user.id, quote.amount_cents),
        coin_value_cents=COIN_VALUE_CENTS,
        payment_methods=list(PaymentMethod),
        gateway_provider=services.gateway.provider,
        custody_days=services.ctx.settings.custody_days,
    )


@router.post(
    "/checkout", status_code=201, response_model=OrderOut,
    summary="Pagar no gateway sandbox com custódia", dependencies=[Idempotent],
    description="PIX ou cartão em modo sandbox. Moedas abatem parte do valor (até 15% ou "
    "500 moedas); o vendedor recebe o valor cheio.",
)
async def checkout(body: CheckoutIn, user: User, services: Svc):
    order = services.orders.checkout(
        user.id, body.offer_id, payment_method=body.payment_method,
        expected_amount_cents=body.expected_amount_cents, proposal_id=body.proposal_id,
        coins_discount=body.coins_discount,
    )
    return order_out(services, order)


@router.get("/orders", response_model=Page[OrderOut], summary="Meus pedidos")
async def list_orders(
    user: User,
    services: Svc,
    role: Party = Party.COMPRADOR,
    status: OrderStatus | None = None,
    cursor: Cursor = None,
    limit: Limit = 20,
):
    page, meta = paginate(services.orders.list_for(user.id, role, status), cursor, limit)
    return Page[OrderOut](data=[order_out(services, o) for o in page], meta=meta)


@router.get(
    "/orders/{order_id}", response_model=OrderOut,
    summary="Detalhes, custódia e rastreamento do pedido",
)
async def get_order(order_id: str, user: User, services: Svc):
    return order_out(services, services.orders.get(user.id, order_id))
