"""Armazém de idempotência no Postgres: tradução entre o contrato e as linhas do banco.

O comportamento no banco de verdade (atomicidade, vencimento, requisição abandonada) é
conferido por `scripts/check_idempotencia.py`; aqui só o que não precisa de banco.
"""

import json
from contextlib import asynccontextmanager

from app.idempotency.postgres_store import PostgresIdempotencyStore, _split, _user_of
from app.idempotency.store import Outcome, StoredResponse

USER = "11111111-1111-4111-8111-111111111111"
KEY = "22222222-2222-4222-8222-222222222222"
SCOPE = f"{USER}:/api/v1/checkout:{KEY}"
H = "a" * 64


class FakePool:
    def __init__(self, *, took: bool = False, row: dict | None = None, delete_status="DELETE 0"):
        self.took, self.row, self.delete_status = took, row, delete_status
        self.executed: list[tuple] = []

    @asynccontextmanager
    async def acquire(self):
        yield self

    async def fetchval(self, sql, *args):
        self.begin_args = args
        return True if self.took else None

    async def fetchrow(self, sql, *args):
        return self.row

    async def execute(self, sql, *args):
        self.executed.append((sql, args))
        return self.delete_status


def test_a_chave_se_divide_em_escopo_e_chave():
    assert _split(SCOPE) == (f"{USER}:/api/v1/checkout", KEY)
    assert str(_user_of(SCOPE)) == USER
    assert _user_of("nao-e-uuid:/x:y") is None


async def test_primeira_vez_e_new_e_manda_ttl_e_usuario():
    pool = FakePool(took=True)

    result = await PostgresIdempotencyStore(pool, ttl_seconds=3600).begin(SCOPE, H)

    assert result.outcome is Outcome.NEW
    head, key, user, request_hash, ttl, abandoned = pool.begin_args
    assert (head, key, str(user), request_hash) == (f"{USER}:/api/v1/checkout", KEY, USER, H)
    assert ttl == 3600.0 and abandoned > 0


async def test_chave_existente_sem_resposta_esta_em_andamento():
    pool = FakePool(row={"request_hash": H, "response_snapshot": None, "status_code": 0})

    result = await PostgresIdempotencyStore(pool, 60).begin(SCOPE, H)

    assert result.outcome is Outcome.IN_PROGRESS


async def test_corpo_diferente_e_mismatch():
    pool = FakePool(row={"request_hash": "b" * 64, "response_snapshot": None, "status_code": 0})

    assert (await PostgresIdempotencyStore(pool, 60).begin(SCOPE, H)).outcome is Outcome.MISMATCH


async def test_resposta_guardada_volta_igual_seja_texto_ou_objeto():
    body = '{"nome":"Maringá"}'
    snapshot = {"contentType": "application/problem+json", "body": body}
    for stored in (json.dumps(snapshot), snapshot):  # asyncpg devolve jsonb como texto
        pool = FakePool(row={"request_hash": H, "response_snapshot": stored, "status_code": 201})

        result = await PostgresIdempotencyStore(pool, 60).begin(SCOPE, H)

        assert result.outcome is Outcome.REPLAY and result.response is not None
        assert result.response.status == 201 and result.response.body == body.encode()
        assert result.response.content_type == "application/problem+json"


async def test_complete_grava_a_resposta_como_json():
    pool = FakePool()

    await PostgresIdempotencyStore(pool, 60).complete(
        SCOPE, StoredResponse(201, b'{"ok":true}', "application/json")
    )

    _, (head, key, snapshot, status) = pool.executed[0]
    assert (head, key, status) == (f"{USER}:/api/v1/checkout", KEY, 201)
    assert json.loads(snapshot) == {"contentType": "application/json", "body": '{"ok":true}'}


async def test_abort_so_apaga_quem_nao_terminou():
    pool = FakePool()

    await PostgresIdempotencyStore(pool, 60).abort(SCOPE)

    sql, args = pool.executed[0]
    assert "response_snapshot IS NULL" in sql and args == (f"{USER}:/api/v1/checkout", KEY)


async def test_purge_devolve_quantas_apagou():
    pool = FakePool(delete_status="DELETE 7")

    assert await PostgresIdempotencyStore(pool, 60).purge_expired() == 7
