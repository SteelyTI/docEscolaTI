"""Notificações: em memória (sem `DATABASE_URL`) ou em `public.notifications`."""

import logging
import uuid
from datetime import datetime
from typing import Protocol

import asyncpg

from app.domain.models import Notification, NotificationCategory
from app.domain.store import MemoryStore

logger = logging.getLogger("steely.notifications")


class NotificationRepository(Protocol):
    def enqueue(self, notification: Notification) -> None:
        """Guarda o aviso sem esperar: quem chama pode ser um serviço síncrono."""

    async def flush(self) -> None:
        """Grava o que está na fila."""

    async def list_for(
        self, user_id: str, category: NotificationCategory | None
    ) -> list[Notification]: ...

    async def unread_count(self, user_id: str) -> int: ...

    async def mark_read(
        self, user_id: str, notification_id: str, now: datetime
    ) -> Notification | None:
        """`None` se o aviso não existe ou é de outra pessoa."""

    async def mark_all_read(self, user_id: str, now: datetime) -> int: ...


class InMemoryNotificationRepository:
    def __init__(self, store: MemoryStore) -> None:
        self.store = store

    def enqueue(self, notification: Notification) -> None:
        self.store.notifications.append(notification)

    async def flush(self) -> None:
        return None

    async def list_for(
        self, user_id: str, category: NotificationCategory | None
    ) -> list[Notification]:
        return [
            n
            for n in self.store.notifications
            if n.user_id == user_id and (category is None or n.category == category)
        ]

    async def unread_count(self, user_id: str) -> int:
        return sum(1 for n in await self.list_for(user_id, None) if n.read_at is None)

    async def mark_read(
        self, user_id: str, notification_id: str, now: datetime
    ) -> Notification | None:
        for n in await self.list_for(user_id, None):
            if n.id == notification_id:
                n.read_at = n.read_at or now
                return n
        return None

    async def mark_all_read(self, user_id: str, now: datetime) -> int:
        unread = [n for n in await self.list_for(user_id, None) if n.read_at is None]
        for n in unread:
            n.read_at = now
        return len(unread)


def _uuid_or_none(value: str | None) -> uuid.UUID | None:
    try:
        return uuid.UUID(value) if value else None
    except ValueError:
        return None


def _notification(row: asyncpg.Record) -> Notification:
    reference_id = row["reference_id"]
    return Notification(
        id=str(row["id"]),
        # Número crescente para a paginação por cursor: o instante em microssegundos.
        seq=int(row["created_at"].timestamp() * 1_000_000),
        user_id=str(row["user_id"]),
        category=NotificationCategory(row["category"]),
        type=row["type"],
        title=row["title"],
        body=row["body"],
        created_at=row["created_at"],
        reference_type=row["reference_type"],
        reference_id=str(reference_id) if reference_id else None,
        read_at=row["read_at"],
    )


COLUMNS = (
    "id, user_id, category::text AS category, type, title, body, reference_type, reference_id,"
    " read_at, created_at"
)


class PostgresNotificationRepository:
    def __init__(self, pool: asyncpg.Pool) -> None:
        self.pool = pool
        self._pending: list[Notification] = []

    def enqueue(self, notification: Notification) -> None:
        self._pending.append(notification)

    async def flush(self) -> None:
        """Um aviso que não grava vai para o log e não derruba a ação que o gerou."""
        pending, self._pending = self._pending, []
        for item in pending:
            user = _uuid_or_none(item.user_id)
            if user is None:
                continue
            try:
                # Destinatário sem conta no banco é ignorado.
                await self.pool.execute(
                    "INSERT INTO public.notifications"
                    " (id, user_id, category, type, title, body, reference_type, reference_id,"
                    "  created_at)"
                    " SELECT $1, u.id, $3::text::public.notification_category, $4, $5, $6, $7,"
                    "        $8, $9"
                    "   FROM public.users u WHERE u.id = $2",
                    uuid.UUID(item.id),
                    user,
                    item.category.value,
                    item.type,
                    item.title[:160],
                    item.body,
                    item.reference_type,
                    _uuid_or_none(item.reference_id),
                    item.created_at,
                )
            except (asyncpg.PostgresError, asyncpg.InterfaceError, OSError):
                logger.exception("Notificação %s não foi gravada.", item.type)

    async def list_for(
        self, user_id: str, category: NotificationCategory | None
    ) -> list[Notification]:
        user = _uuid_or_none(user_id)
        if user is None:
            return []
        rows = await self.pool.fetch(
            f"SELECT {COLUMNS} FROM public.notifications"
            " WHERE user_id = $1 AND ($2::text IS NULL OR category::text = $2)",
            user,
            category.value if category else None,
        )
        return [_notification(r) for r in rows]

    async def unread_count(self, user_id: str) -> int:
        user = _uuid_or_none(user_id)
        if user is None:
            return 0
        return await self.pool.fetchval(
            "SELECT count(*) FROM public.notifications WHERE user_id = $1 AND read_at IS NULL",
            user,
        )

    async def mark_read(
        self, user_id: str, notification_id: str, now: datetime
    ) -> Notification | None:
        user, key = _uuid_or_none(user_id), _uuid_or_none(notification_id)
        if user is None or key is None:
            return None
        row = await self.pool.fetchrow(
            "UPDATE public.notifications SET read_at = COALESCE(read_at, $3)"
            f" WHERE id = $1 AND user_id = $2 RETURNING {COLUMNS}",
            key,
            user,
            now,
        )
        return _notification(row) if row else None

    async def mark_all_read(self, user_id: str, now: datetime) -> int:
        user = _uuid_or_none(user_id)
        if user is None:
            return 0
        return await self.pool.fetchval(
            "WITH done AS (UPDATE public.notifications SET read_at = $2"
            "  WHERE user_id = $1 AND read_at IS NULL RETURNING 1)"
            " SELECT count(*) FROM done",
            user,
            now,
        )
