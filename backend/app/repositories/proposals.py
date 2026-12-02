"""Propostas e reserva do anúncio: em memória (sem `DATABASE_URL`) ou em `public.proposals`.

Com banco, a reserva fica nas colunas `reserved_*` de `public.offers` (migration 0012). Toda
mudança de situação confere a situação anterior na própria instrução: duas respostas ao mesmo
tempo não passam as duas.
"""

import uuid
from dataclasses import dataclass
from datetime import datetime
from typing import TYPE_CHECKING, Protocol

import asyncpg

from app.core.errors import ProblemError
from app.domain.models import (
    DeliveryMode,
    Offer,
    OfferStatus,
    Party,
    Proposal,
    ProposalStatus,
)
from app.domain.safe_points import from_database_id, to_database_id
from app.domain.store import MemoryStore
from app.repositories.users import ensure_account, user_uuid

if TYPE_CHECKING:
    from app.services.offers import OfferService


@dataclass
class NewProposal:
    offer_id: str
    buyer_id: str
    buyer_email: str | None
    seller_id: str
    amount_cents: int
    delivery_mode: DeliveryMode
    trade_description: str | None
    trade_value_cents: int
    safe_point_id: str | None
    message: str | None
    expires_at: datetime
    created_at: datetime


@dataclass(frozen=True)
class ExpiredReservation:
    offer_id: str
    seller_id: str
    title: str
    buyer_id: str | None


def _not_pending() -> ProblemError:
    return ProblemError(
        409, "PROPOSAL_NOT_PENDING", "A proposta mudou. Atualize e confira a situação."
    )


def _not_available() -> ProblemError:
    return ProblemError(409, "OFFER_NOT_AVAILABLE", "O anúncio não está disponível.")


class ProposalRepository(Protocol):
    async def offer(self, offer_id: str) -> Offer | None:
        """O recorte do anúncio de que a negociação precisa."""

    async def create(self, data: NewProposal) -> Proposal | None:
        """`None` se este comprador já tem proposta pendente no anúncio."""

    async def get(self, proposal_id: str) -> Proposal | None: ...

    async def list_for(
        self, user_id: str, role: Party, status: ProposalStatus | None, offer_id: str | None
    ) -> list[Proposal]: ...

    async def latest_between(self, offer_id: str, buyer_id: str) -> Proposal | None: ...

    async def counter(
        self,
        proposal: Proposal,
        amount_cents: int,
        message: str | None,
        awaiting: Party,
        expires_at: datetime,
        now: datetime,
    ) -> Proposal | None:
        """`None` se a proposta mudou desde a leitura."""

    async def accept(
        self, proposal: Proposal, reserved_until: datetime, now: datetime
    ) -> tuple[Proposal, list[Proposal]]:
        """Aceita, reserva o anúncio e cancela as outras pendentes (devolvidas na lista)."""

    async def close(
        self, proposal: Proposal, status: ProposalStatus, now: datetime
    ) -> Proposal | None:
        """Recusa ou cancela. `None` se a proposta mudou desde a leitura."""

    async def expire(self, now: datetime) -> tuple[list[Proposal], list[ExpiredReservation]]:
        """Derruba as propostas sem resposta e as reservas não pagas."""


