"""Confere no banco do `DATABASE_URL` o que o ESG e os ecopontos leem, **sem gravar nada**.

    python scripts/check_esg_database.py

Só consultas de leitura, dentro de uma transação desfeita (ROLLBACK). Também lista o que ainda
falta no banco para os pedidos e as doações de ONG (esses seguem em memória).
"""

import asyncio
import sys
import uuid
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import asyncpg

from app.core.config import Settings
from app.core.database import normalize_dsn
from app.repositories.esg import CATEGORY_LABELS, PostgresEsgRepository


class SingleConnectionPool:
    """Faz o repositório usar sempre a mesma conexão (e a mesma transação)."""

    def __init__(self, conn: asyncpg.Connection) -> None:
        self.conn = conn

    def __getattr__(self, name: str):
        return getattr(self.conn, name)


def expect(ok: bool, what: str) -> None:
    print(("OK    " if ok else "FALHA ") + what)
    if not ok:
        raise AssertionError(what)


async def columns(conn: asyncpg.Connection, schema: str, table: str) -> set[str]:
    rows = await conn.fetch(
        "SELECT column_name FROM information_schema.columns"
        " WHERE table_schema = $1 AND table_name = $2",
        schema,
        table,
    )
    return {r["column_name"] for r in rows}


async def check(conn: asyncpg.Connection) -> list[str]:
    repo = PostgresEsgRepository(SingleConnectionPool(conn))  # type: ignore[arg-type]

    factors = await repo.factors()
    slugs = {f.slug for f in factors}
    expect(len(factors) > 0, f"esg_lca_factors: {len(factors)} fatores")
    expect(slugs <= set(CATEGORY_LABELS), f"slugs sem nome em português: {slugs - set(CATEGORY_LABELS)}")
    expect(all(f.avg_mass_kg > 0 for f in factors), "massas positivas")

    expect(await repo.sales_of(str(uuid.uuid4())) == [], "vendas de quem não existe: lista vazia")
    expect(await repo.sales_of("não-é-uuid") == [], "id inválido não derruba")
    orders = await conn.fetchval("SELECT count(*) FROM escrow.orders")
    sales = await conn.fetchval(
        "SELECT count(*) FROM escrow.orders o JOIN public.offers f ON f.id = o.offer_id"
        " JOIN public.hardware_categories c ON c.id = f.category_id"
        " WHERE o.status::text IN ('IN_CUSTODY', 'COMPLETED')"
    )
    print(f"      escrow.orders: {orders} pedidos, {sales} entregues com categoria")
    seller = await conn.fetchval(
        "SELECT o.seller_id::text FROM escrow.orders o"
        " WHERE o.status::text IN ('IN_CUSTODY', 'COMPLETED') LIMIT 1"
    )
    if seller:
        found = await repo.sales_of(seller)
        expect(len(found) > 0, f"vendas de uma pessoa real: {len(found)}")

    ecos = await repo.ecopontos(None, None)
    print(f"      ecopontos ativos: {len(ecos)}")
    if ecos:
        again = await repo.ecopontos(ecos[0].city.upper(), ecos[0].state.lower())
        expect(ecos[0].id in {e.id for e in again}, "filtro por cidade e UF ignora maiúsculas")
    expect(await repo.ecopontos("Cidade Que Nao Existe", None) == [], "filtro sem resultado")

    missing = []
    donations = await columns(conn, "public", "ong_donations")
    if "request_id" not in donations:
        missing.append("public.ong_donations sem coluna request_id (pedido da ONG)")
    if "idempotency_key" not in donations:
        missing.append("public.ong_donations sem idempotency_key")
    if not await columns(conn, "public", "ong_requests"):
        missing.append("não existe a tabela de pedidos de ONG (mural da tela 051)")
    return missing


async def main() -> int:
    settings = Settings()
    if not settings.database_url:
        print("Defina DATABASE_URL no backend/.env (veja .env.example).")
        return 1
    try:
        conn = await asyncpg.connect(
            normalize_dsn(settings.database_url), statement_cache_size=0, timeout=15
        )
    except (OSError, TimeoutError, ValueError, asyncpg.PostgresError) as exc:
        print(f"Não conectou: {type(exc).__name__}: {exc}")
        return 1
    try:
        transaction = conn.transaction()
        await transaction.start()
        try:
            missing = await check(conn)
        finally:
            await transaction.rollback()
        print("Tudo certo. Nada foi gravado (ROLLBACK).")
        for item in missing:
            print("PENDENTE no banco: " + item)
        return 0
    except (AssertionError, asyncpg.PostgresError, asyncpg.InterfaceError) as exc:
        print(f"FALHOU: {type(exc).__name__}: {exc}")
        return 1
    finally:
        await conn.close()


if __name__ == "__main__":
    raise SystemExit(asyncio.run(main()))
