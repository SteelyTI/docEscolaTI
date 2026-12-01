"""Conexão com o PostgreSQL do Supabase (banco Core) via asyncpg."""

import asyncpg


def normalize_dsn(url: str) -> str:
    """Aceita também a forma `postgresql+asyncpg://` do `.env.example` da raiz."""
    return url.strip().replace("postgresql+asyncpg://", "postgresql://", 1)


async def create_pool(url: str, *, max_size: int) -> asyncpg.Pool:
    # `statement_cache_size=0`: o pooler do Supabase em modo transaction (porta 6543) não
    # mantém prepared statements entre transações.
    return await asyncpg.create_pool(
        normalize_dsn(url),
        min_size=1,
        max_size=max_size,
        statement_cache_size=0,
        command_timeout=15,
    )


async def check(pool: asyncpg.Pool) -> str:
    """Usado pelo `GET /health`: `up` ou `down`, sem expor o erro ao cliente."""
    try:
        await pool.fetchval("SELECT 1", timeout=5)
    except (OSError, TimeoutError, asyncpg.PostgresError, asyncpg.InterfaceError):
        return "down"
    return "up"
