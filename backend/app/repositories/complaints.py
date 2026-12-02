"""Denúncias e sanções: em memória (sem `DATABASE_URL`) ou em `public.complaints` e
`public.user_sanctions`.

As regras que precisam ser atômicas (julgar uma vez só, a dupla aprovação do banimento) ficam
aqui, porque com banco duas moderações podem chegar ao mesmo tempo.
"""

import uuid
from datetime import datetime
from typing import Protocol

import asyncpg

from app.core.errors import ProblemError
from app.domain.models import (
    Complaint,
    ComplaintReason,
    ComplaintStatus,
    Sanction,
    SanctionType,
)
from app.domain.store import MemoryStore

_OPEN = (ComplaintStatus.ABERTA, ComplaintStatus.EM_ANALISE)
_LIST_LIMIT = 200


def not_found(what: str) -> ProblemError:
    # Igual a `services.base.not_found`; importar dali cria ciclo com `app.services`.
    return ProblemError(404, "NOT_FOUND", f"{what} não encontrado(a).")


def _not_procedente() -> ProblemError:
    return ProblemError(
        422, "COMPLAINT_NOT_PROCEDENTE",
        "Só é possível sancionar depois de julgar a denúncia procedente.",
    )


def _same_moderator() -> ProblemError:
    return ProblemError(
        403, "DISTINCT_SECOND_MODERATOR_REQUIRED",
        "O segundo aprovador precisa ser um moderador diferente (STY050-RN03).",
    )


def _already_judged() -> ProblemError:
    return ProblemError(409, "CONFLICT", "Esta denúncia já foi julgada.")


class ComplaintRepository(Protocol):
    async def create(self, complaint: Complaint) -> Complaint: ...

    async def get(self, complaint_id: str) -> Complaint | None: ...

    async def list_for(self, reporter_id: str) -> list[Complaint]: ...

    async def queue(self) -> list[Complaint]:
        """Abertas e em análise, da mais antiga para a mais nova."""

    async def decide(
        self, complaint_id: str, moderator_id: str, procedente: bool, notes: str, now: datetime
    ) -> Complaint:
        """Julga uma vez só: 404 se não existe, 409 se já foi julgada."""

    async def sanction(
        self, complaint_id: str, moderator_id: str, sanction_type: SanctionType, reason: str,
        expires_at: datetime | None, now: datetime,
    ) -> Sanction:
        """Aplica a sanção. Banimento definitivo só fecha com um segundo moderador diferente."""


class InMemoryComplaintRepository:
    def __init__(self, store: MemoryStore) -> None:
        self.store = store

    async def create(self, complaint: Complaint) -> Complaint:
        self.store.complaints[complaint.id] = complaint
        return complaint

    async def get(self, complaint_id: str) -> Complaint | None:
        return self.store.complaints.get(complaint_id)

    async def list_for(self, reporter_id: str) -> list[Complaint]:
        return [c for c in self.store.complaints.values() if c.reporter_id == reporter_id]

    async def queue(self) -> list[Complaint]:
        return [c for c in self.store.complaints.values() if c.status in _OPEN]

    async def decide(self, complaint_id, moderator_id, procedente, notes, now) -> Complaint:
        complaint = self.store.complaints.get(complaint_id)
        if complaint is None:
            raise not_found("Denúncia")
        if complaint.status not in _OPEN:
            raise _already_judged()
        complaint.status = ComplaintStatus.PROCEDENTE if procedente else ComplaintStatus.IMPROCEDENTE
        complaint.moderator_id = moderator_id
        complaint.resolution_notes = notes
        complaint.resolved_at = now
        return complaint

    async def sanction(
        self, complaint_id, moderator_id, sanction_type, reason, expires_at, now
    ) -> Sanction:
        complaint = self.store.complaints.get(complaint_id)
        if complaint is None:
            raise not_found("Denúncia")
        if complaint.status is not ComplaintStatus.PROCEDENTE:
            raise _not_procedente()
        store = self.store
        pending = next(
            (
                s for s in store.sanctions
                if s.complaint_id == complaint_id and s.type is sanction_type and not s.finalized
            ),
            None,
        )
        needs_dual = sanction_type is SanctionType.PERMANENT_BAN
        if pending is None:
            sanction = Sanction(
                id=store.new_id(), seq=store.next_seq(), user_id=complaint.reported_user_id,
                type=sanction_type, reason=reason, moderator_1_id=moderator_id, applied_at=now,
                complaint_id=complaint_id, expires_at=expires_at,
                requires_dual_approval=needs_dual, finalized=not needs_dual,
            )
            store.sanctions.append(sanction)
            return sanction
        if pending.moderator_1_id == moderator_id:
            raise _same_moderator()
        pending.moderator_2_id = moderator_id
        pending.finalized = True
        return pending


