"""Denúncias e sanções pelo repositório: regras que valem em memória e no banco."""

import uuid
from contextlib import asynccontextmanager

import asyncpg
import pytest

from app.core.errors import ProblemError
from app.repositories.complaints import PostgresComplaintRepository
from tests.scenario import BUYER, OTHER, SELLER, Scenario

MOD1 = "44444444-4444-4444-8444-444444444444"
MOD2 = "55555555-5555-4555-8555-555555555555"


@pytest.fixture
def s() -> Scenario:
    return Scenario()


def denunciar(s: Scenario, reporter=BUYER, reported=SELLER):
    return s.post(
        "/denuncias", reporter,
        {"reportedUserId": reported, "reason": "GOLPE", "description": "Recebeu e não entregou."},
    )


def moderar(s: Scenario, path: str, moderator: str, body: dict):
    headers = s.headers(moderator, key=str(uuid.uuid4()), role="moderador")
    return s.client.post(f"/api/v1{path}", headers=headers, json=body)


def test_nao_da_para_se_denunciar(s):
    resposta = denunciar(s, reporter=BUYER, reported=BUYER)

    assert resposta.status_code == 422 and resposta.json()["code"] == "VALIDATION_ERROR"


def test_denuncia_so_aparece_para_quem_enviou(s):
    denuncia = denunciar(s).json()

    assert s.get(f"/denuncias/{denuncia['id']}", BUYER).status_code == 200
    assert s.get(f"/denuncias/{denuncia['id']}", OTHER).status_code == 404
    assert [d["id"] for d in s.get("/denuncias", BUYER).json()] == [denuncia["id"]]
    assert s.get("/denuncias", OTHER).json() == []


def test_denuncia_so_pode_ser_julgada_uma_vez(s):
    denuncia = denunciar(s).json()
    corpo = {"procedente": False, "motivo": "Sem provas no histórico."}

    primeira = moderar(s, f"/denuncias/{denuncia['id']}/decisao", MOD1, corpo)
    segunda = moderar(s, f"/denuncias/{denuncia['id']}/decisao", MOD2, corpo)

    assert primeira.json()["status"] == "IMPROCEDENTE"
    assert segunda.status_code == 409 and segunda.json()["code"] == "CONFLICT"


def test_fila_so_tem_denuncia_pendente(s):
    pendente = denunciar(s).json()
    julgada = denunciar(s, reporter=OTHER).json()
    moderar(s, f"/denuncias/{julgada['id']}/decisao", MOD1,
            {"procedente": True, "motivo": "Confirmado pelo histórico."})

    fila = s.client.get("/api/v1/denuncias/fila", headers=s.headers(MOD1, role="moderador"))

    assert [d["id"] for d in fila.json()] == [pendente["id"]]


def test_denuncia_inexistente_e_404_para_o_moderador(s):
    resposta = moderar(s, "/denuncias/nao-existe/decisao", MOD1,
                       {"procedente": True, "motivo": "Não deveria achar."})

    assert resposta.status_code == 404


# ---------- tradução dos erros do banco ----------

class _Pool:
    def __init__(self, *, exists=True, error: Exception | None = None):
        self.exists, self.error = exists, error

    async def fetchval(self, sql, *args):
        return self.exists

    async def fetchrow(self, sql, *args):
        if self.error:
            raise self.error

    @asynccontextmanager
    async def acquire(self):
        yield self


async def test_denunciar_quem_nao_existe_e_404():
    repo = PostgresComplaintRepository(_Pool(exists=False))
    from datetime import UTC, datetime

    from app.domain.models import Complaint, ComplaintReason

    complaint = Complaint(
        id="x", seq=0, reporter_id=BUYER, reported_user_id=SELLER, reason=ComplaintReason.SPAM,
        description="Mensagens repetidas.", created_at=datetime.now(UTC),
    )

    with pytest.raises(ProblemError) as erro:
        await repo.create(complaint)

    assert erro.value.status == 404


async def test_pedido_que_nao_existe_vira_422_e_nao_500():
    from datetime import UTC, datetime

    from app.domain.models import Complaint, ComplaintReason

    repo = PostgresComplaintRepository(_Pool(error=asyncpg.ForeignKeyViolationError("fk")))
    complaint = Complaint(
        id="x", seq=0, reporter_id=BUYER, reported_user_id=SELLER, reason=ComplaintReason.SPAM,
        description="Mensagens repetidas.", created_at=datetime.now(UTC), order_id=str(uuid.uuid4()),
    )

    with pytest.raises(ProblemError) as erro:
        await repo.create(complaint)

    assert erro.value.status == 422
