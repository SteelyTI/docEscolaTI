"""Conversas e mensagens: em memória (sem `DATABASE_URL`) ou em `chat_threads`/`chat_messages`."""

import uuid
from collections.abc import Sequence
from datetime import datetime
from typing import Protocol

import asyncpg

from app.domain.models import ChatMessage, ChatThread
from app.domain.store import MemoryStore
from app.repositories.users import ensure_account, user_uuid


class ChatRepository(Protocol):
    async def find(self, offer_id: str, buyer_id: str) -> ChatThread | None: ...

    async def create(
        self, offer_id: str, buyer_id: str, buyer_email: str | None, seller_id: str, now: datetime
    ) -> tuple[ChatThread, bool]:
        """Devolve a conversa e se ela foi criada agora (uma por oferta e comprador)."""

    async def get(self, chat_id: str) -> ChatThread | None: ...

    async def list_for(self, user_id: str) -> list[ChatThread]: ...

    async def messages(self, chat_id: str) -> list[ChatMessage]:
        """Da mais antiga para a mais nova."""

    async def add_message(
        self, thread: ChatThread, sender_id: str, content: str, now: datetime
    ) -> ChatMessage: ...

    async def mark_read(self, messages: Sequence[ChatMessage], now: datetime) -> None: ...


class InMemoryChatRepository:
    def __init__(self, store: MemoryStore) -> None:
        self.store = store

    async def find(self, offer_id: str, buyer_id: str) -> ChatThread | None:
        return next(
            (
                t
                for t in self.store.threads.values()
                if t.offer_id == offer_id and t.buyer_id == buyer_id
            ),
            None,
        )

    async def create(
        self, offer_id: str, buyer_id: str, buyer_email: str | None, seller_id: str, now: datetime
    ) -> tuple[ChatThread, bool]:
        thread = ChatThread(
            id=self.store.new_id(),
            seq=self.store.next_seq(),
            offer_id=offer_id,
            buyer_id=buyer_id,
            seller_id=seller_id,
            created_at=now,
            updated_at=now,
        )
        self.store.threads[thread.id] = thread
        return thread, True

    async def get(self, chat_id: str) -> ChatThread | None:
        return self.store.threads.get(chat_id)

    async def list_for(self, user_id: str) -> list[ChatThread]:
        return [
            t for t in self.store.threads.values() if user_id in (t.buyer_id, t.seller_id)
        ]

    async def messages(self, chat_id: str) -> list[ChatMessage]:
        return [m for m in self.store.messages if m.thread_id == chat_id]

    async def add_message(
        self, thread: ChatThread, sender_id: str, content: str, now: datetime
    ) -> ChatMessage:
        message = ChatMessage(
            id=self.store.new_id(),
            seq=self.store.next_seq(),
            thread_id=thread.id,
            sender_id=sender_id,
            content=content,
            created_at=now,
        )
        self.store.messages.append(message)
        thread.updated_at = now
        return message

    async def mark_read(self, messages: Sequence[ChatMessage], now: datetime) -> None:
        for message in messages:
            message.read_at = now


def _sequence(moment: datetime) -> int:
    """Número crescente para a paginação por cursor: o instante em microssegundos."""
    return int(moment.timestamp() * 1_000_000)


def _uuid_or_none(value: str) -> uuid.UUID | None:
    try:
        return uuid.UUID(value)
    except ValueError:
        return None


def _thread(row: asyncpg.Record) -> ChatThread:
    return ChatThread(
        id=str(row["id"]),
        seq=_sequence(row["created_at"]),
        offer_id=str(row["offer_id"]),
        buyer_id=str(row["buyer_id"]),
        seller_id=str(row["seller_id"]),
        created_at=row["created_at"],
        updated_at=row["updated_at"],
    )


THREAD = "SELECT id, offer_id, buyer_id, seller_id, created_at, updated_at FROM public.chat_threads"