_COMPLAINT_COLUMNS = (
    "id, reporter_id, reported_user_id, reason::text AS reason, description, evidence_paths,"
    " order_id, status::text AS status, moderator_id, resolution_notes, resolved_at, created_at"
)
_SANCTION_COLUMNS = (
    "id, user_id, type::text AS type, reason, applied_by, applied_at, expires_at, moderator_2_id,"
    " complaint_id, requires_dual_approval, finalized"
)


def _uuid_or_none(value: str | None) -> uuid.UUID | None:
    try:
        return uuid.UUID(value) if value else None
    except ValueError:
        return None


def _complaint(row: asyncpg.Record) -> Complaint:
    return Complaint(
        id=str(row["id"]), seq=0, reporter_id=str(row["reporter_id"]),
        reported_user_id=str(row["reported_user_id"]), reason=ComplaintReason(row["reason"]),
        description=row["description"], created_at=row["created_at"],
        evidence_urls=tuple(row["evidence_paths"] or ()),
        order_id=str(row["order_id"]) if row["order_id"] else None,
        status=ComplaintStatus(row["status"]),
        moderator_id=str(row["moderator_id"]) if row["moderator_id"] else None,
        resolution_notes=row["resolution_notes"], resolved_at=row["resolved_at"],
    )


def _sanction(row: asyncpg.Record) -> Sanction:
    return Sanction(
        id=str(row["id"]), seq=0, user_id=str(row["user_id"]), type=SanctionType(row["type"]),
        reason=row["reason"], moderator_1_id=str(row["applied_by"]) if row["applied_by"] else "",
        applied_at=row["applied_at"],
        complaint_id=str(row["complaint_id"]) if row["complaint_id"] else None,
        expires_at=row["expires_at"], requires_dual_approval=row["requires_dual_approval"],
        moderator_2_id=str(row["moderator_2_id"]) if row["moderator_2_id"] else None,
        finalized=row["finalized"],
    )


