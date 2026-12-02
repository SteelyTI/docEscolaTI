"""Decisão da mesa de arbitragem: dupla aprovação acima do limiar (ADR-06)."""

from datetime import datetime

from fastapi import APIRouter
from pydantic import Field

from app.api.deps import Idempotent, Moderator, Svc
from app.api.disputes import DisputeOut, dispute_out
from app.core.schemas import CamelModel, RequestModel
from app.domain.models import ArbitrationDecisionType, ArbitrationOutcome

router = APIRouter(prefix="/arbitragem", tags=["arbitragem"])


class DecisionIn(RequestModel):
    outcome: ArbitrationOutcome
    motivo: str = Field(min_length=10, max_length=2000)
    rubrica: dict = Field(default_factory=dict)


class ArbitrationDecisionOut(CamelModel):
    id: str
    dispute_id: str
    order_id: str
    decision_type: ArbitrationDecisionType
    outcome: ArbitrationOutcome
    amount_cents: int
    reason: str
    rubric_criteria: dict
    requires_dual_approval: bool
    escalation_level: int
    moderator_1_id: str | None
    moderator_2_id: str | None = None
    finalized: bool
    decided_at: datetime
    finalized_at: datetime | None = None


@router.get(
    "/fila", response_model=list[DisputeOut],
    summary="Fila de disputas pendentes de decisão (mesa de arbitragem)",
)
async def fila(_: Moderator, services: Svc):
    return [dispute_out(d) for d in await services.cases.fila_arbitragem()]


@router.post(
    "/disputas/{dispute_id}/decisoes", response_model=ArbitrationDecisionOut,
    summary="Registra a decisão ou a 2ª aprovação (estorno/alto valor exigem dois moderadores)",
    dependencies=[Idempotent],
)
async def decidir(dispute_id: str, body: DecisionIn, moderator: Moderator, services: Svc):
    decision = await services.cases.decidir(
        moderator.id, dispute_id, body.outcome, body.motivo, body.rubrica
    )
    return ArbitrationDecisionOut.model_validate(decision)


@router.get(
    "/disputas/{dispute_id}", response_model=ArbitrationDecisionOut | None,
    summary="Status da decisão e das aprovações da disputa",
)
async def get_decisao(dispute_id: str, _: Moderator, services: Svc):
    decision = await services.cases.decisao(dispute_id)
    return ArbitrationDecisionOut.model_validate(decision) if decision else None
