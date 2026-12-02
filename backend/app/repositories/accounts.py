"""Dados da conta que ficam no banco Core: CPF (só o HMAC), perfil e situação.

As linhas de `users`, `profiles` e `wallets` nascem pelo gatilho da migration 0010 quando a
conta é criada no Supabase Auth.
"""

import json
import logging
import uuid
from dataclasses import dataclass
from datetime import datetime
from typing import Protocol

import asyncpg

logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class AccountProfile:
    display_name: str
    avatar_url: str | None
    status: str  # ACTIVE, SUSPENDED, PENDING_DELETION ou DELETED
    effective_at: datetime | None = None  # fim da carência, só em PENDING_DELETION


class DuplicateAccount(Exception):
    """O CPF já pertence a outra conta."""


class AccountRepository(Protocol):
    async def taken(self, email: str, cpf_hash: str) -> bool: ...

    async def email_for_cpf(self, cpf_hash: str) -> str | None: ...

    async def complete_signup(self, user_id: str, cpf_hash: str, display_name: str) -> None: ...

    async def profile(self, user_id: str) -> AccountProfile | None: ...

    async def reactivate(self, user_id: str) -> bool:
        """Cancela a exclusão pedida, se a conta ainda está na carência. `False` se não está."""

    async def log_access(
        self, user_id: str, correlation_id: str, event: str = "LOGIN_SUCCESS"
    ) -> None: ...


class InMemoryAccountRepository:
    """Para testes: o e-mail é registrado junto do CPF por quem simula o Supabase Auth."""

    def __init__(self) -> None:
        self.emails: dict[str, str] = {}  # user_id -> e-mail
        self.cpfs: dict[str, str] = {}  # cpf_hash -> user_id
        self.profiles: dict[str, AccountProfile] = {}
        self.accesses: list[str] = []

    async def taken(self, email: str, cpf_hash: str) -> bool:
        return cpf_hash in self.cpfs or email in self.emails.values()

    async def email_for_cpf(self, cpf_hash: str) -> str | None:
        return self.emails.get(self.cpfs.get(cpf_hash, ""))

    async def complete_signup(self, user_id: str, cpf_hash: str, display_name: str) -> None:
        if cpf_hash in self.cpfs:
            raise DuplicateAccount
        self.cpfs[cpf_hash] = user_id
        self.profiles[user_id] = AccountProfile(display_name, None, "ACTIVE")

    async def profile(self, user_id: str) -> AccountProfile | None:
        return self.profiles.get(user_id)

    async def reactivate(self, user_id: str) -> bool:
        profile = self.profiles.get(user_id)
        if profile is None or profile.status != "PENDING_DELETION":
            return False
        self.profiles[user_id] = AccountProfile(profile.display_name, profile.avatar_url, "ACTIVE")
        return True

    async def log_access(
        self, user_id: str, correlation_id: str, event: str = "LOGIN_SUCCESS"
    ) -> None:
        self.accesses.append(user_id)


class PostgresAccountRepository:
    def __init__(self, pool: asyncpg.Pool) -> None:
        self.pool = pool

    async def taken(self, email: str, cpf_hash: str) -> bool:
        return await self.pool.fetchval(
            "SELECT EXISTS (SELECT 1 FROM public.users"
            " WHERE lower(email) = lower($1) OR cpf_hash = $2)",
            email,
            cpf_hash,
        )

    async def email_for_cpf(self, cpf_hash: str) -> str | None:
        return await self.pool.fetchval(
            "SELECT email FROM public.users WHERE cpf_hash = $1", cpf_hash
        )

    async def complete_signup(self, user_id: str, cpf_hash: str, display_name: str) -> None:
        key = uuid.UUID(user_id)
        try:
            async with self.pool.acquire() as conn, conn.transaction():
                updated = await conn.fetchval(
                    "UPDATE public.users SET cpf_hash = $2, updated_at = now()"
                    " WHERE id = $1 RETURNING id",
                    key,
                    cpf_hash,
                )
                if updated is None:
                    raise RuntimeError("Conta criada no Auth sem linha em public.users (0010).")
                await conn.execute(
                    "INSERT INTO public.profiles (user_id, display_name) VALUES ($1, $2)"
                    " ON CONFLICT (user_id) DO UPDATE SET display_name = EXCLUDED.display_name,"
                    " updated_at = now()",
                    key,
                    display_name,
                )
        except asyncpg.UniqueViolationError as exc:
            raise DuplicateAccount from exc

    async def profile(self, user_id: str) -> AccountProfile | None:
        row = await self.pool.fetchrow(
            "SELECT u.status::text AS status, u.email, u.grace_period_until,"
            "       p.display_name, p.avatar_path"
            "  FROM public.users u LEFT JOIN public.profiles p ON p.user_id = u.id"
            " WHERE u.id = $1",
            uuid.UUID(user_id),
        )
        if row is None:
            return None
        # `avatar_path` é um caminho no Storage; ainda não há upload de foto de perfil.
        name = row["display_name"] or row["email"].split("@")[0]
        return AccountProfile(name, None, row["status"], row["grace_period_until"])

    async def reactivate(self, user_id: str) -> bool:
        key = uuid.UUID(user_id)
        async with self.pool.acquire() as conn, conn.transaction():
            # Só dentro da carência: depois dela a conta é anonimizada (30 dias, LGPD).
            done = await conn.fetchval(
                "UPDATE public.users SET status = 'ACTIVE', deletion_requested_at = NULL,"
                " grace_period_until = NULL, updated_at = now()"
                " WHERE id = $1 AND status = 'PENDING_DELETION'"
                "   AND (grace_period_until IS NULL OR grace_period_until > now())"
                " RETURNING id",
                key,
            )
            if done is None:
                return False
            await conn.execute(
                "UPDATE public.account_deletion_requests SET status = 'CANCELADA_POR_LOGIN'"
                " WHERE user_id = $1 AND status = 'EM_CARENCIA'",
                key,
            )
        return True

    async def log_access(
        self, user_id: str, correlation_id: str, event: str = "LOGIN_SUCCESS"
    ) -> None:
        """Registra o acesso na trilha de auditoria (STY002-RN07). Falha não impede o login."""
        try:
            await self.pool.execute(
                "SELECT private.audit_log('SYSTEM', $4, $1, $2, $3::jsonb)",
                uuid.UUID(user_id),
                correlation_id,
                json.dumps({"origin": "api"}),
                event,
            )
        except asyncpg.PostgresError as exc:
            logger.warning("Não foi possível registrar o acesso: %s", type(exc).__name__)
