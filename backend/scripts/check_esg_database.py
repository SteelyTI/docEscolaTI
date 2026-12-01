"""Confere no banco do `DATABASE_URL` o que o ESG e os ecopontos leem, **sem gravar nada**.

    python scripts/check_esg_database.py

Só consultas de leitura, dentro de uma transação desfeita (ROLLBACK). Também percorre o ciclo de uma doação
(criar, repetir a chave, confirmar a entrega) e desfaz tudo no fim.
"""

import asyncio
import sys
import uuid
from contextlib import asynccontextmanager
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from datetime import UTC, date, datetime

import asyncpg

from app.core.config import Settings
from app.core.database import normalize_dsn
from app.core.errors import ProblemError
from app.repositories.esg import CATEGORY_LABELS, PostgresEsgRepository
from app.repositories.ong import PostgresOngRepository


class SingleConnectionPool:
    """Faz o repositório usar sempre a mesma conexão (e a mesma transação)."""

    def __init__(self, conn: asyncpg.Connection) -> None:
        self.conn = conn

    @asynccontextmanager
    async def acquire(self):
        yield self.conn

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


async def check(conn: asyncpg.Connection) -> None:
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

    await check_ong(conn)


async def check_ong(conn: asyncpg.Connection) -> None:
    repo = PostgresOngRepository(SingleConnectionPool(conn))  # type: ignore[arg-type]
    today, now = date.today(), datetime.now(UTC)
    columns_ = await columns(conn, "public", "ong_donations")
    expect({"request_id", "idempotency_key", "delivered_at", "confirmed_by"} <= columns_,
           "ong_donations tem as colunas da migration 0020")

    open_ = await repo.list_open(today)
    expect(len(open_) > 0, f"ong_requests: {len(open_)} pedidos abertos e no prazo")
    expect(all(r.open_until >= today and r.status == "ABERTO" for r in open_), "só ABERTO no prazo")
    first = open_[0]
    expect((await repo.get(str(first.id))) is not None, "detalhe do pedido")
    expect(await repo.get("não-é-uuid") is None, "id inválido do pedido vira 404")
    expect(await repo.get_offer("não-é-uuid") is None, "id inválido do anúncio vira 404")

    offer = await conn.fetchrow(
        "SELECT o.id::text AS id, o.seller_id::text AS seller FROM public.offers o"
        " WHERE NOT EXISTS (SELECT 1 FROM public.ong_donations d WHERE d.offer_id = o.id)"
        " LIMIT 1"
    )
    if offer is None:
        print("      sem anúncio livre: o ciclo da doação não foi exercitado")
        return
    mine = await repo.my_offers(offer["seller"])
    print(f"      meus anúncios doáveis: {len(mine)}")
    ref = await repo.get_offer(offer["id"])
    expect(ref is not None and ref.seller_id == offer["seller"], "get_offer")
    donation = await repo.create_donation(
        first, ref, offer["seller"], "Boa sorte!", "check-esg-1", now, today
    )
    expect(donation.status == "AGUARDANDO_ENTREGA" and donation.coins_earned == 0,
           "doação nasce AGUARDANDO_ENTREGA, sem moedas")
    again = await repo.create_donation(
        first, ref, offer["seller"], "Boa sorte!", "check-esg-1", now, today
    )
    expect(again.id == donation.id, "mesma Idempotency-Key devolve a mesma doação")
    try:
        await repo.create_donation(first, ref, offer["seller"], None, "check-esg-2", now, today)
        expect(False, "o mesmo anúncio não pode ser doado duas vezes")
    except ProblemError as exc:
        expect(exc.code == "ITEM_NOT_AVAILABLE", "segunda doação do mesmo anúncio: 409")
    await check_who_confirms(conn, repo, donation.id, offer["seller"])
    before = await conn.fetchval("SELECT received_quantity FROM public.ong_requests WHERE id = $1",
                                 uuid.UUID(first.id))
    coins = await repo.confirm_delivery(donation.id, offer["seller"], "check-esg-c1")
    print(f"      moedas creditadas na confirmação: {coins}")
    expect(coins >= 0, "confirmar a entrega")
    after = await conn.fetchval("SELECT received_quantity FROM public.ong_requests WHERE id = $1",
                                uuid.UUID(first.id))
    expect(after == before + 1, "received_quantity sobe 1")
    expect(await repo.confirm_delivery(donation.id, offer["seller"], "check-esg-c1") == 0,
           "confirmar de novo não paga de novo")


