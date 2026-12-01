"""Garantia, disputa e laudo técnico (ADR-03, ADR-06; telas 031, 033-035)."""

from datetime import datetime

from fastapi import APIRouter
from pydantic import Field

from app.api.deps import Idempotent, Svc, User
from app.core.schemas import CamelModel, RequestModel
from app.domain.models import DisputeReason, DisputeStatus

router = APIRouter(tags=["garantia-disputas"])


class DisputeIn(RequestModel):
    order_id: str
    descricao: str = Field(min_length=10, max_length=2000)


class TechnicalReportIn(RequestModel):
    """Campos vazios chegam ao serviço, que devolve `422 EVIDENCE_INCOMPLETE` (STY031-RN03)
    em vez de um erro de validação genérico, para orientar o comprador a complementar."""

    relato: str = Field(default="", max_length=2000)
    video_url: str = Field(default="", max_length=500)
    serial_number_informed: str = Field(default="", max_length=120)
    photo_urls: list[str] = Field(default_factory=list, max_length=10)


class TechnicalReportOut(CamelModel):
    id: str
    dispute_id: str
    submitted_by: str
    relato: str
    video_url: str
    serial_number_informed: str
    serial_number_matches: bool | None
    photo_urls: tuple[str, ...]
    created_at: datetime


class DisputeOut(CamelModel):
    id: str
    order_id: str
    buyer_id: str
    seller_id: str
    opened_by: str
    reason: DisputeReason
    description: str
    status: DisputeStatus
    escalation_level: int
    created_at: datetime
    response_deadline: datetime
    updated_at: datetime | None = None
    resolution_notes: str | None = None
    resolved_at: datetime | None = None
    escalation_request_deadline: datetime | None = None


def dispute_out(dispute) -> DisputeOut:
    return DisputeOut.model_validate(dispute)


@router.post(
    "/garantia/solicitacoes", status_code=201, response_model=DisputeOut,
    summary="Solicita garantia/devolução dentro da janela de 7 dias (ADR-03, PRM-29)",
    dependencies=[Idempotent],
)
async def abrir_garantia(body: DisputeIn, user: User, services: Svc):
    dispute = await services.cases.abrir(
        user.id, body.order_id, DisputeReason.DEVOLUCAO, body.descricao
    )
    return dispute_out(dispute)


@router.post(
    "/disputas", status_code=201, response_model=DisputeOut,
    summary="Abre reclamação formal; pausa a liberação do escrow (ADR-03, ADR-06)",
    dependencies=[Idempotent],
)
async def abrir_disputa(body: DisputeIn, user: User, services: Svc):
    dispute = await services.cases.abrir(
        user.id, body.order_id, DisputeReason.RECLAMACAO, body.descricao
    )
    return dispute_out(dispute)


@router.get(
    "/disputas", response_model=list[DisputeOut],
    summary="Minhas garantias e disputas (acompanhamento)",
)
async def listar_disputas(user: User, services: Svc, status: DisputeStatus | None = None):
    return [dispute_out(d) for d in await services.cases.list_for(user.id, status)]


@router.get(
    "/disputas/{dispute_id}", response_model=DisputeOut,
    summary="Detalhe e acompanhamento da garantia/disputa",
)
async def get_disputa(dispute_id: str, user: User, services: Svc):
    return dispute_out(await services.cases.get(user.id, dispute_id))


@router.post(
    "/disputas/{dispute_id}/laudos", status_code=201, response_model=TechnicalReportOut,
    summary="Submete laudo técnico: relato, vídeo e número de série (STY031-RN03)",
    dependencies=[Idempotent],
)
async def submeter_laudo(dispute_id: str, body: TechnicalReportIn, user: User, services: Svc):
    report = await services.cases.submeter_laudo(
        user.id, dispute_id, relato=body.relato, video_url=body.video_url,
        serial_number_informed=body.serial_number_informed, photo_urls=tuple(body.photo_urls),
    )
    return TechnicalReportOut.model_validate(report)


@router.get(
    "/disputas/{dispute_id}/laudos", response_model=list[TechnicalReportOut],
    summary="Lista os laudos técnicos anexados à disputa",
)
async def listar_laudos(dispute_id: str, user: User, services: Svc):
    return [TechnicalReportOut.model_validate(r) for r in await services.cases.laudos(user.id, dispute_id)]


@router.post(
    "/disputas/{dispute_id}/escalonar", response_model=DisputeOut,
    summary="Pede escalamento ao segundo nível de atendimento (STY034, PRM-33)",
    dependencies=[Idempotent],
)
async def escalonar_disputa(dispute_id: str, user: User, services: Svc):
    return dispute_out(await services.cases.escalonar(user.id, dispute_id))
