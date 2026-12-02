"""Checkout e pedidos (telas 027 a 031)."""

from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, Query
from pydantic import Field

from app.api.deps import Cursor, Idempotent, Limit, Svc, User
from app.api.meetups import MeetupOut
from app.core.errors import ProblemError
from app.core.schemas import CamelModel, Page, RequestModel, paginate
from app.domain.models import (
    CustodyReleaseStatus,
    EscrowFinalType,
    EscrowStatus,
    OrderStatus,
    OrderView,
    Party,
    PaymentMethod,
)
from app.services.content_moderation import ensure_clean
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


class CancelOrderIn(RequestModel):
    reason: str | None = Field(None, max_length=300)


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


def order_out(view: OrderView) -> OrderOut:
    order = view.order
    data = {k: v for k, v in vars(order).items() if k not in ("timeline", "seq")}
    return OrderOut(
        **data,
        discount_cents=order.discount_cents,
        escrow=EscrowOut.model_validate(view.escrow),
        meetup=MeetupOut.model_validate(view.meetup) if view.meetup else None,
        timeline=[TimelineOut.model_validate(e) for e in order.timeline],
    )


@router.get(
    "/checkout/preview", response_model=CheckoutPreview, summary="Resumo do pagamento",
    description="`offerId` é obrigatório. `proposalId` (opcional) confirma que o valor mostrado é "
    "o da proposta aceita: se ela não vale mais, responde `409 PROPOSAL_NOT_ACCEPTED` em vez "
    "de mostrar o preço cheio do anúncio.",
)
async def checkout_preview(
    user: User,
    services: Svc,
    offer_id: Annotated[str, Query(alias="offerId", min_length=1, max_length=64)],
    proposal_id: Annotated[str | None, Query(alias="proposalId", max_length=64)] = None,
):
    quote = await services.sales.quote(user.id, offer_id)
    if proposal_id is not None and proposal_id != quote.proposal_id:
        raise ProblemError(
            409, "PROPOSAL_NOT_ACCEPTED", "Essa proposta não vale mais para este anúncio."
        )
    return CheckoutPreview(
        offer_id=quote.offer_id, offer_title=quote.offer_title, proposal_id=quote.proposal_id,
        amount_cents=quote.amount_cents,
        coins_available=quote.coins_available,
        max_coins_discount=quote.max_coins_discount,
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
    view = await services.sales.checkout(
        user.id, user.email, body.offer_id, payment_method=body.payment_method,
        expected_amount_cents=body.expected_amount_cents, proposal_id=body.proposal_id,
        coins_discount=body.coins_discount,
    )
    return order_out(view)


@router.get("/orders", response_model=Page[OrderOut], summary="Meus pedidos")
async def list_orders(
    user: User,
    services: Svc,
    role: Party = Party.COMPRADOR,
    status: OrderStatus | None = None,
    cursor: Cursor = None,
    limit: Limit = 20,
):
    page, meta = paginate(
        await services.sales.list_for(user.id, role, status), cursor, limit
    )
    return Page[OrderOut](data=[order_out(v) for v in page], meta=meta)


@router.get(
    "/orders/{order_id}", response_model=OrderOut,
    summary="Detalhes, custódia e rastreamento do pedido",
)
async def get_order(order_id: str, user: User, services: Svc):
    return order_out(await services.sales.get(user.id, order_id))


@router.post(
    "/orders/{order_id}/cancel", response_model=OrderOut,
    summary="Cancelar o pedido antes da entrega", dependencies=[Idempotent],
    description="Comprador ou vendedor. O valor pago volta ao saldo do comprador, as moedas "
    "do desconto são devolvidas e o anúncio é reaberto. Com a janela do encontro aberta, só o "
    "vendedor cancela.",
)
async def cancel_order(
    order_id: str, user: User, services: Svc, body: CancelOrderIn | None = None
):
    reason = body.reason if body else None
    ensure_clean(reason, "body.reason", user.id)
    return order_out(await services.sales.cancel(user.id, order_id, reason))
