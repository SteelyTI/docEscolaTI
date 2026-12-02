"""Contador de falhas de login em `public.auth_login_attempts` (ADR-21).

Uma linha por conta. As falhas valem dentro de uma janela de 15 minutos; o bloqueio tem prazo.
"""

import asyncpg

WINDOW = "interval '15 minutes'"


class PostgresLoginAttemptStore:
    def __init__(self, pool: asyncpg.Pool) -> None:
        self.pool = pool

    async def failures(self, identifier: str) -> int:
        total = await self.pool.fetchval(
            "SELECT max(failures) FROM public.auth_login_attempts"
            f" WHERE email = $1 AND updated_at > now() - {WINDOW}",
            identifier,
        )
        return total or 0

    async def register_failure(self, identifier: str, origin: str = "") -> int:
        async with self.pool.acquire() as conn, conn.transaction():
            # A tabela não tem chave única por e-mail: a trava evita duas linhas para a conta.
            await conn.execute("SELECT pg_advisory_xact_lock(hashtext($1))", identifier)
            total = await conn.fetchval(
                "UPDATE public.auth_login_attempts"
                f"   SET failures = CASE WHEN updated_at > now() - {WINDOW}"
                "                       THEN failures + 1 ELSE 1 END,"
                "       ip_hash = $2, updated_at = now()"
                " WHERE email = $1 RETURNING failures",
                identifier,
                origin,
            )
            if total is None:
                total = await conn.fetchval(
                    "INSERT INTO public.auth_login_attempts (email, ip_hash, failures)"
                    " VALUES ($1, $2, 1) RETURNING failures",
                    identifier,
                    origin,
                )
        return total

    async def reset(self, identifier: str) -> None:
        await self.pool.execute(
            "DELETE FROM public.auth_login_attempts WHERE email = $1", identifier
        )

    async def blocked_seconds(self, identifier: str) -> int:
        seconds = await self.pool.fetchval(
            "SELECT ceil(extract(epoch FROM max(blocked_until) - now()))::int"
            "  FROM public.auth_login_attempts WHERE email = $1 AND blocked_until > now()",
            identifier,
        )
        return seconds or 0

    async def block(self, identifier: str, seconds: int) -> None:
        await self.pool.execute(
            "UPDATE public.auth_login_attempts"
            "   SET blocked_until = now() + make_interval(secs => $2), failures = 0,"
            "       updated_at = now()"
            " WHERE email = $1",
            identifier,
            float(seconds),
        )
