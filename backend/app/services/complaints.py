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
    ComplaintStatus,
    Sanction,
    SanctionType,
)
from app.services.base import Context, not_found


class ComplaintService:
    def __init__(self, ctx: Context) -> None:
        self.ctx = ctx

    def abrir(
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
        complaint = Complaint(
            id=store.new_id(), seq=store.next_seq(), reporter_id=reporter_id,
            reported_user_id=reported_user_id, reason=reason, description=description,
            evidence_urls=tuple(evidence_urls), order_id=order_id, created_at=self.ctx.now(),
        )
        store.complaints[complaint.id] = complaint
        return complaint

    def get(self, user_id: str, complaint_id: str, *, as_moderator: bool = False) -> Complaint:
        complaint = self.ctx.store.complaints.get(complaint_id)
        if complaint is None:
            raise not_found("Denúncia")
        if not as_moderator and user_id != complaint.reporter_id:
            raise not_found("Denúncia")
        return complaint

    def list_for(self, reporter_id: str) -> list[Complaint]:
        return [c for c in self.ctx.store.complaints.values() if c.reporter_id == reporter_id]

    def fila_moderacao(self) -> list[Complaint]:
        pending = (ComplaintStatus.ABERTA, ComplaintStatus.EM_ANALISE)
        return [c for c in self.ctx.store.complaints.values() if c.status in pending]

    def decidir(
        self, moderator_id: str, complaint_id: str, procedente: bool, resolution_notes: str
    ) -> Complaint:
        complaint = self.get(moderator_id, complaint_id, as_moderator=True)
        if complaint.status not in (ComplaintStatus.ABERTA, ComplaintStatus.EM_ANALISE):
            raise ProblemError(409, "CONFLICT", "Esta denúncia já foi julgada.")
        complaint.status = ComplaintStatus.PROCEDENTE if procedente else ComplaintStatus.IMPROCEDENTE
        complaint.moderator_id = moderator_id
        complaint.resolution_notes = resolution_notes
        complaint.resolved_at = self.ctx.now()
        return complaint

    def sancionar(
        self,
        moderator_id: str,
        complaint_id: str,
        sanction_type: SanctionType,
        reason: str,
        *,
        suspension_days: int | None = None,
    ) -> Sanction:
        complaint = self.get(moderator_id, complaint_id, as_moderator=True)
        if complaint.status is not ComplaintStatus.PROCEDENTE:
            raise ProblemError(
                422, "COMPLAINT_NOT_PROCEDENTE",
                "Só é possível sancionar depois de julgar a denúncia procedente.",
            )

        store = self.ctx.store
        now = self.ctx.now()
        pending = next(
            (
                s for s in store.sanctions
                if s.complaint_id == complaint_id and s.type is sanction_type and not s.finalized
            ),
            None,
        )
        needs_dual = sanction_type is SanctionType.PERMANENT_BAN

        if pending is None:
            expires_at = None
            if sanction_type is SanctionType.TEMP_SUSPENSION:
                days = suspension_days or self.ctx.settings.temp_suspension_default_days
                expires_at = now + timedelta(days=days)
            sanction = Sanction(
                id=store.new_id(), seq=store.next_seq(), user_id=complaint.reported_user_id,
                type=sanction_type, reason=reason, moderator_1_id=moderator_id, applied_at=now,
                complaint_id=complaint_id, expires_at=expires_at,
                requires_dual_approval=needs_dual, finalized=not needs_dual,
            )
            store.sanctions.append(sanction)
            return sanction

        if pending.finalized:
            raise ProblemError(409, "SANCTION_ALREADY_FINALIZED", "Sanção já aplicada.")
        if pending.moderator_1_id == moderator_id:
            raise ProblemError(
                403, "DISTINCT_SECOND_MODERATOR_REQUIRED",
                "O segundo aprovador precisa ser um moderador diferente (STY050-RN03).",
            )
        pending.moderator_2_id = moderator_id
        pending.finalized = True
        return pending