class PostgresChatRepository:
    def __init__(self, pool: asyncpg.Pool) -> None:
        self.pool = pool

    async def find(self, offer_id: str, buyer_id: str) -> ChatThread | None:
        offer, buyer = _uuid_or_none(offer_id), _uuid_or_none(buyer_id)
        if offer is None or buyer is None:
            return None
        row = await self.pool.fetchrow(
            f"{THREAD} WHERE offer_id = $1 AND buyer_id = $2", offer, buyer
        )
        return _thread(row) if row else None

    async def create(
        self, offer_id: str, buyer_id: str, buyer_email: str | None, seller_id: str, now: datetime
    ) -> tuple[ChatThread, bool]:
        buyer = user_uuid(buyer_id)
        offer, seller = uuid.UUID(offer_id), uuid.UUID(seller_id)
        async with self.pool.acquire() as conn, conn.transaction():
            await ensure_account(conn, buyer, buyer_email)
            created = await conn.fetchval(
                "INSERT INTO public.chat_threads (offer_id, buyer_id, seller_id)"
                " VALUES ($1, $2, $3) ON CONFLICT (offer_id, buyer_id) DO NOTHING RETURNING id",
                offer,
                buyer,
                seller,
            )
            row = await conn.fetchrow(
                f"{THREAD} WHERE offer_id = $1 AND buyer_id = $2", offer, buyer
            )
        return _thread(row), created is not None

    async def get(self, chat_id: str) -> ChatThread | None:
        key = _uuid_or_none(chat_id)
        if key is None:
            return None
        row = await self.pool.fetchrow(f"{THREAD} WHERE id = $1", key)
        return _thread(row) if row else None

    async def list_for(self, user_id: str) -> list[ChatThread]:
        user = _uuid_or_none(user_id)
        if user is None:
            return []
        rows = await self.pool.fetch(f"{THREAD} WHERE buyer_id = $1 OR seller_id = $1", user)
        return [_thread(r) for r in rows]

    @staticmethod
    def _message(row: asyncpg.Record) -> ChatMessage:
        return ChatMessage(
            id=str(row["id"]),
            seq=_sequence(row["created_at"]),
            thread_id=str(row["thread_id"]),
            sender_id=str(row["sender_id"]),
            content=row["sanitized_content"],
            created_at=row["created_at"],
            read_at=row["read_at"],
        )

    async def messages(self, chat_id: str) -> list[ChatMessage]:
        rows = await self.pool.fetch(
            "SELECT id, thread_id, sender_id, sanitized_content, created_at, read_at"
            "  FROM public.chat_messages WHERE thread_id = $1 AND NOT is_deleted"
            " ORDER BY created_at, id",
            uuid.UUID(chat_id),
        )
        return [self._message(r) for r in rows]

    async def add_message(
        self, thread: ChatThread, sender_id: str, content: str, now: datetime
    ) -> ChatMessage:
        key = uuid.UUID(thread.id)
        async with self.pool.acquire() as conn, conn.transaction():
            # `clock_timestamp`: duas mensagens na mesma transação não podem empatar na ordem.
            row = await conn.fetchrow(
                "INSERT INTO public.chat_messages"
                " (thread_id, sender_id, sanitized_content, created_at)"
                " VALUES ($1, $2, $3, clock_timestamp())"
                " RETURNING id, thread_id, sender_id, sanitized_content, created_at,"
                " read_at",
                key,
                user_uuid(sender_id),
                content,
            )
            await conn.execute(
                "UPDATE public.chat_threads SET updated_at = $2 WHERE id = $1",
                key,
                row["created_at"],
            )
        thread.updated_at = row["created_at"]
        return self._message(row)

    async def mark_read(self, messages: Sequence[ChatMessage], now: datetime) -> None:
        if not messages:
            return
        await self.pool.execute(
            "UPDATE public.chat_messages SET read_at = $2"
            " WHERE id = ANY($1::uuid[]) AND read_at IS NULL",
            [uuid.UUID(m.id) for m in messages],
            now,
        )
        for message in messages:
            message.read_at = now
