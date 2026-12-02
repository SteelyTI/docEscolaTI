"""Denúncias entre usuários e sanções (ADR-06, ADR-09; STY050)."""

from datetime import datetime

from fastapi import APIRouter
from pydantic import Field

from app.api.deps import Idempotent, Moderator, Svc, User
from app.core.schemas import CamelModel, RequestModel
from app.domain.models import ComplaintReason, ComplaintStatus, SanctionType

router = APIRouter(tags=["denuncias"])


class ComplaintIn(RequestModel):
    reported_user_id: str
    reason: ComplaintReason
    description: str = Field(min_length=10, max_length=2000)
    evidence_urls: list[str] = Field(default_factory=list, max_length=10)
    order_id: str | None = None


class ComplaintDecisionIn(RequestModel):
    procedente: bool
    motivo: str = Field(min_length=10, max_length=2000)


class SanctionIn(RequestModel):
    tipo: SanctionType
    motivo: str = Field(min_length=10, max_length=2000)
    dias_suspensao: int | None = Field(None, ge=1, le=365)


class ComplaintOut(CamelModel):
    id: str
    reporter_id: str
    reported_user_id: str
    reason: ComplaintReason
    description: str
    created_at: datetime
    evidence_urls: tuple[str, ...]
    order_id: str | None = None
    status: ComplaintStatus
    moderator_id: str | None = None
    resolution_notes: str | None = None
    resolved_at: datetime | None = None


class SanctionOut(CamelModel):
    id: str
    user_id: str
    type: SanctionType
    reason: str
    moderator_1_id: str
    applied_at: datetime
    complaint_id: str | None = None
    expires_at: datetime | None = None
    requires_dual_approval: bool
    moderator_2_id: str | None = None
    finalized: bool


@router.post(
    "/denuncias", status_code=201, response_model=ComplaintOut,
    summary="Denuncia outro usuário (conduta, golpe ou anúncio falso)",
    dependencies=[Idempotent],
)
async def abrir_denuncia(body: ComplaintIn, user: User, services: Svc):
    complaint = await services.complaints.abrir(
        user.id, body.reported_user_id, body.reason, body.description,
        tuple(body.evidence_urls), body.order_id,
    )
    return ComplaintOut.model_validate(complaint)


@router.get(
    "/denuncias", response_model=list[ComplaintOut], summary="Minhas denúncias enviadas"
)
async def listar_denuncias(user: User, services: Svc):
    return [ComplaintOut.model_validate(c) for c in await services.complaints.list_for(user.id)]


@router.get(
    "/denuncias/fila", response_model=list[ComplaintOut],
    summary="Fila de moderação de denúncias",
)
async def fila_denuncias(_: Moderator, services: Svc):
    return [ComplaintOut.model_validate(c) for c in await services.complaints.fila_moderacao()]


@router.get(
    "/denuncias/{complaint_id}", response_model=ComplaintOut, summary="Detalhe da denúncia"
)
async def get_denuncia(complaint_id: str, user: User, services: Svc):
    return ComplaintOut.model_validate(await services.complaints.get(user.id, complaint_id))


@router.post(
    "/denuncias/{complaint_id}/decisao", response_model=ComplaintOut,
    summary="Julga a denúncia procedente ou improcedente",
    dependencies=[Idempotent],
)
async def decidir_denuncia(
    complaint_id: str, body: ComplaintDecisionIn, moderator: Moderator, services: Svc
):
    complaint = await services.complaints.decidir(
        moderator.id, complaint_id, body.procedente, body.motivo
    )
    return ComplaintOut.model_validate(complaint)


@router.post(
    "/denuncias/{complaint_id}/sancao", response_model=SanctionOut,
    summary="Aplica sanção; banimento definitivo exige dois moderadores (STY050-RN03)",
    dependencies=[Idempotent],
)
async def sancionar(complaint_id: str, body: SanctionIn, moderator: Moderator, services: Svc):
    sanction = await services.complaints.sancionar(
        moderator.id, complaint_id, body.tipo, body.motivo, suspension_days=body.dias_suspensao
    )
    return SanctionOut.model_validate(sanction)
