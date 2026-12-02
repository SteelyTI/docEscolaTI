"""Denúncias entre usuários e sanções (ADR-06, ADR-09; STY050).

Qualquer usuário pode denunciar outro. Um moderador julga a denúncia procedente ou
improcedente e, se procedente, aplica a sanção. Banimento definitivo (`PERMANENT_BAN`) exige
dois moderadores distintos (STY050-RN03), no mesmo molde da dupla aprovação do ADR-06.
"""

from datetime import timedelta

from app.core.errors import ProblemError
from app.domain.models import (
    Complaint,
    ComplaintReason,
    Sanction,
    SanctionType,
)
from app.repositories.complaints import ComplaintRepository, InMemoryComplaintRepository
from app.services.base import Context, not_found


class ComplaintService:
    def __init__(self, ctx: Context, repository: ComplaintRepository | None = None) -> None:
        self.ctx = ctx
        self.repository: ComplaintRepository = repository or InMemoryComplaintRepository(ctx.store)

    async def abrir(
        self,
        reporter_id: str,
        reported_user_id: str,
        reason: ComplaintReason,
        description: str,
        evidence_urls: tuple[str, ...] = (),
        order_id: str | None = None,
    ) -> Complaint:
        if reporter_id == reported_user_id:
            raise ProblemError(422, "VALIDATION_ERROR", "Não é possível denunciar a si mesmo.")
        store = self.ctx.store
        return await self.repository.create(
            Complaint(
                id=store.new_id(), seq=store.next_seq(), reporter_id=reporter_id,
                reported_user_id=reported_user_id, reason=reason, description=description,
                evidence_urls=tuple(evidence_urls), order_id=order_id, created_at=self.ctx.now(),
            )
        )

    async def get(
        self, user_id: str, complaint_id: str, *, as_moderator: bool = False
    ) -> Complaint:
        complaint = await self.repository.get(complaint_id)
        if complaint is None:
            raise not_found("Denúncia")
        if not as_moderator and user_id != complaint.reporter_id:
            raise not_found("Denúncia")
        return complaint

    async def list_for(self, reporter_id: str) -> list[Complaint]:
        return await self.repository.list_for(reporter_id)

    async def fila_moderacao(self) -> list[Complaint]:
        return await self.repository.queue()

    async def decidir(
        self, moderator_id: str, complaint_id: str, procedente: bool, resolution_notes: str
    ) -> Complaint:
        return await self.repository.decide(
            complaint_id, moderator_id, procedente, resolution_notes, self.ctx.now()
        )

    async def sancionar(
        self,
        moderator_id: str,
        complaint_id: str,
        sanction_type: SanctionType,
        reason: str,
        *,
        suspension_days: int | None = None,
    ) -> Sanction:
        now = self.ctx.now()
        expires_at = None
        if sanction_type is SanctionType.TEMP_SUSPENSION:
            days = suspension_days or self.ctx.settings.temp_suspension_default_days
            expires_at = now + timedelta(days=days)
        return await self.repository.sanction(
            complaint_id, moderator_id, sanction_type, reason, expires_at, now
        )
