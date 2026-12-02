"""Sessões, códigos de recuperação do 2FA e data da última troca de senha.

O Supabase Auth guarda as sessões (`auth.sessions`) e o fator TOTP (`auth.mfa_factors`). Os
códigos de recuperação são do Steely: só o hash fica em `private.user_2fa_recovery_codes`
(migration 0024) e cada código vale uma vez.
"""

import hashlib
import hmac
import logging
import secrets
import uuid
from dataclasses import dataclass
from datetime import datetime
from typing import Protocol

import asyncpg

logger = logging.getLogger(__name__)

RECOVERY_CODES = 8
_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"  # sem 0, O, 1, I


@dataclass(frozen=True)
class AuthSessionInfo:
    id: str
    user_agent: str
    created_at: datetime
    last_active_at: datetime


def new_recovery_codes() -> list[str]:
    """8 códigos `XXXXX-XXXXX`."""
    def part() -> str:
        return "".join(secrets.choice(_ALPHABET) for _ in range(5))

    return [f"{part()}-{part()}" for _ in range(RECOVERY_CODES)]


def hash_code(code: str, pepper: str) -> str:
    normalized = code.strip().upper().replace(" ", "")
    return hmac.new(pepper.encode() or b"2fa", normalized.encode(), hashlib.sha256).hexdigest()


class SecurityStore(Protocol):
    async def sessions(self, user_id: str) -> list[AuthSessionInfo]: ...

    async def delete_session(self, user_id: str, session_id: str) -> bool:
        """`False` se a sessão não existe ou não é desta pessoa."""

    async def password_changed_at(self, user_id: str) -> datetime | None: ...

    async def mark_password_changed(self, user_id: str, when: datetime) -> None: ...

    async def replace_recovery_codes(self, user_id: str, hashes: list[str]) -> None: ...

    async def use_recovery_code(self, user_id: str, code_hash: str) -> bool:
        """Gasta o código se ele existe e não foi usado. Atômico."""

    async def clear_recovery_codes(self, user_id: str) -> None: ...


class InMemorySecurityStore:
    def __init__(self) -> None:
        self.session_list: dict[str, list[AuthSessionInfo]] = {}
        self.changed: dict[str, datetime] = {}
        self.codes: dict[str, dict[str, bool]] = {}  # user -> hash -> usado

    async def sessions(self, user_id):
        return list(self.session_list.get(user_id, []))

    async def delete_session(self, user_id, session_id):
        found = self.session_list.get(user_id, [])
        kept = [s for s in found if s.id != session_id]
        self.session_list[user_id] = kept
        return len(kept) != len(found)

    async def password_changed_at(self, user_id):
        return self.changed.get(user_id)

    async def mark_password_changed(self, user_id, when):
        self.changed[user_id] = when

    async def replace_recovery_codes(self, user_id, hashes):
        self.codes[user_id] = dict.fromkeys(hashes, False)

    async def use_recovery_code(self, user_id, code_hash):
        mine = self.codes.get(user_id, {})
        if mine.get(code_hash) is False:
            mine[code_hash] = True
            return True
        return False

    async def clear_recovery_codes(self, user_id):
        self.codes.pop(user_id, None)


def _key(user_id: str) -> uuid.UUID | None:
    try:
        return uuid.UUID(user_id)
    except ValueError:
        return None


class PostgresSecurityStore:
    def __init__(self, pool: asyncpg.Pool) -> None:
        self.pool = pool

    async def sessions(self, user_id):
        key = _key(user_id)
        if key is None:
            return []
        rows = await self.pool.fetch(
            "SELECT id, COALESCE(user_agent, '') AS user_agent, created_at,"
            " COALESCE(refreshed_at, updated_at, created_at) AS last_active"
            "  FROM auth.sessions WHERE user_id = $1 AND (not_after IS NULL OR not_after > now())"
            " ORDER BY COALESCE(refreshed_at, updated_at, created_at) DESC",
            key,
        )
        return [
            AuthSessionInfo(str(r["id"]), r["user_agent"], r["created_at"], r["last_active"])
            for r in rows
        ]

    async def delete_session(self, user_id, session_id):
        key, sid = _key(user_id), _key(session_id)
        if key is None or sid is None:
            return False
        # Os refresh tokens da sessão caem junto (ON DELETE CASCADE do Supabase).
        done = await self.pool.execute(
            "DELETE FROM auth.sessions WHERE id = $1 AND user_id = $2", sid, key
        )
        return not done.endswith(" 0")

    async def password_changed_at(self, user_id):
        key = _key(user_id)
        if key is None:
            return None
        try:
            row = await self.pool.fetchrow(
                "SELECT raw_app_meta_data->>'password_changed_at' AS changed FROM auth.users"
                " WHERE id = $1", key,
            )
        except asyncpg.PostgresError:
            logger.warning("Sem acesso a auth.users: passwordChangedAt sai vazio.")
            return None
        return datetime.fromisoformat(row["changed"]) if row and row["changed"] else None

    async def mark_password_changed(self, user_id, when):
        key = _key(user_id)
        if key is None:
            return
        try:
            await self.pool.execute(
                "UPDATE auth.users SET raw_app_meta_data = COALESCE(raw_app_meta_data, '{}')"
                " || jsonb_build_object('password_changed_at', $2::text) WHERE id = $1",
                key, when.isoformat(),
            )
        except asyncpg.PostgresError:
            logger.warning("Sem acesso a auth.users: a troca de senha não foi datada.")

    async def replace_recovery_codes(self, user_id, hashes):
        key = _key(user_id)
        async with self.pool.acquire() as conn, conn.transaction():
            await conn.execute(
                "DELETE FROM private.user_2fa_recovery_codes WHERE user_id = $1", key
            )
            await conn.executemany(
                "INSERT INTO private.user_2fa_recovery_codes (user_id, code_hash)"
                " VALUES ($1, $2)",
                [(key, h) for h in hashes],
            )

    async def use_recovery_code(self, user_id, code_hash):
        key = _key(user_id)
        if key is None:
            return False
        row = await self.pool.fetchval(
            "UPDATE private.user_2fa_recovery_codes SET used_at = now()"
            " WHERE user_id = $1 AND code_hash = $2 AND used_at IS NULL RETURNING id",
            key, code_hash,
        )
        return row is not None

    async def clear_recovery_codes(self, user_id):
        key = _key(user_id)
        if key is not None:
            await self.pool.execute(
                "DELETE FROM private.user_2fa_recovery_codes WHERE user_id = $1", key
            )
