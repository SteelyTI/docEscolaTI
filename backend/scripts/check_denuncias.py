"""Confere denúncias e sanções no banco real, sem deixar nada gravado.

Tudo roda numa transação que é desfeita no fim (as contas de teste são criadas em auth.users e
o gatilho da migration 0010 cria `users`). Uso, dentro de `backend/`:

    python scripts/check_denuncias.py
"""

import asyncio
import pathlib
import sys
import uuid
from contextlib import asynccontextmanager
from datetime import UTC, datetime, timedelta

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent))

import asyncpg

from app.core.config import Settings
from app.core.database import normalize_dsn
from app.core.errors import ProblemError
from app.domain.models import Complaint, ComplaintReason, ComplaintStatus, SanctionType
from app.repositories.complaints import PostgresComplaintRepository


class _OneConnection:
    """Faz o repositório usar a conexão da transação que será desfeita."""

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


async def expect_error(coro, status: int, code: str | None, label: str) -> None:
    try:
        await coro
    except ProblemError as exc:
        check(exc.status == status and (code is None or exc.code == code), label)
        return
    check(False, f"{label} (não deu erro)")


async def new_user(conn: asyncpg.Connection, label: str) -> str:
    uid = uuid.uuid4()
    await conn.execute(
        "INSERT INTO auth.users (id, instance_id, aud, role, email, raw_user_meta_data,"
        " created_at, updated_at) VALUES ($1, '00000000-0000-0000-0000-000000000000',"
        " 'authenticated', 'authenticated', $2, '{}'::jsonb, now(), now())",
        uid, f"{label}-{uid.hex[:8]}@steely.test",
    )
    return str(uid)


async def main() -> None:
    url = Settings().database_url
    url = url.get_secret_value() if hasattr(url, "get_secret_value") else url
    conn = await asyncpg.connect(normalize_dsn(str(url)), statement_cache_size=0)
    outer = conn.transaction()
    await outer.start()
    try:
        repo = PostgresComplaintRepository(_OneConnection(conn))
        now = datetime.now(UTC)
        reporter = await new_user(conn, "autor")
        reported = await new_user(conn, "denunciado")
        mod1 = await new_user(conn, "mod1")
        mod2 = await new_user(conn, "mod2")

        def complaint(**over) -> Complaint:
            data = {
                "id": "x", "seq": 0, "reporter_id": reporter, "reported_user_id": reported,
                "reason": ComplaintReason.GOLPE, "description": "Recebeu e não entregou.",
                "created_at": now, "evidence_urls": ("https://exemplo.test/print-1.png",),
            }
            return Complaint(**{**data, **over})

        created = await repo.create(complaint())
        check(created.status is ComplaintStatus.ABERTA and created.reporter_id == reporter,
              "denúncia nasce ABERTA")
        check(created.evidence_urls == ("https://exemplo.test/print-1.png",), "evidências voltam")
        await expect_error(repo.create(complaint(reported_user_id=str(uuid.uuid4()))), 404, None,
                           "denunciar quem não existe: 404")
        async def bad_order() -> None:
            async with conn.transaction():  # ponto de retorno: a falha não aborta o teste todo
                await repo.create(complaint(order_id=str(uuid.uuid4())))

        await expect_error(bad_order(), 422, None, "pedido que não existe: 422")
        check(len(await repo.list_for(reporter)) == 1, "a falha não deixa denúncia gravada")
        check(await repo.get("não-é-uuid") is None, "id inválido não derruba")
        check(len(await repo.list_for(reported)) == 0, "o denunciado não vê como autor")
        check(any(c.id == created.id for c in await repo.queue()), "entra na fila de moderação")

        await expect_error(repo.sanction(created.id, mod1, SanctionType.WARNING, "x", None, now),
                           422, "COMPLAINT_NOT_PROCEDENTE", "sancionar antes de julgar: 422")
        await expect_error(repo.decide(str(uuid.uuid4()), mod1, True, "n", now), 404, None,
                           "julgar denúncia inexistente: 404")

        judged = await repo.decide(created.id, mod1, True, "Confirmado pelo histórico.", now)
        check(judged.status is ComplaintStatus.PROCEDENTE and judged.moderator_id == mod1,
              "julgar procedente")
        await expect_error(repo.decide(created.id, mod2, False, "outra", now), 409, "CONFLICT",
                           "julgar de novo: 409")
        check(all(c.id != created.id for c in await repo.queue()), "sai da fila depois de julgada")

        warning = await repo.sanction(created.id, mod1, SanctionType.WARNING, "1ª ocorrência", None, now)
        check(warning.finalized and not warning.requires_dual_approval and warning.user_id == reported
              and warning.moderator_1_id == mod1, "advertência fecha na hora")

        temp = await repo.sanction(created.id, mod1, SanctionType.TEMP_SUSPENSION, "7 dias",
                                   now + timedelta(days=7), now)
        check(temp.finalized and temp.expires_at is not None, "suspensão temporária tem prazo")

        ban = await repo.sanction(created.id, mod1, SanctionType.PERMANENT_BAN, "Reincidência", None, now)
        check(not ban.finalized and ban.requires_dual_approval, "banimento espera o 2º moderador")
        perma = await conn.fetchval("SELECT is_permanent FROM public.user_sanctions WHERE id = $1",
                                    uuid.UUID(ban.id))
        check(perma is True, "banimento grava is_permanent")
        await expect_error(repo.sanction(created.id, mod1, SanctionType.PERMANENT_BAN, "x", None, now),
                           403, "DISTINCT_SECOND_MODERATOR_REQUIRED", "o mesmo moderador não fecha")
        closed = await repo.sanction(created.id, mod2, SanctionType.PERMANENT_BAN, "Reincidência", None, now)
        check(closed.id == ban.id and closed.finalized and closed.moderator_2_id == mod2,
              "2º moderador diferente fecha o banimento")
    finally:
        await outer.rollback()
        await conn.close()
    print("Tudo desfeito (rollback).")


asyncio.run(main())