class InMemoryProposalRepository:
    def __init__(self, store: MemoryStore, offers: "OfferService") -> None:
        self.store = store
        self.offers = offers

    async def offer(self, offer_id: str) -> Offer | None:
        return self.store.offers.get(offer_id)

    async def create(self, data: NewProposal) -> Proposal | None:
        if any(
            p.offer_id == data.offer_id and p.buyer_id == data.buyer_id
            and p.status is ProposalStatus.PENDENTE
            for p in self.store.proposals.values()
        ):
            return None
        values = dict(vars(data))
        del values["buyer_email"]
        proposal = Proposal(
            id=self.store.new_id(), seq=self.store.next_seq(),
            updated_at=data.created_at, **values,
        )
        self.store.proposals[proposal.id] = proposal
        return proposal

    async def get(self, proposal_id: str) -> Proposal | None:
        return self.store.proposals.get(proposal_id)

    async def list_for(
        self, user_id: str, role: Party, status: ProposalStatus | None, offer_id: str | None
    ) -> list[Proposal]:
        attr = "seller_id" if role is Party.VENDEDOR else "buyer_id"
        return [
            p for p in self.store.proposals.values()
            if getattr(p, attr) == user_id
            and (status is None or p.status is status)
            and (offer_id is None or p.offer_id == offer_id)
        ]

    async def latest_between(self, offer_id: str, buyer_id: str) -> Proposal | None:
        found = [
            p for p in self.store.proposals.values()
            if p.offer_id == offer_id and p.buyer_id == buyer_id
        ]
        return max(found, key=lambda p: p.seq, default=None)

    async def counter(
        self,
        proposal: Proposal,
        amount_cents: int,
        message: str | None,
        awaiting: Party,
        expires_at: datetime,
        now: datetime,
    ) -> Proposal | None:
        proposal.amount_cents = amount_cents
        proposal.message = message
        proposal.counter_rounds += 1
        proposal.awaiting = awaiting
        proposal.expires_at = expires_at
        proposal.updated_at = now
        return proposal

    async def accept(
        self, proposal: Proposal, reserved_until: datetime, now: datetime
    ) -> tuple[Proposal, list[Proposal]]:
        proposal.status = ProposalStatus.ACEITA
        proposal.updated_at = now
        offer = self.offers.get(proposal.offer_id)
        self.offers.reserve(offer, proposal.buyer_id, proposal.cash_amount_cents, proposal.id)
        cancelled = [
            p for p in self.store.proposals.values()
            if p.offer_id == offer.id and p.status is ProposalStatus.PENDENTE
        ]
        for other in cancelled:
            other.status = ProposalStatus.CANCELADA
            other.updated_at = now
        return proposal, cancelled

    async def close(
        self, proposal: Proposal, status: ProposalStatus, now: datetime
    ) -> Proposal | None:
        proposal.status = status
        proposal.updated_at = now
        return proposal

    async def expire(self, now: datetime) -> tuple[list[Proposal], list[ExpiredReservation]]:
        # As reservas em memória vencem em `OfferService.expire_reservations`.
        expired = [
            p for p in self.store.proposals.values()
            if p.status is ProposalStatus.PENDENTE and p.expires_at <= now
        ]
        for p in expired:
            p.status = ProposalStatus.EXPIRADA
            p.updated_at = now
        return expired, []


def _uuid_or_none(value: str | None) -> uuid.UUID | None:
    try:
        return uuid.UUID(value) if value else None
    except ValueError:
        return None


COLUMNS = (
    "id, offer_id, buyer_id, seller_id, amount_cents, delivery_mode::text AS delivery_mode,"
    " safe_point_id, trade_description, trade_value_cents, message, status::text AS status,"
    " awaiting::text AS awaiting, counter_rounds, expires_at, created_at, updated_at"
)

# A proposta só muda se continua como foi lida.
UNCHANGED = (
    " WHERE id = $1 AND status = 'PENDENTE' AND awaiting::text = $2 AND counter_rounds = $3"
    " AND expires_at > $4"
)


def _proposal(row: asyncpg.Record) -> Proposal:
    return Proposal(
        id=str(row["id"]),
        # Número crescente para a paginação por cursor: o instante em microssegundos.
        seq=int(row["created_at"].timestamp() * 1_000_000),
        offer_id=str(row["offer_id"]),
        buyer_id=str(row["buyer_id"]),
        seller_id=str(row["seller_id"]),
        amount_cents=row["amount_cents"],
        delivery_mode=DeliveryMode(row["delivery_mode"]),
        trade_description=row["trade_description"],
        trade_value_cents=row["trade_value_cents"] or 0,
        safe_point_id=from_database_id(row["safe_point_id"]),
        message=row["message"],
        status=ProposalStatus(row["status"]),
        awaiting=Party(row["awaiting"]),
        counter_rounds=row["counter_rounds"],
        expires_at=row["expires_at"],
        created_at=row["created_at"],
        updated_at=row["updated_at"],
    )


def _unchanged_params(proposal: Proposal, now: datetime) -> tuple:
    return (uuid.UUID(proposal.id), proposal.awaiting.value, proposal.counter_rounds, now)


