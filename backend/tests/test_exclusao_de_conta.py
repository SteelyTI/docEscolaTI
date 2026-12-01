"""Exclusão de conta com carência de 30 dias (LGPD, ADR-07, STY010)."""

import uuid
from contextlib import asynccontextmanager

import asyncpg
import pytest

from app.core.errors import ProblemError
from app.repositories.deletions import PostgresDeletionRepository
from tests.scenario import BUYER, OTHER, Scenario


@pytest.fixture
def s() -> Scenario:
    return Scenario()


def test_pedido_comeca_a_carencia_de_30_dias(s):
    resposta = s.post("/lgpd/solicitar-exclusao")

    assert resposta.status_code == 201, resposta.text
    corpo = resposta.json()
    assert corpo["status"] == "EM_CARENCIA" and corpo["graceDays"] == 30
    assert corpo["requestedAt"].startswith("2026-11-09")
    assert corpo["effectiveAt"].startswith("2026-12-09")


def test_pedir_de_novo_nao_reinicia_o_prazo(s):
    primeiro = s.post("/lgpd/solicitar-exclusao").json()
    s.clock.advance(days=10)

    segundo = s.post("/lgpd/solicitar-exclusao").json()

    assert segundo == primeiro


def test_consulta_mostra_o_pedido_so_de_quem_pediu(s):
    assert s.get("/lgpd/exclusao").status_code == 404
    pedido = s.post("/lgpd/solicitar-exclusao").json()

    assert s.get("/lgpd/exclusao").json() == pedido
    assert s.get("/lgpd/exclusao", OTHER).status_code == 404


def test_bloqueios_viram_409_com_codigo(s):
    s.services.deletions.blocker = lambda user_id: "NON_ZERO_COIN_BALANCE_BLOCKS_DELETION"

    resposta = s.post("/lgpd/solicitar-exclusao")

    assert resposta.status_code == 409
    assert resposta.json()["code"] == "NON_ZERO_COIN_BALANCE_BLOCKS_DELETION"
    assert s.get("/lgpd/exclusao").status_code == 404


def test_exige_login_e_chave_de_idempotencia(s):
    sem_login = s.client.post(
        "/api/v1/lgpd/solicitar-exclusao", headers={"Idempotency-Key": str(uuid.uuid4())}
    )
    assert sem_login.status_code == 401
    sem_chave = s.client.post(
        "/api/v1/lgpd/solicitar-exclusao", headers={"Authorization": s.headers(BUYER)["Authorization"]}
    )
    assert sem_chave.status_code == 400 and sem_chave.json()["code"] == "IDEMPOTENCY_KEY_REQUIRED"


# ---------- tradução dos bloqueios da função do banco ----------

class _Conn:
    def __init__(self, error: Exception) -> None:
        self.error = error

    @asynccontextmanager
    async def transaction(self):
        yield

    async def fetchrow(self, *args):
        return None

    async def fetchval(self, *args):
        raise self.error


class _Pool:
    def __init__(self, error: Exception) -> None:
        self.conn = _Conn(error)

    @asynccontextmanager
    async def acquire(self):
        yield self.conn


@pytest.mark.parametrize(
    "mensagem, codigo",
    [
        ("409 ACTIVE_ORDER_OR_ESCROW_BLOCKS_DELETION (STY010-RN01)",
         "ACTIVE_ORDER_OR_ESCROW_BLOCKS_DELETION"),
        ("409 ACTIVE_AUCTION_BLOCKS_DELETION (STY010-RN01)", "ACTIVE_AUCTION_BLOCKS_DELETION"),
        ("409 NON_ZERO_COIN_BALANCE_BLOCKS_DELETION (STY010-RN02)",
         "NON_ZERO_COIN_BALANCE_BLOCKS_DELETION"),
    ],
)
async def test_banco_bloqueia_e_a_api_devolve_409(mensagem, codigo):
    repo = PostgresDeletionRepository(_Pool(asyncpg.RaiseError(mensagem)))

    with pytest.raises(ProblemError) as erro:
        await repo.request(BUYER)

    assert erro.value.status == 409 and erro.value.code == codigo


async def test_erro_desconhecido_do_banco_nao_vira_409():
    repo = PostgresDeletionRepository(_Pool(asyncpg.RaiseError("falha qualquer")))

    with pytest.raises(asyncpg.RaiseError):
        await repo.request(BUYER)
