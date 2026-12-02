"""Limpeza das fotos órfãs no Storage (fila `CLEANUP_ORPHAN_MEDIA` do banco)."""

import json
from contextlib import asynccontextmanager

from app.services.orphan_media import BATCH, MAX_ATTEMPTS, OrphanMediaCleaner
from app.services.storage import StorageError


class FakeStorage:
    def __init__(self, fail_times: int = 0) -> None:
        self.removed: list[list[str]] = []
        self.fail_times = fail_times

    async def remove(self, paths: list[str]) -> None:
        if self.fail_times > 0:
            self.fail_times -= 1
            raise StorageError("HTTP 503: indisponível")
        self.removed.append(paths)


class FakePool:
    """Devolve eventos pendentes e guarda os UPDATEs que o limpador faz."""

    def __init__(self, events: list[dict]) -> None:
        self.events = events
        self.updates: list[tuple] = []

    @asynccontextmanager
    async def acquire(self):
        yield self

    @asynccontextmanager
    async def transaction(self):
        yield

    async def fetch(self, sql, *args):
        pending = [e for e in self.events if not e.get("done")]
        return pending[: args[1]]

    async def execute(self, sql, *args):
        self.updates.append((sql, args))
        event = next(e for e in self.events if e["id"] == args[0])
        if "PROCESSED" in sql:
            event["done"] = True
        else:
            event["attempts"] = args[1]
            if args[1] >= MAX_ATTEMPTS:
                event["done"] = True


def evento(id_: int, paths, attempts: int = 0, as_text: bool = False) -> dict:
    payload = {"storage_paths": paths, "deleted_count": len(paths)}
    return {"id": id_, "payload": json.dumps(payload) if as_text else payload, "attempts": attempts}


async def test_apaga_os_arquivos_e_marca_o_evento_como_processado():
    pool = FakePool([evento(1, ["offers-media/u1/pending/a.webp", "offers-media/u1/pending/b.webp"])])
    storage = FakeStorage()

    removidos = await OrphanMediaCleaner(pool, storage).run()

    assert removidos == 2
    assert storage.removed == [["offers-media/u1/pending/a.webp", "offers-media/u1/pending/b.webp"]]
    assert "PROCESSED" in pool.updates[0][0]


async def test_aceita_payload_em_texto_e_ignora_caminho_estranho():
    pool = FakePool([evento(1, ["offers-media/u1/pending/a.webp", "sem-barra", 42], as_text=True)])
    storage = FakeStorage()

    await OrphanMediaCleaner(pool, storage).run()

    assert storage.removed == [["offers-media/u1/pending/a.webp"]]


async def test_evento_sem_caminho_e_dado_como_processado_sem_chamar_o_storage():
    pool = FakePool([{"id": 1, "payload": {}, "attempts": 0}])
    storage = FakeStorage()

    assert await OrphanMediaCleaner(pool, storage).run() == 0

    assert storage.removed == [] and "PROCESSED" in pool.updates[0][0]


async def test_falha_do_storage_conta_tentativa_e_nao_perde_o_evento():
    pool = FakePool([evento(1, ["offers-media/u1/pending/a.webp"])])
    storage = FakeStorage(fail_times=1)

    removidos = await OrphanMediaCleaner(pool, storage).run()

    assert removidos == 0 and pool.events[0]["attempts"] == 1 and not pool.events[0].get("done")
    assert "last_error" in pool.updates[0][0]


async def test_depois_de_5_falhas_o_evento_vira_FAILED():
    pool = FakePool([evento(1, ["offers-media/u1/pending/a.webp"], attempts=MAX_ATTEMPTS - 1)])

    await OrphanMediaCleaner(pool, FakeStorage(fail_times=1)).run()

    assert pool.updates[0][1][1] == MAX_ATTEMPTS
    assert pool.events[0]["done"] is True


async def test_sem_storage_configurado_nao_mexe_na_fila():
    pool = FakePool([evento(1, ["offers-media/u1/pending/a.webp"])])

    assert await OrphanMediaCleaner(pool, None).run() == 0
    assert pool.updates == []


async def test_processa_a_fila_inteira_em_lotes():
    pool = FakePool([evento(i, [f"offers-media/u1/pending/{i}.webp"]) for i in range(BATCH + 5)])
    storage = FakeStorage()

    removidos = await OrphanMediaCleaner(pool, storage).run()

    assert removidos == BATCH + 5 and all(e.get("done") for e in pool.events)
