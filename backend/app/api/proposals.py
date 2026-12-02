"""Propostas (telas 023 e 024)."""

from datetime import datetime

from fastapi import APIRouter
from pydantic import Field

from app.api.deps import Cursor, Limit, Svc, User
from app.core.schemas import CamelModel, Page, RequestModel, paginate
from app.domain.models import DeliveryMode, Party, Proposal, ProposalStatus

router = APIRouter(tags=["propostas"])


class TradeItemIn(RequestModel):
    description: str = Field(min_length=3, max_length=200)
    estimated_value_cents: int = Field(gt=0, strict=True)


class ProposalIn(RequestModel):
    amount_cents: int = Field(
        gt=0, le=100_000_000, strict=True, description="Valor total, incluindo a peça de troca"
    )
    delivery_mode: DeliveryMode = DeliveryMode.PONTO_SEGURO
    safe_point_id: str | None = None
    trade_item: TradeItemIn | None = None
    message: str | None = Field(None, max_length=500)


class CounterIn(RequestModel):
    amount_cents: int = Field(gt=0, le=100_000_000, strict=True)
    message: str | None = Field(None, max_length=500)


class ProposalOut(CamelModel):
    id: str
    offer_id: str
    buyer_id: str
    seller_id: str
    amount_cents: int
    cash_amount_cents: int
    trade_description: str | None = None
    trade_value_cents: int
    delivery_mode: DeliveryMode
    safe_point_id: str | None = None
    message: str | None = None
    status: ProposalStatus
    awaiting: Party = Field(description="De quem é a vez de responder")
    counter_rounds: int
    expires_at: datetime
    created_at: datetime
    updated_at: datetime


def proposal_out(proposal: Proposal) -> ProposalOut:
    return ProposalOut.model_validate(proposal)


@router.post(
    "/offers/{offer_id}/proposals", status_code=201, response_model=ProposalOut,
    summary="Enviar proposta",
)
async def create_proposal(offer_id: str, body: ProposalIn, user: User, services: Svc):
    trade = body.trade_item
    return proposal_out(
        await services.proposals.create(
            user.id, offer_id, amount_cents=body.amount_cents,
            delivery_mode=body.delivery_mode, safe_point_id=body.safe_point_id,
            message=body.message,
            trade_description=trade.description if trade else None,
            trade_value_cents=trade.estimated_value_cents if trade else 0,
            buyer_email=user.email,
        )
    )


@router.get("/proposals", response_model=Page[ProposalOut], summary="Minhas propostas")
async def list_proposals(
    user: User,
    services: Svc,
    role: Party = Party.VENDEDOR,
    status: ProposalStatus | None = None,
    offer_id: str | None = None,
    cursor: Cursor = None,
    limit: Limit = 20,
):
    """`role=VENDEDOR` são as recebidas (tela 024); `role=COMPRADOR`, as enviadas."""
    page, meta = paginate(
        await services.proposals.list_for(user.id, role, status, offer_id), cursor, limit
    )
    return Page[ProposalOut](data=[proposal_out(p) for p in page], meta=meta)


@router.get("/proposals/{proposal_id}", response_model=ProposalOut, summary="Detalhe")
async def get_proposal(proposal_id: str, user: User, services: Svc):
    return proposal_out(await services.proposals.get(user.id, proposal_id))


@router.post(
    "/proposals/{proposal_id}/counter", response_model=ProposalOut, summary="Contrapropor"
)
async def counter_proposal(proposal_id: str, body: CounterIn, user: User, services: Svc):
    return proposal_out(
        await services.proposals.counter(
            user.id, proposal_id, body.amount_cents, body.message
        )
    )


@router.post("/proposals/{proposal_id}/accept", response_model=ProposalOut, summary="Aceitar")
async def accept_proposal(proposal_id: str, user: User, services: Svc):
    return proposal_out(await services.proposals.accept(user.id, proposal_id))


@router.post(
    "/proposals/{proposal_id}/reject", response_model=ProposalOut,
    summary="Recusar ou cancelar",
)
async def reject_proposal(proposal_id: str, user: User, services: Svc):
    return proposal_out(await services.proposals.reject(user.id, proposal_id))
