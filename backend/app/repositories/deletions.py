"""Pedido de exclusão de conta (LGPD, ADR-07): carência de 30 dias e anonimização depois.

Com banco, as regras de bloqueio (pedido em andamento, leilão aberto, saldo de moedas) e a
gravação ficam em `private.request_account_deletion` (migration 0004). A anonimização depois
dos 30 dias é do job `private.sweep_lgpd_anonymization_30d` (pg_cron); a API não a executa.
"""

import re
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Protocol

import asyncpg

from app.core.errors import ProblemError

GRACE_DAYS = 30

BLOCKS = {
    "ACTIVE_ORDER_OR_ESCROW_BLOCKS_DELETION": (
        "Há um pedido em andamento, em custódia ou em disputa. Conclua antes de excluir a conta."
    ),
    "ACTIVE_AUCTION_BLOCKS_DELETION": (
        "Você lidera um leilão em aberto. Aguarde o fim do leilão para excluir a conta."
    ),
    "NON_ZERO_COIN_BALANCE_BLOCKS_DELETION": (
        "Ainda há saldo de moedas. Use ou doe o saldo antes de excluir a conta."
    ),
}


@dataclass(frozen=True)
class DeletionRequest:
    id: str
    user_id: str
    status: str  # EM_CARENCIA, CANCELADA_POR_LOGIN ou ANONIMIZADA
    requested_at: datetime
    effective_at: datetime


def blocked(code: str) -> ProblemError:
    return ProblemError(409, code, BLOCKS[code])


class DeletionRepository(Protocol):
    async def request(self, user_id: str) -> DeletionRequest:
        """Registra a carência. Pedir de novo não reinicia os 30 dias."""

    async def current(self, user_id: str) -> DeletionRequest | None:
        """O pedido mais recente, qualquer que seja o estado."""


class InMemoryDeletionRepository:
    """Sem banco não há pedidos nem saldos reais: `blocker` deixa o teste simular o bloqueio."""

    def __init__(self, now: Callable[[], datetime] = lambda: datetime.now(UTC)) -> None:
        self.now = now
        self.requests: dict[str, DeletionRequest] = {}
        self.blocker: Callable[[str], str | None] = lambda user_id: None

    async def request(self, user_id: str) -> DeletionRequest:
        existing = self.requests.get(user_id)
        if existing and existing.status == "EM_CARENCIA":
            return existing
        code = self.blocker(user_id)
        if code:
            raise blocked(code)
        now = self.now()
        created = DeletionRequest(
            id=f"del-{len(self.requests) + 1}", user_id=user_id, status="EM_CARENCIA",
            requested_at=now, effective_at=now + timedelta(days=GRACE_DAYS),
        )
        self.requests[user_id] = created
        return created

    async def current(self, user_id: str) -> DeletionRequest | None:
        return self.requests.get(user_id)


_COLUMNS = "id, user_id, status, requested_at, effective_at"
_BLOCK_CODE = re.compile(r"^409 (\w+)")


def _request(row: asyncpg.Record) -> DeletionRequest:
    return DeletionRequest(
        id=str(row["id"]), user_id=str(row["user_id"]), status=row["status"],
        requested_at=row["requested_at"], effective_at=row["effective_at"],
    )


class PostgresDeletionRepository:
    def __init__(self, pool: asyncpg.Pool) -> None:
        self.pool = pool

    async def request(self, user_id: str) -> DeletionRequest:
        async with self.pool.acquire() as conn, conn.transaction():
            # A função reinicia a carência a cada chamada; quem já está nela não deve perder dias.
            row = await conn.fetchrow(
                f"SELECT {_COLUMNS} FROM public.account_deletion_requests"
                " WHERE user_id = $1::uuid AND status = 'EM_CARENCIA'"
                "   AND EXISTS (SELECT 1 FROM public.users"
                "                WHERE id = $1::uuid AND status = 'PENDING_DELETION')"
                " FOR UPDATE",
                user_id,
            )
            if row is not None:
                return _request(row)
            try:
                await conn.fetchval("SELECT private.request_account_deletion($1::uuid)", user_id)
            except asyncpg.RaiseError as exc:
                match = _BLOCK_CODE.match(str(exc))
                if match and match.group(1) in BLOCKS:
                    raise blocked(match.group(1)) from exc
                raise
            row = await conn.fetchrow(
                f"SELECT {_COLUMNS} FROM public.account_deletion_requests WHERE user_id = $1::uuid",
                user_id,
            )
        return _request(row)

    async def current(self, user_id: str) -> DeletionRequest | None:
        row = await self.pool.fetchrow(
            f"SELECT {_COLUMNS} FROM public.account_deletion_requests WHERE user_id = $1::uuid",
            user_id,
        )
        return _request(row) if row else None
