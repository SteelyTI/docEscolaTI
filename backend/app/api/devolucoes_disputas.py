"""Devolução e disputa com os nomes e formatos do app mobile (EDTS-470).

As rotas em português (`/garantia/solicitacoes`, `/disputas`…) continuam em `disputes.py`.
Aqui fica o contrato em inglês de `mobile/DECISOES-EDTS-445.md`: `POST /orders/{id}/returns`,
`GET /returns/{id}`, `POST /orders/{id}/disputes`, `GET /disputes`, `GET /disputes/{id}` e
`POST /disputes/{id}/evidences`.

Não existe tabela de devolução: a devolução é uma disputa do tipo `DEVOLUCAO` (enum
`escrow.dispute_type`) com protocolo `GAR-xxxxxx` e o status abaixo derivado da disputa.
Os `evidenceIds` são textos opacos (ainda não há endpoint que os emita).
"""

import uuid
from datetime import datetime, timedelta
from typing import Literal, Self

from fastapi import APIRouter, Query
from pydantic import Field, model_validator

from app.api.deps import Idempotent, Svc, User
from app.core.errors import ProblemError
from app.core.schemas import CamelModel, RequestModel
from app.domain.models import (
    Dispute,
    DisputeReason,
    DisputeStatus,
    EscrowStatus,
    TechnicalReport,
)
from app.services.content_moderation import ensure_clean

router = APIRouter(tags=["devolucoes-disputas"])

MAX_VIDEO_BYTES = 50 * 1024 * 1024  # ADR-11 / ADR-27
MAX_VIDEO_MS = 30_000

ReturnReason = Literal["NAO_LIGA", "SERIAL_DIVERGENTE", "DEFEITO_NAO_INFORMADO"]
ReturnStatus = Literal["AGUARDANDO_VENDEDOR", "ACEITA", "RECUSADA", "EM_DISPUTA", "DEFERIDA_REVELIA"]
EvidenceIds = Field(default_factory=list, max_length=10)

def return_status(dispute: Dispute) -> ReturnStatus:
    """Status da devolução, derivado da disputa `DEVOLUCAO`."""
    if dispute.status is DisputeStatus.RESOLVIDA_COMPRADOR:
        return "DEFERIDA_REVELIA" if dispute.revelia else "ACEITA"
    if dispute.status in (DisputeStatus.RESOLVIDA_VENDEDOR, DisputeStatus.ENCERRADA):
        return "RECUSADA"
    if dispute.seller_responded_at is None and dispute.escalation_level == 1 and (
        dispute.status is DisputeStatus.ABERTA
    ):
        return "AGUARDANDO_VENDEDOR"
    return "EM_DISPUTA"

# ---------- corpos ----------

class ReturnIn(RequestModel):
    """Campos vazios chegam ao serviço, que devolve 422 EVIDENCE_REQUIRED com `errors`."""

    reason: ReturnReason
    description: str = Field(default="", max_length=2000)
    serial_number: str = Field(default="", max_length=120)
    evidence_ids: list[str] = EvidenceIds

class DisputeIn(RequestModel):
    type: str = Field(pattern=r"^[A-Z][A-Z0-9_]{2,39}$")
    desired_solution: Literal["ESTORNO_TOTAL", "TROCA"]
    description: str = Field(min_length=10, max_length=2000)
    evidence_ids: list[str] = EvidenceIds
    request_technician: bool = False

class EvidenceIn(RequestModel):
    kind: Literal["VIDEO", "PHOTO", "TEXT"]
    tag: Literal["SERIAL", "RELATO"] | None = None
    text: str | None = Field(default=None, min_length=1, max_length=2000)
    media_id: str | None = Field(default=None, max_length=200)
    url: str | None = Field(default=None, max_length=1000)
    size_bytes: int | None = Field(default=None, ge=0)
    duration_ms: int | None = Field(default=None, ge=0)

    @model_validator(mode="after")
    def _by_kind(self) -> Self:
        if self.kind == "TEXT":
            if not self.text:
                raise ValueError("Informe o texto da evidência.")
        else:
            if not self.media_id or not self.url or self.size_bytes is None:
                raise ValueError("Informe mediaId, url e sizeBytes da mídia enviada.")
            if not self.url.startswith(("https://", "http://")):
                raise ValueError("A url deve ser a que o envio de mídia devolveu.")
        return self

