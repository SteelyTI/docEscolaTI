"""Confere as chaves de idempotência no banco real, sem deixar nada gravado.

Tudo roda numa transação que é desfeita no fim. Uso, dentro de `backend/`:

    python scripts/check_idempotencia.py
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
from app.idempotency.postgres_store import PostgresIdempotencyStore
from app.idempotency.store import Outcome, StoredResponse


class _OneConnection:
    """Faz o armazém usar a conexão da transação que será desfeita."""

    def __init__(self, conn: asyncpg.Connection) -> None:
        self.conn = conn

    @asynccontextmanager
    async def acquire(self):
        yield self.conn

    def __getattr__(self, name: str):
        return getattr(self.conn, name)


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
        store = PostgresIdempotencyStore(_OneConnection(conn), ttl_seconds=3600)
        user = str(uuid.uuid4())  # sem linha em users: a chave ainda tem de funcionar
        scope = f"{user}:/api/v1/checkout:{uuid.uuid4()}"
        h1, h2 = "a" * 64, "b" * 64

        check((await store.begin(scope, h1)).outcome is Outcome.NEW, "primeira vez é NEW")
        check((await store.begin(scope, h1)).outcome is Outcome.IN_PROGRESS,
              "repetir antes de terminar é IN_PROGRESS")
        check((await store.begin(scope, h2)).outcome is Outcome.MISMATCH,
              "mesma chave com outro corpo é MISMATCH")

        stored = StoredResponse(201, '{"id":"pedido-1","nome":"Maringá"}'.encode(), "application/json")
        await store.complete(scope, stored)
        again = await store.begin(scope, h1)
        check(again.outcome is Outcome.REPLAY and again.response is not None, "depois de terminar é REPLAY")
        check(again.response.status == 201 and again.response.body == stored.body
              and again.response.content_type == "application/json",
              "a resposta repetida é idêntica (status, corpo com acento e tipo)")
        check((await store.begin(scope, h2)).outcome is Outcome.MISMATCH,
              "MISMATCH continua depois de terminar")

        # abort libera a chave só enquanto não terminou
        scope2 = f"{user}:/api/v1/checkout:{uuid.uuid4()}"
        await store.begin(scope2, h1)
        await store.abort(scope2)
        check((await store.begin(scope2, h1)).outcome is Outcome.NEW, "abort libera a chave")
        await store.complete(scope2, stored)
        await store.abort(scope2)
        check((await store.begin(scope2, h1)).outcome is Outcome.REPLAY,
              "abort não apaga resposta já guardada")

        # chave vencida pode ser usada de novo, mesmo com outro corpo
        head, _, key = scope.rpartition(":")
        await conn.execute(
            "UPDATE public.idempotency_keys SET expires_at = now() - interval '1 second'"
            " WHERE scope = $1 AND key = $2", head, key,
        )
        check((await store.begin(scope, h2)).outcome is Outcome.NEW, "chave vencida volta a ser NEW")

        # requisição abandonada (a API caiu no meio) não bloqueia para sempre
        scope3 = f"{user}:/api/v1/checkout:{uuid.uuid4()}"
        await store.begin(scope3, h1)
        head3, _, key3 = scope3.rpartition(":")
        await conn.execute(
            "UPDATE public.idempotency_keys SET created_at = now() - interval '10 minutes'"
            " WHERE scope = $1 AND key = $2", head3, key3,
        )
        check((await store.begin(scope3, h1)).outcome is Outcome.NEW,
              "requisição abandonada é reassumida")

        # rota longa real (confirm-delivery / withdrawals) nao pode estourar scope (EDTS-374)
        long_scope = f"{user}:/api/v1/orders/{uuid.uuid4()}/confirm-delivery:{uuid.uuid4()}"
        check((await store.begin(long_scope, h1)).outcome is Outcome.NEW,
              "rota longa real entra como NEW")
        await store.complete(long_scope, stored)
        check((await store.begin(long_scope, h1)).outcome is Outcome.REPLAY,
              "rota longa real faz REPLAY sem truncamento")

        # usuário que existe de verdade fica ligado à chave (e some junto com a conta)
        real = await conn.fetchval("SELECT id FROM public.users LIMIT 1")
        if real is not None:
            scope4 = f"{real}:/api/v1/checkout:{uuid.uuid4()}"
            await store.begin(scope4, h1)
            head4, _, key4 = scope4.rpartition(":")
            owner = await conn.fetchval(
                "SELECT user_id FROM public.idempotency_keys WHERE scope = $1 AND key = $2",
                head4, key4,
            )
            check(owner == real, "a chave guarda o usuário quando ele existe")

        await conn.execute(
            "UPDATE public.idempotency_keys SET expires_at = now() - interval '1 day'"
        )
        purged = await store.purge_expired()
        check(purged >= 1, f"purge_expired apaga as vencidas ({purged})")
    finally:
        await outer.rollback()
        await conn.close()
    print("Tudo desfeito (rollback).")


asyncio.run(main())