class PostgresComplaintRepository:
    def __init__(self, pool: asyncpg.Pool) -> None:
        self.pool = pool

    async def create(self, complaint: Complaint) -> Complaint:
        reporter = _uuid_or_none(complaint.reporter_id)
        reported = _uuid_or_none(complaint.reported_user_id)
        if reported is None or not await self.pool.fetchval(
            "SELECT EXISTS (SELECT 1 FROM public.users WHERE id = $1)", reported
        ):
            raise not_found("Usuário denunciado")
        order = _uuid_or_none(complaint.order_id)
        if complaint.order_id and order is None:
            raise ProblemError(422, "VALIDATION_ERROR", "O pedido informado não existe.")
        try:
            row = await self.pool.fetchrow(
                "INSERT INTO public.complaints"
                " (reporter_id, reported_user_id, reason, description, evidence_paths, order_id)"
                " VALUES ($1, $2, $3::complaint_reason, $4, $5, $6)"
                f" RETURNING {_COMPLAINT_COLUMNS}",
                reporter, reported, complaint.reason.value, complaint.description,
                list(complaint.evidence_urls), order,
            )
        except asyncpg.ForeignKeyViolationError as exc:
            # O único vínculo que o chamador escolhe e que pode não existir é o pedido.
            raise ProblemError(422, "VALIDATION_ERROR", "O pedido informado não existe.") from exc
        return _complaint(row)

    async def get(self, complaint_id: str) -> Complaint | None:
        key = _uuid_or_none(complaint_id)
        if key is None:
            return None
        row = await self.pool.fetchrow(
            f"SELECT {_COMPLAINT_COLUMNS} FROM public.complaints WHERE id = $1", key
        )
        return _complaint(row) if row else None

    async def list_for(self, reporter_id: str) -> list[Complaint]:
        key = _uuid_or_none(reporter_id)
        if key is None:
            return []
        rows = await self.pool.fetch(
            f"SELECT {_COMPLAINT_COLUMNS} FROM public.complaints WHERE reporter_id = $1"
            " ORDER BY created_at DESC LIMIT $2",
            key, _LIST_LIMIT,
        )
        return [_complaint(r) for r in rows]

    async def queue(self) -> list[Complaint]:
        rows = await self.pool.fetch(
            f"SELECT {_COMPLAINT_COLUMNS} FROM public.complaints"
            " WHERE status IN ('ABERTA', 'EM_ANALISE') ORDER BY created_at LIMIT $1",
            _LIST_LIMIT,
        )
        return [_complaint(r) for r in rows]

    async def decide(self, complaint_id, moderator_id, procedente, notes, now) -> Complaint:
        key = _uuid_or_none(complaint_id)
        if key is None:
            raise not_found("Denúncia")
        row = await self.pool.fetchrow(
            "UPDATE public.complaints SET status = $2::complaint_status, moderator_id = $3,"
            " resolution_notes = $4, resolved_at = $5"
            " WHERE id = $1 AND status IN ('ABERTA', 'EM_ANALISE')"
            f" RETURNING {_COMPLAINT_COLUMNS}",
            key, "PROCEDENTE" if procedente else "IMPROCEDENTE", _uuid_or_none(moderator_id),
            notes, now,
        )
        if row is not None:
            return _complaint(row)
        if not await self.pool.fetchval(
            "SELECT EXISTS (SELECT 1 FROM public.complaints WHERE id = $1)", key
        ):
            raise not_found("Denúncia")
        raise _already_judged()

    async def sanction(
        self, complaint_id, moderator_id, sanction_type, reason, expires_at, now
    ) -> Sanction:
        key = _uuid_or_none(complaint_id)
        moderator = _uuid_or_none(moderator_id)
        if key is None:
            raise not_found("Denúncia")
        async with self.pool.acquire() as conn, conn.transaction():
            # Trava a denúncia: duas moderações ao mesmo tempo não criam duas sanções pendentes.
            complaint = await conn.fetchrow(
                "SELECT reported_user_id, status::text AS status FROM public.complaints"
                " WHERE id = $1 FOR UPDATE",
                key,
            )
            if complaint is None:
                raise not_found("Denúncia")
            if complaint["status"] != ComplaintStatus.PROCEDENTE.value:
                raise _not_procedente()
            pending = await conn.fetchrow(
                f"SELECT {_SANCTION_COLUMNS} FROM public.user_sanctions"
                " WHERE complaint_id = $1 AND type = $2::sanction_type AND NOT finalized"
                " ORDER BY applied_at LIMIT 1",
                key, sanction_type.value,
            )
            needs_dual = sanction_type is SanctionType.PERMANENT_BAN
            if pending is None:
                row = await conn.fetchrow(
                    "INSERT INTO public.user_sanctions (user_id, type, reason, applied_by,"
                    " applied_at, expires_at, is_permanent, complaint_id,"
                    " requires_dual_approval, finalized)"
                    " VALUES ($1, $2::sanction_type, $3, $4, $5, $6, $7, $8, $9, $10)"
                    f" RETURNING {_SANCTION_COLUMNS}",
                    complaint["reported_user_id"], sanction_type.value, reason, moderator, now,
                    expires_at, needs_dual, key, needs_dual, not needs_dual,
                )
                return _sanction(row)
            if pending["applied_by"] == moderator:
                raise _same_moderator()
            row = await conn.fetchrow(
                "UPDATE public.user_sanctions SET moderator_2_id = $2, finalized = true"
                f" WHERE id = $1 RETURNING {_SANCTION_COLUMNS}",
                pending["id"], moderator,
            )
            return _sanction(row)