class PostgresProposalRepository:
    def __init__(self, pool: asyncpg.Pool) -> None:
        self.pool = pool

    async def offer(self, offer_id: str) -> Offer | None:
        key = _uuid_or_none(offer_id)
        if key is None:
            return None
        row = await self.pool.fetchrow(
            "SELECT id, seller_id, title, price_cents, min_price_cents, allows_proposals,"
            "       allows_trade, status::text AS status, reserved_for"
            "  FROM public.offers WHERE id = $1",
            key,
        )
        if row is None:
            return None
        status = row["status"]
        return Offer(
            id=str(row["id"]),
            seller_id=str(row["seller_id"]),
            title=row["title"],
            price_cents=row["price_cents"],
            min_price_cents=row["min_price_cents"],
            allows_proposals=row["allows_proposals"],
            allows_trade=row["allows_trade"],
            # Rascunho não existe na negociação: tratado como indisponível.
            status=OfferStatus(status) if status in OfferStatus.__members__
            else OfferStatus.REMOVIDA,
            reserved_for=str(row["reserved_for"]) if row["reserved_for"] else None,
        )

    async def create(self, data: NewProposal) -> Proposal | None:
        safe_point = to_database_id(data.safe_point_id)
        if data.safe_point_id and safe_point is None:
            raise ProblemError(422, "VALIDATION_ERROR", "Ponto seguro inválido.")
        offer, buyer = uuid.UUID(data.offer_id), user_uuid(data.buyer_id)
        async with self.pool.acquire() as conn, conn.transaction():
            await ensure_account(conn, buyer, data.buyer_email)
            status = await conn.fetchval(
                "SELECT status::text FROM public.offers WHERE id = $1 FOR SHARE", offer
            )
            if status != "ATIVA":
                raise _not_available()
            # Dois envios ao mesmo tempo esperam um pelo outro.
            await conn.execute(
                "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
                f"proposal:{offer}:{buyer}",
            )
            if await conn.fetchval(
                "SELECT 1 FROM public.proposals"
                " WHERE offer_id = $1 AND buyer_id = $2 AND status = 'PENDENTE'",
                offer,
                buyer,
            ):
                return None
            row = await conn.fetchrow(
                "INSERT INTO public.proposals (offer_id, buyer_id, seller_id, amount_cents,"
                " delivery_mode, safe_point_id, trade_description, trade_value_cents, message,"
                " expires_at, created_at, updated_at)"
                " VALUES ($1, $2, $3, $4, $5::text::public.delivery_mode, $6, $7, $8, $9, $10,"
                f"  $11, $11) RETURNING {COLUMNS}",
                offer,
                buyer,
                uuid.UUID(data.seller_id),
                data.amount_cents,
                data.delivery_mode.value,
                safe_point,
                data.trade_description,
                data.trade_value_cents,
                data.message,
                data.expires_at,
                data.created_at,
            )
        return _proposal(row)

    async def get(self, proposal_id: str) -> Proposal | None:
        key = _uuid_or_none(proposal_id)
        if key is None:
            return None
        row = await self.pool.fetchrow(
            f"SELECT {COLUMNS} FROM public.proposals WHERE id = $1", key
        )
        return _proposal(row) if row else None

    async def list_for(
        self, user_id: str, role: Party, status: ProposalStatus | None, offer_id: str | None
    ) -> list[Proposal]:
        user, offer = _uuid_or_none(user_id), _uuid_or_none(offer_id)
        if user is None or (offer_id and offer is None):
            return []
        column = "seller_id" if role is Party.VENDEDOR else "buyer_id"
        rows = await self.pool.fetch(
            f"SELECT {COLUMNS} FROM public.proposals WHERE {column} = $1"
            " AND ($2::text IS NULL OR status::text = $2)"
            " AND ($3::uuid IS NULL OR offer_id = $3)",
            user,
            status.value if status else None,
            offer,
        )
        return [_proposal(r) for r in rows]

    async def latest_between(self, offer_id: str, buyer_id: str) -> Proposal | None:
        offer, buyer = _uuid_or_none(offer_id), _uuid_or_none(buyer_id)
        if offer is None or buyer is None:
            return None
        row = await self.pool.fetchrow(
            f"SELECT {COLUMNS} FROM public.proposals WHERE offer_id = $1 AND buyer_id = $2"
            " ORDER BY created_at DESC LIMIT 1",
            offer,
            buyer,
        )
        return _proposal(row) if row else None

    async def counter(
        self,
        proposal: Proposal,
        amount_cents: int,
        message: str | None,
        awaiting: Party,
        expires_at: datetime,
        now: datetime,
    ) -> Proposal | None:
        row = await self.pool.fetchrow(
            "UPDATE public.proposals SET amount_cents = $5, message = $6,"
            " counter_rounds = counter_rounds + 1,"
            " awaiting = $7::text::public.proposal_awaiting, expires_at = $8, updated_at = $4"
            f" {UNCHANGED} RETURNING {COLUMNS}",
            *_unchanged_params(proposal, now),
            amount_cents,
            message,
            awaiting.value,
            expires_at,
        )
        return _proposal(row) if row else None

    async def accept(
        self, proposal: Proposal, reserved_until: datetime, now: datetime
    ) -> tuple[Proposal, list[Proposal]]:
        offer = uuid.UUID(proposal.offer_id)
        async with self.pool.acquire() as conn, conn.transaction():
            # O anúncio é travado primeiro: só uma proposta dele pode ser aceita.
            current = await conn.fetchrow(
                "SELECT status::text AS status, seller_id FROM public.offers"
                " WHERE id = $1 FOR UPDATE",
                offer,
            )
            if (
                current is None
                or current["status"] != "ATIVA"
                or str(current["seller_id"]) != proposal.seller_id
            ):
                raise _not_available()
            row = await conn.fetchrow(
                "UPDATE public.proposals SET status = 'ACEITA', updated_at = $4"
                f" {UNCHANGED} RETURNING {COLUMNS}",
                *_unchanged_params(proposal, now),
            )
            if row is None:
                raise _not_pending()
            accepted = _proposal(row)
            await conn.execute(
                "UPDATE public.offers SET status = 'RESERVADA', reserved_for = $2,"
                " reserved_amount_cents = $3, reserved_until = $4, reserved_proposal_id = $5,"
                " updated_at = $6 WHERE id = $1",
                offer,
                uuid.UUID(accepted.buyer_id),
                accepted.cash_amount_cents,
                reserved_until,
                uuid.UUID(accepted.id),
                now,
            )
            cancelled = await conn.fetch(
                "UPDATE public.proposals SET status = 'CANCELADA', updated_at = $2"
                f" WHERE offer_id = $1 AND status = 'PENDENTE' RETURNING {COLUMNS}",
                offer,
                now,
            )
        return accepted, [_proposal(r) for r in cancelled]

    async def close(
        self, proposal: Proposal, status: ProposalStatus, now: datetime
    ) -> Proposal | None:
        row = await self.pool.fetchrow(
            "UPDATE public.proposals SET status = $5::text::public.proposal_status,"
            f" updated_at = $4 {UNCHANGED} RETURNING {COLUMNS}",
            *_unchanged_params(proposal, now),
            status.value,
        )
        return _proposal(row) if row else None

    async def expire(self, now: datetime) -> tuple[list[Proposal], list[ExpiredReservation]]:
        async with self.pool.acquire() as conn, conn.transaction():
            expired = await conn.fetch(
                "UPDATE public.proposals SET status = 'EXPIRADA', updated_at = $1"
                f" WHERE status = 'PENDENTE' AND expires_at <= $1 RETURNING {COLUMNS}",
                now,
            )
            # Reserva paga tem `reserved_until` vazio e pedido aberto: não é tocada.
            due = await conn.fetch(
                "SELECT o.id, o.seller_id, o.title, o.reserved_for, o.reserved_proposal_id"
                "  FROM public.offers o"
                " WHERE o.status = 'RESERVADA' AND o.reserved_until <= $1"
                "   AND NOT EXISTS (SELECT 1 FROM escrow.orders p WHERE p.offer_id = o.id"
                "                    AND p.status NOT IN ('CANCELLED', 'REFUNDED'))"
                "   FOR UPDATE OF o SKIP LOCKED",
                now,
            )
            if due:
                await conn.execute(
                    "UPDATE public.offers SET status = 'ATIVA', reserved_for = NULL,"
                    " reserved_amount_cents = NULL, reserved_until = NULL,"
                    " reserved_proposal_id = NULL, updated_at = $2 WHERE id = ANY($1::uuid[])",
                    [r["id"] for r in due],
                    now,
                )
                await conn.execute(
                    "UPDATE public.proposals SET status = 'EXPIRADA', updated_at = $2"
                    " WHERE id = ANY($1::uuid[]) AND status = 'ACEITA'",
                    [r["reserved_proposal_id"] for r in due if r["reserved_proposal_id"]],
                    now,
                )
        released = [
            ExpiredReservation(
                str(r["id"]),
                str(r["seller_id"]),
                r["title"],
                str(r["reserved_for"]) if r["reserved_for"] else None,
            )
            for r in due
        ]
        return [_proposal(r) for r in expired], released
