"""Avaliações pós-entrega (STY012): em memória ou em `public.user_reputation_reviews`.

Uma por pessoa e por pedido (índice único `reviewer_id, order_id`, migration 0024). Gravar a
avaliação e atualizar `profiles.reputation_avg` e `total_reviews` do avaliado acontece na mesma
transação.
"""

import uuid
from dataclasses import dataclass
from datetime import datetime
from typing import Protocol

import asyncpg

from app.core.errors import ProblemError


@dataclass(frozen=True)
class Review:
    id: str
    order_id: str
    reviewer_id: str
    reviewed_id: str
    rating: int
    tags: list[str]
    comment: str
    created_at: datetime


@dataclass(frozen=True)
class Reputation:
    average: float
    reviews: int


def already_exists() -> ProblemError:
    return ProblemError(409, "REVIEW_ALREADY_EXISTS", "Você já avaliou este pedido.")


class ReviewRepository(Protocol):
    async def mine(self, order_id: str, reviewer_id: str) -> Review | None: ...

    async def add(
        self, *, order_id: str, offer_id: str, reviewer_id: str, reviewed_id: str, rating: int,
        tags: list[str], comment: str, now: datetime,
    ) -> tuple[Review, Reputation]:
        """Grava e devolve a nova reputação de quem foi avaliado.
        409 `REVIEW_ALREADY_EXISTS` se esta pessoa já avaliou este pedido."""


class InMemoryReviewRepository:
    def __init__(self) -> None:
        self._items: list[Review] = []

    async def mine(self, order_id: str, reviewer_id: str) -> Review | None:
        return next(
            (r for r in self._items if r.order_id == order_id and r.reviewer_id == reviewer_id),
            None,
        )

    async def add(
        self, *, order_id, offer_id, reviewer_id, reviewed_id, rating, tags, comment, now
    ) -> tuple[Review, Reputation]:
        if await self.mine(order_id, reviewer_id):
            raise already_exists()
        review = Review(
            str(uuid.uuid4()), order_id, reviewer_id, reviewed_id, rating, tags, comment, now
        )
        self._items.append(review)
        received = [r.rating for r in self._items if r.reviewed_id == reviewed_id]
        return review, Reputation(round(sum(received) / len(received), 2), len(received))


_COLUMNS = (
    "id, order_id, reviewer_id, reviewed_id, rating, tags, COALESCE(comment, '') AS comment,"
    " created_at"
)


def _review(row: asyncpg.Record) -> Review:
    return Review(
        str(row["id"]), str(row["order_id"]), str(row["reviewer_id"]), str(row["reviewed_id"]),
        row["rating"], list(row["tags"]), row["comment"], row["created_at"],
    )


def _uuid(value: str) -> uuid.UUID:
    try:
        return uuid.UUID(value)
    except ValueError as exc:
        raise ProblemError(404, "NOT_FOUND", "Pedido não encontrado.") from exc


class PostgresReviewRepository:
    def __init__(self, pool: asyncpg.Pool) -> None:
        self.pool = pool

    async def mine(self, order_id: str, reviewer_id: str) -> Review | None:
        row = await self.pool.fetchrow(
            f"SELECT {_COLUMNS} FROM public.user_reputation_reviews"
            " WHERE order_id = $1 AND reviewer_id = $2",
            _uuid(order_id), _uuid(reviewer_id),
        )
        return _review(row) if row else None

    async def add(
        self, *, order_id, offer_id, reviewer_id, reviewed_id, rating, tags, comment, now
    ) -> tuple[Review, Reputation]:
        reviewed = _uuid(reviewed_id)
        async with self.pool.acquire() as conn, conn.transaction():
            row = await conn.fetchrow(
                "INSERT INTO public.user_reputation_reviews (reviewer_id, reviewed_id,"
                " reference_offer_id, order_id, rating, tags, comment, created_at)"
                " VALUES ($1, $2, $3, $4, $5, $6, $7, $8)"
                " ON CONFLICT (reviewer_id, order_id) WHERE order_id IS NOT NULL DO NOTHING"
                f" RETURNING {_COLUMNS}",
                _uuid(reviewer_id), reviewed, _uuid(offer_id), _uuid(order_id), rating, tags,
                comment or None, now,
            )
            if row is None:
                raise already_exists()
            stats = await conn.fetchrow(
                "SELECT round(avg(rating)::numeric, 2) AS average, count(*) AS total"
                "  FROM public.user_reputation_reviews WHERE reviewed_id = $1",
                reviewed,
            )
            await conn.execute(
                "UPDATE public.profiles SET reputation_avg = $2, total_reviews = $3,"
                " updated_at = now() WHERE user_id = $1",
                reviewed, stats["average"], stats["total"],
            )
        return _review(row), Reputation(float(stats["average"]), stats["total"])
