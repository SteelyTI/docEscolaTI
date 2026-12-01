"""Confere a limpeza de fotos órfãs e os campos novos do anúncio (migration 0023) no banco real,
sem gravar nada.

Tudo roda numa transação que é desfeita no fim; o Storage é de mentira (nenhum arquivo some).
Uso, dentro de `backend/`:

    python scripts/check_fotos_orfas.py
"""

import asyncio
import json
import pathlib
import sys
import uuid
from contextlib import asynccontextmanager

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent))

import asyncpg

from app.core.config import Settings
from app.core.database import normalize_dsn
from app.repositories.listings import OfferDraft, SellerAddress
from app.repositories.listings_postgres import PostgresListingRepository
from app.services.orphan_media import OrphanMediaCleaner
from app.services.storage import StorageError


class _OneConnection:
    """Faz o código usar a conexão da transação que será desfeita."""

    def __init__(self, conn: asyncpg.Connection) -> None:
        self.conn = conn

    @asynccontextmanager
    async def acquire(self):
        yield self.conn

    def __getattr__(self, name: str):
        return getattr(self.conn, name)


class _FakeStorage:
    def __init__(self) -> None:
        self.removed: list[str] = []
        self.fail = False

    async def remove(self, paths: list[str]) -> None:
        if self.fail:
            raise StorageError("HTTP 503: teste")
        self.removed.extend(paths)


def check(ok: bool, label: str) -> None:
    print(("OK    " if ok else "FALHOU"), label)
    if not ok:
        raise SystemExit(1)


async def new_user(conn, label: str) -> uuid.UUID:
    uid = uuid.uuid4()
    await conn.execute(
        "INSERT INTO auth.users (id, instance_id, aud, role, email, raw_user_meta_data,"
        " created_at, updated_at) VALUES ($1, '00000000-0000-0000-0000-000000000000',"
        " 'authenticated', 'authenticated', $2, '{}'::jsonb, now(), now())",
        uid, f"{label}-{uid.hex[:8]}@steely.test",
    )
    return uid


async def main() -> None:
    url = Settings().database_url
    url = url.get_secret_value() if hasattr(url, "get_secret_value") else url
    conn = await asyncpg.connect(normalize_dsn(str(url)), statement_cache_size=0)
    outer = conn.transaction()
    await outer.start()
    try:
        pool = _OneConnection(conn)
        user = await new_user(conn, "vendedor")

        # ---- campos novos ao publicar (0023)
        repo = PostgresListingRepository(pool)
        address = SellerAddress("Zona 7", "Maringá", "PR", -23.42, -51.93)
        draft = OfferDraft(
            categoria="gpu", titulo="RTX de teste", descricao=None,
            operational_state="FUNCIONA", condicao="USADO", preco_centavos=100_000,
            delivery_method="RETIRADA", used_scanner=True,
            field_origin={"titulo": "IA", "categoria": "MANUAL"},
        )
        listing = await repo.publish(str(user), None, draft, address)
        row = await conn.fetchrow(
            "SELECT delivery_method, field_origin, used_scanner FROM public.offers WHERE id = $1",
            uuid.UUID(listing.id),
        )
        origin = row["field_origin"]
        origin = json.loads(origin) if isinstance(origin, str) else origin
        check(row["delivery_method"] == "RETIRADA" and row["used_scanner"] is True
              and origin == {"titulo": "IA", "categoria": "MANUAL"},
              "entrega, origem dos campos e scanner gravados")
        plain = OfferDraft(
            categoria="gpu", titulo="Sem os campos novos", descricao=None,
            operational_state="FUNCIONA", condicao="USADO", preco_centavos=1,
        )
        other = await repo.publish(str(user), None, plain, address)
        row2 = await conn.fetchrow(
            "SELECT delivery_method, field_origin, used_scanner FROM public.offers WHERE id = $1",
            uuid.UUID(other.id),
        )
        check(row2["delivery_method"] == "PONTO_SEGURO" and row2["used_scanner"] is False,
              "sem os campos, vale o padrão do banco")

        # ---- foto órfã: o job do banco apaga a linha e enfileira o arquivo
        old = f"offers-media/{user}/pending/velha.webp"
        fresh = f"offers-media/{user}/pending/nova.webp"
        for path, age in ((old, "2 days"), (fresh, "1 hour")):
            await conn.execute(
                "INSERT INTO public.offer_media (offer_id, storage_path, sort_order, is_cover,"
                " uploaded_by, created_at) VALUES (NULL, $1, 0, false, $2,"
                f" now() - interval '{age}')", path, user,
            )
        before = await conn.fetchval(
            "SELECT count(*) FROM private.outbox_events WHERE event_type = 'CLEANUP_ORPHAN_MEDIA'"
        )
        deleted = await conn.fetchval("SELECT private.sweep_orphan_offer_media(24)")
        check(deleted >= 1, f"o job do banco apagou {deleted} foto(s) órfã(s) com mais de 24 h")
        left = await conn.fetchval(
            "SELECT count(*) FROM public.offer_media WHERE storage_path = ANY($1::text[])",
            [old, fresh],
        )
        check(left == 1, "só a foto recente continua")
        events = await conn.fetchval(
            "SELECT count(*) FROM private.outbox_events WHERE event_type = 'CLEANUP_ORPHAN_MEDIA'"
        )
        check(events == before + 1, "o job enfileirou o evento de limpeza")

        # ---- a API consome a fila e apaga do Storage
        storage = _FakeStorage()
        storage.fail = True
        cleaner = OrphanMediaCleaner(pool, storage)
        check(await cleaner.run() == 0, "Storage fora do ar: nada some e o evento fica na fila")
        mine = await conn.fetchrow(
            "SELECT status, attempts, last_error FROM private.outbox_events"
            " WHERE event_type = 'CLEANUP_ORPHAN_MEDIA' AND payload::text LIKE $1",
            f"%{old}%",
        )
        check(mine["status"] == "PENDING" and mine["attempts"] == 1 and mine["last_error"],
              "a falha conta uma tentativa e guarda o erro")
        storage.fail = False
        await cleaner.run()
        check(old in storage.removed and fresh not in storage.removed,
              "o arquivo da foto órfã sai do Storage e o da recente não")
        done = await conn.fetchrow(
            "SELECT status, processed_at FROM private.outbox_events"
            " WHERE event_type = 'CLEANUP_ORPHAN_MEDIA' AND payload::text LIKE $1",
            f"%{old}%",
        )
        check(done["status"] == "PROCESSED" and done["processed_at"] is not None,
              "o evento vira PROCESSED")
        again = len(storage.removed)
        await cleaner.run()
        check(len(storage.removed) == again, "rodar de novo não apaga duas vezes")
    finally:
        await outer.rollback()
        await conn.close()
    print("Tudo desfeito (rollback).")


asyncio.run(main())
