"""Limpeza das fotos que subiram para o Storage e nunca viraram anúncio.

O banco apaga as linhas de `offer_media` sem anúncio depois de 24 h (job diário
`private.sweep_orphan_offer_media`) e deixa um evento `CLEANUP_ORPHAN_MEDIA` em
`private.outbox_events` com os caminhos dos arquivos. Nada no banco entrega esse evento à API,
então a varredura da API lê a fila direto e apaga os arquivos do Storage.
"""

import json
import logging

import asyncpg

from app.services.storage import StorageError, SupabaseStorage

logger = logging.getLogger("steely.orphan_media")

EVENT_TYPE = "CLEANUP_ORPHAN_MEDIA"
BATCH = 20
MAX_ATTEMPTS = 5


def _paths(payload: object) -> list[str]:
    data = json.loads(payload) if isinstance(payload, str) else (payload or {})
    found = data.get("storage_paths") if isinstance(data, dict) else None
    return [p for p in (found or []) if isinstance(p, str) and "/" in p]


class OrphanMediaCleaner:
    def __init__(self, pool: asyncpg.Pool, storage: SupabaseStorage | None) -> None:
        self.pool = pool
        self.storage = storage

    async def run(self) -> int:
        """Apaga do Storage o que está na fila e devolve quantos arquivos saíram."""
        if self.storage is None:
            return 0
        removed = 0
        while True:
            async with self.pool.acquire() as conn, conn.transaction():
                rows = await conn.fetch(
                    "SELECT id, payload, attempts FROM private.outbox_events"
                    " WHERE event_type = $1 AND status = 'PENDING'"
                    " ORDER BY created_at LIMIT $2 FOR UPDATE SKIP LOCKED",
                    EVENT_TYPE, BATCH,
                )
                for row in rows:
                    removed += await self._process(conn, row)
            if len(rows) < BATCH:
                return removed

    async def _process(self, conn: asyncpg.Connection, row: asyncpg.Record) -> int:
        paths = _paths(row["payload"])
        try:
            if paths:
                await self.storage.remove(paths)
        except StorageError as exc:
            attempts = row["attempts"] + 1
            logger.warning("Falha ao apagar fotos órfãs (tentativa %s): %s", attempts, exc)
            await conn.execute(
                "UPDATE private.outbox_events SET attempts = $2::int, last_error = $3,"
                " status = CASE WHEN $2::int >= $4::int THEN 'FAILED' ELSE 'PENDING' END"
                " WHERE id = $1",
                row["id"], attempts, str(exc)[:500], MAX_ATTEMPTS,
            )
            return 0
        await conn.execute(
            "UPDATE private.outbox_events SET status = 'PROCESSED', processed_at = now(),"
            " attempts = attempts + 1, last_error = NULL WHERE id = $1",
            row["id"],
        )
        return len(paths)