async def new_user(conn: asyncpg.Connection, label: str) -> str:
    uid = uuid.uuid4()
    await conn.execute(
        "INSERT INTO auth.users (id, instance_id, aud, role, email, raw_user_meta_data,"
        " created_at, updated_at) VALUES ($1, '00000000-0000-0000-0000-000000000000',"
        " 'authenticated', 'authenticated', $2, '{}'::jsonb, now(), now())",
        uid, f"{label}-{uid.hex[:8]}@steely.test",
    )
    return str(uid)


async def check_who_confirms(
    conn: asyncpg.Connection, repo: PostgresOngRepository, donation_id: str, donor: str
) -> None:
    """Quem pode confirmar a entrega: ONG verificada da doação ou moderação; nunca o doador."""
    who = repo.who_may_confirm
    expect(await who(donation_id, donor) == "DONOR", "o doador é DONOR")
    stranger = await new_user(conn, "estranho")
    expect(await who(donation_id, stranger) == "NONE", "estranho não confirma")
    expect(await who(donation_id, "não-é-uuid") == "NONE", "id de usuário inválido não confirma")
    try:
        await who(str(uuid.uuid4()), stranger)
        expect(False, "doação inexistente deveria dar 404")
    except ProblemError as exc:
        expect(exc.status == 404, "doação inexistente: 404")

    ong = await new_user(conn, "ong")
    org_type = await conn.fetchval(
        "SELECT format_type(atttypid, NULL) FROM pg_attribute"
        " WHERE attrelid = 'public.verified_organizations'::regclass AND attname = 'org_type'"
    )
    label = await conn.fetchval(
        "SELECT e.enumlabel FROM pg_enum e WHERE e.enumtypid = ("
        " SELECT atttypid FROM pg_attribute"
        "  WHERE attrelid = 'public.verified_organizations'::regclass AND attname = 'org_type')"
        " ORDER BY e.enumsortorder LIMIT 1"
    )
    await conn.execute(
        "INSERT INTO public.verified_organizations (user_id, cnpj, legal_name, org_type,"
        f" verification_status) VALUES ($1, $2, 'ONG de teste', $3::text::{org_type}, 'PENDING')",
        uuid.UUID(ong), f"{uuid.uuid4().int % 10**14:014d}", label,
    )
    await conn.execute(
        "UPDATE public.ong_donations SET ong_user_id = $2 WHERE id = $1",
        uuid.UUID(donation_id), uuid.UUID(ong),
    )
    expect(await who(donation_id, ong) == "NONE", "ONG ainda PENDING não confirma")
    await conn.execute(
        "UPDATE public.verified_organizations SET verification_status = 'VERIFIED'"
        " WHERE user_id = $1", uuid.UUID(ong),
    )
    expect(await who(donation_id, ong) == "ONG", "ONG VERIFIED dona da doação confirma")
    other_ong = await new_user(conn, "outra-ong")
    expect(await who(donation_id, other_ong) == "NONE", "outra ONG não confirma")

    admin = await new_user(conn, "admin")
    await conn.execute("UPDATE public.users SET role = 'ADMIN' WHERE id = $1", uuid.UUID(admin))
    expect(await who(donation_id, admin) == "STAFF", "ADMIN ativo confirma")
    mod = await new_user(conn, "mod")
    await conn.execute(
        "INSERT INTO public.moderators (user_id, level, is_active) VALUES ($1, 1, true)",
        uuid.UUID(mod),
    )
    expect(await who(donation_id, mod) == "STAFF", "moderador ativo confirma")
    await conn.execute(
        "UPDATE public.moderators SET is_active = false WHERE user_id = $1", uuid.UUID(mod)
    )
    expect(await who(donation_id, mod) == "NONE", "moderador inativo não confirma")
    await conn.execute("UPDATE public.users SET role = 'ADMIN' WHERE id = $1", uuid.UUID(donor))
    expect(await who(donation_id, donor) == "DONOR", "o doador continua DONOR mesmo sendo admin")
    await conn.execute("UPDATE public.users SET role = 'USER' WHERE id = $1", uuid.UUID(donor))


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
            await check(conn)
        finally:
            await transaction.rollback()
        print("Tudo certo. Nada foi gravado (ROLLBACK).")
        return 0
    except (AssertionError, asyncpg.PostgresError, asyncpg.InterfaceError) as exc:
        print(f"FALHOU: {type(exc).__name__}: {exc}")
        return 1
    finally:
        await conn.close()


if __name__ == "__main__":
    raise SystemExit(asyncio.run(main()))
