"""Confere `/offers` (feed, busca, meus anúncios, atividade) no banco real, sem gravar nada.

Tudo roda numa transação que é desfeita no fim (contas, anúncios, chat e leilão de teste).
Uso, dentro de `backend/`:

    python scripts/check_offers.py
"""

import asyncio
import pathlib
import sys
import uuid
from contextlib import asynccontextmanager

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent))

import asyncpg

from app.api.offers import CATEGORY_LABELS, card, category_slug
from app.core.config import Settings
from app.core.database import normalize_dsn
from app.repositories.listings import SearchFilters
from app.repositories.listings_postgres import PostgresListingRepository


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


async def new_user(conn, label: str) -> uuid.UUID:
    uid = uuid.uuid4()
    await conn.execute(
        "INSERT INTO auth.users (id, instance_id, aud, role, email, raw_user_meta_data,"
        " created_at, updated_at) VALUES ($1, '00000000-0000-0000-0000-000000000000',"
        " 'authenticated', 'authenticated', $2, '{}'::jsonb, now(), now())",
        uid, f"{label}-{uid.hex[:8]}@steely.test",
    )
    return uid


async def new_offer(conn, seller, category_id, title, price, condition="USADO", status="ATIVA"):
    return await conn.fetchval(
        "INSERT INTO public.offers (seller_id, category_id, title, condition, price_cents, city,"
        " state, status, approx_neighborhood, location_geom)"
        " VALUES ($1, $2, $3, $4::hardware_condition, $5, 'Maringá', 'PR', $6::offer_status,"
        " 'Zona 7', ST_SetSRID(ST_MakePoint(-51.93, -23.42), 4326)) RETURNING id",
        seller, category_id, title, condition, price, status,
    )


async def main() -> None:
    url = Settings().database_url
    url = url.get_secret_value() if hasattr(url, "get_secret_value") else url
    conn = await asyncpg.connect(normalize_dsn(str(url)), statement_cache_size=0)
    outer = conn.transaction()
    await outer.start()
    try:
        repo = PostgresListingRepository(_OneConnection(conn))
        seller, buyer = await new_user(conn, "vendedor"), await new_user(conn, "comprador")
        gpu = await conn.fetchval("SELECT id FROM public.hardware_categories WHERE slug = 'gpu'")
        ativo = await new_offer(conn, seller, gpu, "RTX 3060 Ti de teste", 150_000)
        pausado = await new_offer(conn, seller, gpu, "RX 580 pausada", 50_000, status="PAUSADA")
        await new_offer(conn, seller, gpu, "GTX 960 cancelada", 20_000, status="CANCELADA")
        await new_offer(conn, seller, gpu, "GT 710 queimada", 3_000, condition="DEFEITO_SUCATA")

        # ---- categorias do banco têm nome no app
        slugs = [r["slug"] for r in await conn.fetch("SELECT slug FROM public.hardware_categories")]
        check(all(s in CATEGORY_LABELS for s in slugs if not s.startswith("qa-")),
              "todo código de categoria do banco tem nome no app")
        check(category_slug("Placa de vídeo") == "gpu" and category_slug("gpu") == "gpu",
              "o nome do app volta para o código")

        # ---- vendedor
        todos = await repo.by_seller(str(seller), only_active=False)
        check({i.titulo for i in todos} == {
            "RTX 3060 Ti de teste", "RX 580 pausada", "GT 710 queimada"}, "meus anúncios: sem os cancelados")
        ativos = await repo.by_seller(str(seller), only_active=True)
        check({i.titulo for i in ativos} == {"RTX 3060 Ti de teste", "GT 710 queimada"},
              "anúncios ativos de uma pessoa")
        check(await repo.by_seller("não-é-uuid", only_active=True) == [], "id inválido não derruba")

        # ---- card
        c = card(next(i for i in todos if i.titulo == "GT 710 queimada"))
        check(c.category == "Placa de vídeo" and c.operational_state == "NAO_FUNCIONA_CONHECIDO"
              and c.price_cents == 3_000 and c.status == "ATIVA" and c.neighborhood == "Zona 7",
              "o card do banco vem no formato do app")

        # ---- atividade
        check(await repo.activity([]) == {} and await repo.activity(["x"]) == {},
              "sem anúncio não há atividade")
        antes = await repo.activity([str(ativo)])
        check(antes == {}, "anúncio parado não aparece na atividade")
        await conn.execute(
            "INSERT INTO public.chat_threads (offer_id, buyer_id, seller_id) VALUES ($1, $2, $3)",
            ativo, buyer, seller,
        )
        await conn.execute(
            "INSERT INTO public.auctions (offer_id, starting_price_cents, starts_at, ends_at)"
            " VALUES ($1, 100000, now(), now() + interval '2 hours')", ativo,
        )
        depois = (await repo.activity([str(ativo), str(pausado)])).get(str(ativo))
        check(depois is not None and depois.chats == 1 and depois.auction_id is not None
              and depois.open_proposals == 0 and not depois.has_negotiation,
              "atividade traz conversas e o leilão aberto")
        check(card(next(i for i in todos if i.id == str(ativo)), depois).in_auction is True,
              "o card marca inAuction")

        # ---- feed e busca
        items, _ = await repo.feed(None, 50, "gpu")
        titles = {i.titulo for i in items}
        check({"RTX 3060 Ti de teste", "GT 710 queimada"} <= titles
              and "RX 580 pausada" not in titles and "GTX 960 cancelada" not in titles,
              "o feed só mostra os ativos")
        found = await repo.search(SearchFilters(q="RTX 3060", categoria="gpu", lat=-23.42,
                                                lon=-51.93, raio_km=5))
        check([i.titulo for i in found] == ["RTX 3060 Ti de teste"] and found[0].distancia_km is not None,
              "busca por texto e raio traz a distância")
        far = await repo.search(SearchFilters(q="RTX 3060", lat=-22.0, lon=-50.0, raio_km=5))
        check(far == [], "fora do raio não aparece")
    finally:
        await outer.rollback()
        await conn.close()
    print("Tudo desfeito (rollback).")


asyncio.run(main())