# ---------- respostas ----------

class TimelineItem(CamelModel):
    code: str
    label: str
    at: datetime

class EvidenceOut(CamelModel):
    id: str
    kind: Literal["VIDEO", "PHOTO", "TEXT"]
    tag: str | None = None
    text: str | None = None
    url: str | None = None
    submitted_by: str
    created_at: datetime

class ReturnOut(CamelModel):
    id: str
    protocol: str
    order_id: str
    status: ReturnStatus
    reason: str | None
    description: str
    serial_number: str | None
    evidence_ids: list[str]
    seller_deadline: datetime
    created_at: datetime
    resolved_at: datetime | None
    timeline: list[TimelineItem]
    evidences: list[EvidenceOut]

class DisputeItem(CamelModel):
    id: str
    number: str
    order_id: str
    status: DisputeStatus
    created_at: datetime

class DisputeList(CamelModel):
    data: list[DisputeItem]

class DisputeDetailOut(DisputeItem):
    type: str | None
    desired_solution: str | None
    description: str
    request_technician: bool
    buyer_id: str
    seller_id: str
    opened_by: str
    escalation_level: int
    moderator_deadline: datetime
    resolved_at: datetime | None
    resolution_notes: str | None
    evidence_ids: list[str]
    timeline: list[TimelineItem]
    evidences: list[EvidenceOut]

class EvidenceCreated(CamelModel):
    id: str
    kind: Literal["VIDEO", "PHOTO", "TEXT"]
    created_at: datetime

def _evidences(reports: list[TechnicalReport]) -> list[EvidenceOut]:
    items: list[EvidenceOut] = []
    for r in reports:
        base = {"id": r.id, "submitted_by": r.submitted_by, "created_at": r.created_at}
        if r.relato:
            items.append(EvidenceOut(kind="TEXT", tag="RELATO", text=r.relato, **base))
        if r.serial_number_informed:
            items.append(EvidenceOut(kind="TEXT", tag="SERIAL", text=r.serial_number_informed, **base))
        if r.video_url:
            items.append(EvidenceOut(kind="VIDEO", url=r.video_url, **base))
        items.extend(EvidenceOut(kind="PHOTO", url=u, **base) for u in r.photo_urls)
    return items

def _timeline(dispute: Dispute) -> list[TimelineItem]:
    return [TimelineItem(code=e.code, label=e.label, at=e.at) for e in dispute.timeline]

def _return_out(dispute: Dispute, reports: list[TechnicalReport]) -> ReturnOut:
    serial = next((r.serial_number_informed for r in reports if r.serial_number_informed), None)
    return ReturnOut(
        id=dispute.id, protocol=dispute.number, order_id=dispute.order_id,
        status=return_status(dispute), reason=dispute.return_reason,
        description=dispute.description, serial_number=serial,
        evidence_ids=list(dispute.evidence_ids), seller_deadline=dispute.response_deadline,
        created_at=dispute.created_at, resolved_at=dispute.resolved_at,
        timeline=_timeline(dispute), evidences=_evidences(reports),
    )

def _item(d: Dispute) -> DisputeItem:
    return DisputeItem(id=d.id, number=d.number, order_id=d.order_id, status=d.status, created_at=d.created_at)

# ---------- devolução ----------

@router.post(
    "/orders/{order_id}/returns", status_code=201, response_model=ReturnOut,
    summary="Pede a devolução na garantia de 7 dias (disputa DEVOLUCAO; ADR-03, PRM-29)",
    dependencies=[Idempotent],
)
async def abrir_devolucao(order_id: str, body: ReturnIn, user: User, services: Svc):
    dispute = await services.cases.abrir_devolucao(
        user.id, order_id, reason=body.reason, description=body.description,
        serial_number=body.serial_number, evidence_ids=tuple(body.evidence_ids),
    )
    return _return_out(dispute, await services.cases.laudos(user.id, dispute.id))

