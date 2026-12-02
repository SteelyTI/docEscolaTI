"""Confere o pedido de exclusão de conta contra o banco real, sem deixar nada gravado.

Tudo roda numa transação que é desfeita no fim (a conta de teste é criada em auth.users e o
gatilho da migration 0010 cria `users`, `profiles` e carteiras). Uso, dentro de `backend/`:

    python scripts/check_exclusao.py
"""

import asyncio
import pathlib
import sys
import uuid
from contextlib import asynccontextmanager

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent))

import asyncpg

from app.core.config import Settings
from app.core.database import normalize_dsn
from app.core.errors import ProblemError
from app.repositories.deletions import PostgresDeletionRepository


class _OneConnection:
    """Faz o repositório usar a conexão da transação que será desfeita."""

    def __init__(self, conn: asyncpg.Connection) -> None:
        self.conn = conn

    @asynccontextmanager
    async def acquire(self):
        yield self.conn

    async def fetchrow(self, *args):
        return await self.conn.fetchrow(*args)


def check(ok: bool, label: str) -> None:
    print(("OK    " if ok else "FALHOU"), label)
    if not ok:
        raise SystemExit(1)


async def main() -> None:
    url = Settings().database_url
    url = url.get_secret_value() if hasattr(url, "get_secret_value") else url
    conn = await asyncpg.connect(normalize_dsn(str(url)), statement_cache_size=0)
    outer = conn.transaction()
    await outer.start()
    try:
        uid = uuid.uuid4()
        await conn.execute(
            "INSERT INTO auth.users (id, instance_id, aud, role, email, raw_user_meta_data,"
            " created_at, updated_at) VALUES ($1, '00000000-0000-0000-0000-000000000000',"
            " 'authenticated', 'authenticated', $2, '{}'::jsonb, now(), now())",
            uid, f"exclusao-{uid.hex[:8]}@steely.test",
        )
        repo = PostgresDeletionRepository(_OneConnection(conn))
        user = str(uid)

        check(await repo.current(user) is None, "sem pedido antes de pedir")

        await conn.execute(
            "UPDATE public.wallets SET available_balance = 5 WHERE user_id = $1", uid
        )
        try:
            await repo.request(user)
            check(False, "saldo de moedas deveria bloquear")
        except ProblemError as exc:
            check(
                exc.status == 409 and exc.code == "NON_ZERO_COIN_BALANCE_BLOCKS_DELETION",
                "saldo de moedas bloqueia com 409 NON_ZERO_COIN_BALANCE_BLOCKS_DELETION",
            )
        check(await repo.current(user) is None, "o bloqueio não deixa pedido gravado")

        await conn.execute(
            "UPDATE public.wallets SET available_balance = 0, locked_balance = 0"
            " WHERE user_id = $1", uid,
        )
        first = await repo.request(user)
        days = (first.effective_at - first.requested_at).days
        check(first.status == "EM_CARENCIA" and days == 30, "pedido grava 30 dias de carência")
        status = await conn.fetchval("SELECT status FROM public.users WHERE id = $1", uid)
        check(str(status) == "PENDING_DELETION", "a conta passa a PENDING_DELETION")

        # Simula 10 dias de carência já passados: pedir de novo não pode devolver os dias.
        await conn.execute(
            "UPDATE public.account_deletion_requests"
            " SET requested_at = requested_at - interval '10 days',"
            "     effective_at = effective_at - interval '10 days' WHERE user_id = $1", uid,
        )
        again = await repo.request(user)
        check(again.effective_at < first.effective_at, "pedir de novo não reinicia a carência")
        check((await repo.current(user)).id == first.id, "continua o mesmo pedido")
    finally:
        await outer.rollback()
        await conn.close()
    print("Tudo desfeito (rollback).")


asyncio.run(main())