@router.get(
    "/returns/{return_id}", response_model=ReturnOut,
    summary="Acompanha a devolução: protocolo, prazo do vendedor, linha do tempo e evidências",
)
async def get_devolucao(return_id: str, user: User, services: Svc):
    dispute = await services.cases.get_as(user.id, return_id, DisputeReason.DEVOLUCAO)
    return _return_out(dispute, await services.cases.laudos(user.id, dispute.id))

class ReturnResponseIn(RequestModel):
    decision: Literal["REJECT"] = Field(
        description="Só recusa por enquanto: aceitar a devolução depende de decisão do banco"
    )
    message: str = Field(min_length=10, max_length=2000)


@router.post(
    "/returns/{return_id}/respond", response_model=ReturnOut, dependencies=[Idempotent],
    summary="Vendedor recusa a devolução e justifica",
    description="Conta como a resposta do vendedor (PRM-30): para a revelia e leva o caso à "
    "análise. 403 `NOT_ORDER_SELLER`, 409 `RETURN_ALREADY_ANSWERED` e `RETURN_CLOSED`.",
)
async def responder_devolucao(return_id: str, body: ReturnResponseIn, user: User, services: Svc):
    dispute = await services.cases.responder_devolucao(user.id, return_id, message=body.message)
    return _return_out(dispute, await services.cases.laudos(user.id, dispute.id))

# ---------- disputa ----------

@router.post(
    "/orders/{order_id}/disputes", status_code=201, response_model=DisputeDetailOut,
    summary="Abre a disputa (reclamação formal); pausa a liberação do escrow (ADR-06)",
    dependencies=[Idempotent],
)
async def abrir_disputa(order_id: str, body: DisputeIn, user: User, services: Svc):
    dispute = await services.cases.abrir_reclamacao(
        user.id, order_id, claim_type=body.type, desired_solution=body.desired_solution,
        description=body.description, evidence_ids=tuple(body.evidence_ids),
        request_technician=body.request_technician,
    )
    return _detail(dispute, await services.cases.laudos(user.id, dispute.id))

def _detail(dispute: Dispute, reports: list[TechnicalReport]) -> DisputeDetailOut:
    return DisputeDetailOut(
        **_item(dispute).model_dump(), type=dispute.claim_type,
        desired_solution=dispute.desired_solution, description=dispute.description,
        request_technician=dispute.request_technician, buyer_id=dispute.buyer_id,
        seller_id=dispute.seller_id, opened_by=dispute.opened_by,
        escalation_level=dispute.escalation_level, moderator_deadline=dispute.response_deadline,
        resolved_at=dispute.resolved_at, resolution_notes=dispute.resolution_notes,
        evidence_ids=list(dispute.evidence_ids), timeline=_timeline(dispute),
        evidences=_evidences(reports),
    )

@router.get(
    "/disputes", response_model=DisputeList,
    summary="Disputas em que sou comprador ou vendedor (filtro opcional por pedido)",
)
async def listar_disputas(
    user: User, services: Svc, order_id: str | None = Query(default=None, alias="orderId")
):
    found = await services.cases.list_for(
        user.id, None, reason=DisputeReason.RECLAMACAO, order_id=order_id
    )
    return DisputeList(data=[_item(d) for d in sorted(found, key=lambda d: d.created_at, reverse=True)])

@router.get(
    "/disputes/{dispute_id}", response_model=DisputeDetailOut,
    summary="Detalhe da disputa: status, prazo, alegações, linha do tempo e evidências",
)
async def get_disputa(dispute_id: str, user: User, services: Svc):
    dispute = await services.cases.get_as(user.id, dispute_id, DisputeReason.RECLAMACAO)
    return _detail(dispute, await services.cases.laudos(user.id, dispute.id))

@router.post(
    "/disputes/{dispute_id}/evidences", status_code=201, response_model=EvidenceCreated,
    summary="Envia nova evidência (vídeo, foto, série ou relato); sem Idempotency-Key",
)
async def enviar_evidencia(dispute_id: str, body: EvidenceIn, user: User, services: Svc):
    _check_media(body)
    report = await services.cases.add_evidence(
        user.id, dispute_id, kind=body.kind, tag=body.tag, text=body.text, url=body.url
    )
    return EvidenceCreated(id=report.id, kind=body.kind, created_at=report.created_at)


def _check_media(body: EvidenceIn) -> None:
    if body.kind == "VIDEO":
        if (body.size_bytes or 0) > MAX_VIDEO_BYTES:
            raise ProblemError(413, "EVIDENCE_TOO_LARGE", "O vídeo passa de 50 MB.")
        if (body.duration_ms or 0) > MAX_VIDEO_MS:
            raise ProblemError(422, "EVIDENCE_TOO_LONG", "O vídeo passa de 30 segundos.")


@router.post(
    "/orders/{order_id}/evidences", status_code=201, response_model=EvidenceCreated,
    summary="Envia a evidência antes de pedir devolução ou disputa; devolve o id para `evidenceIds`",
)
async def enviar_evidencia_do_pedido(order_id: str, body: EvidenceIn, user: User, services: Svc):
    """Não há tabela para evidência sem disputa: validamos e devolvemos um id opaco. Para
    mídia o id é a própria `url`, que `evidenceIds` grava em `evidence_paths`; texto recebe
    um id novo (o texto em si só entra no banco quando vai como relato ou série)."""
    try:
        view = await services.sales.get(user.id, order_id)
    except ProblemError as exc:
        if exc.code == "NOT_FOUND":
            raise ProblemError(404, "ORDER_NOT_FOUND", "Pedido não encontrado.") from exc
        raise
    if view.order.buyer_id != user.id:
        raise ProblemError(403, "NOT_ORDER_BUYER", "Só o comprador envia evidência do pedido.")
    _check_media(body)
    if body.kind == "TEXT" and body.tag != "SERIAL":
        ensure_clean(body.text, "body.text", user.id)
    evidence_id = body.url if body.kind != "TEXT" and body.url else f"text-{uuid.uuid4()}"
    return EvidenceCreated(id=evidence_id, kind=body.kind, created_at=services.ctx.now())


# ---------- garantia ----------

class WarrantyOut(CamelModel):
    days: int
    ends_at: datetime | None
    eligible: bool
    code: str | None
    return_id: str | None
    return_status: ReturnStatus | None
    dispute_id: str | None


@router.get(
    "/orders/{order_id}/warranty", response_model=WarrantyOut,
    summary="Garantia do pedido: prazo, se dá para pedir agora e a devolução ou disputa atual",
)
async def garantia_do_pedido(order_id: str, user: User, services: Svc):
    try:
        view = await services.sales.get(user.id, order_id)
    except ProblemError as exc:
        if exc.code == "NOT_FOUND":
            raise ProblemError(404, "ORDER_NOT_FOUND", "Pedido não encontrado.") from exc
        raise
    order = view.order
    if order.buyer_id != user.id:
        raise ProblemError(403, "NOT_ORDER_BUYER", "Só o comprador consulta a garantia.")
    days = services.ctx.settings.custody_days
    found = await services.cases.list_for(user.id, None, order_id=order.id)
    found.sort(key=lambda d: d.created_at, reverse=True)
    returns = next((d for d in found if d.reason is DisputeReason.DEVOLUCAO), None)
    claim = next((d for d in found if d.reason is DisputeReason.RECLAMACAO), None)
    ends_at = order.delivered_at + timedelta(days=days) if order.delivered_at else None
    open_ones = [d for d in found if d.status not in (
        DisputeStatus.RESOLVIDA_COMPRADOR, DisputeStatus.RESOLVIDA_VENDEDOR, DisputeStatus.ENCERRADA
    )]
    code = None
    if ends_at is None:
        code = "ORDER_NOT_DELIVERED"
    elif services.ctx.now() > ends_at:
        code = "WARRANTY_EXPIRED"
    elif any(d.reason is DisputeReason.RECLAMACAO for d in open_ones):
        code = "DISPUTE_ALREADY_OPEN"
    elif open_ones:
        code = "RETURN_ALREADY_OPEN"
    elif view.escrow.status is not EscrowStatus.RETIDO:
        code = "ORDER_NOT_IN_CUSTODY"
    return WarrantyOut(
        days=days, ends_at=ends_at, eligible=code is None, code=code,
        return_id=returns.id if returns else None,
        return_status=return_status(returns) if returns else None,
        dispute_id=claim.id if claim else None,
    )
