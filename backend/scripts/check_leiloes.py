"""Confere leilões e lances no banco real (`private.place_bid`), sem deixar nada gravado.

Tudo roda numa transação que é desfeita no fim (contas, carteiras, anúncio e leilão de teste).
Uso, dentro de `backend/`:

    python scripts/check_leiloes.py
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
from app.repositories.auctions import PostgresAuctionRepository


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


async def expect_error(coro, status: int, code: str, label: str) -> None:
    try:
        await coro
    except ProblemError as exc:
        check(exc.status == status and exc.code == code, f"{label} ({exc.status} {exc.code})")
        return
    check(False, f"{label} (não deu erro)")


async def new_user(conn, label: str, *, kyc=True, coins=20) -> str:
    uid = uuid.uuid4()
    await conn.execute(
        "INSERT INTO auth.users (id, instance_id, aud, role, email, raw_user_meta_data,"
        " created_at, updated_at) VALUES ($1, '00000000-0000-0000-0000-000000000000',"
        " 'authenticated', 'authenticated', $2, '{}'::jsonb, now(), now())",
        uid, f"{label}-{uid.hex[:8]}@steely.test",
    )
    await conn.execute(
        "UPDATE public.users SET kyc_verified = $2, trust_score = 90 WHERE id = $1", uid, kyc
    )
    await conn.execute(
        "UPDATE public.wallets SET available_balance = $2, locked_balance = 0 WHERE user_id = $1",
        uid, coins,
    )
    return str(uid)


async def wallet(conn, user: str) -> tuple[int, int]:
    row = await conn.fetchrow(
        "SELECT available_balance, locked_balance FROM public.wallets WHERE user_id = $1",
        uuid.UUID(user),
    )
    return row["available_balance"], row["locked_balance"]


async def main() -> None:
    url = Settings().database_url
    url = url.get_secret_value() if hasattr(url, "get_secret_value") else url
    conn = await asyncpg.connect(normalize_dsn(str(url)), statement_cache_size=0)
    outer = conn.transaction()
    await outer.start()
    try:
        repo = PostgresAuctionRepository(_OneConnection(conn))
        now = datetime.now(UTC)
        seller = await new_user(conn, "vendedor")
        bidder1 = await new_user(conn, "lance1")
        bidder2 = await new_user(conn, "lance2")
        no_kyc = await new_user(conn, "semkyc", kyc=False)
        no_coins = await new_user(conn, "semmoedas", coins=0)

        category = await conn.fetchval("SELECT id FROM public.hardware_categories ORDER BY id LIMIT 1")
        offer = await conn.fetchval(
            "INSERT INTO public.offers (seller_id, category_id, title, condition, price_cents,"
            " city, state, status) VALUES ($1, $2, 'RTX 3060 Ti de teste', 'USADO', 150000,"
            " 'Maringá', 'PR', 'ATIVA') RETURNING id",
            uuid.UUID(seller), category,
        )
        starts, ends = now, now + timedelta(hours=2)

        await expect_error(
            repo.create(bidder1, str(offer), 100_000, 5_000, starts, ends, now),
            404, "NOT_FOUND", "criar leilão de anúncio de outra pessoa",
        )
        auction = await repo.create(seller, str(offer), 100_000, 5_000, starts, ends, now)
        check(auction.status == "ABERTO" and auction.seller_id == seller and auction.bids_count == 0,
              "leilão criado e aberto")
        check(auction.title == "RTX 3060 Ti de teste", "o título vem do anúncio")

        async def duplicate() -> None:
            async with conn.transaction():  # ponto de retorno: o erro não aborta o teste todo
                await repo.create(seller, str(offer), 100_000, 5_000, starts, ends, now)

        await expect_error(duplicate(), 409, "AUCTION_ALREADY_EXISTS", "um leilão por anúncio")

        future = await conn.fetchval(
            "INSERT INTO public.offers (seller_id, category_id, title, condition, price_cents,"
            " city, state, status) VALUES ($1, $2, 'Fonte de teste', 'USADO', 20000,"
            " 'Maringá', 'PR', 'ATIVA') RETURNING id", uuid.UUID(seller), category,
        )
        scheduled = await repo.create(
            seller, str(future), 10_000, 500, now + timedelta(hours=1), now + timedelta(hours=3), now
        )
        check(scheduled.status == "AGENDADO", "leilão no futuro nasce AGENDADO")

        # ---- lances
        first = await repo.place_bid(auction.id, bidder1, 100_000, 0, "k1", now)
        check(first.bid.status == "LEADING" and first.auction.current_price_cents == 100_000,
              "primeiro lance lidera")
        check(await wallet(conn, bidder1) == (15, 5), "o lance reservou 5 moedas")
        replay = await repo.place_bid(auction.id, bidder1, 100_000, 0, "k1", now)
        check(replay.bid.id == first.bid.id, "mesma chave repete o mesmo lance")
        check(await wallet(conn, bidder1) == (15, 5), "repetir não reserva de novo")

        await expect_error(repo.place_bid(auction.id, bidder1, 105_000, 100_000, "k2", now),
                           409, "ALREADY_LEADING", "o líder não cobre a si mesmo")
        await expect_error(repo.place_bid(auction.id, bidder2, 105_000, 0, "k3", now),
                           409, "BID_OUTDATED", "lance sobre valor que já mudou")
        await expect_error(repo.place_bid(auction.id, bidder2, 102_000, 100_000, "k4", now),
                           422, "BID_TOO_LOW", "lance abaixo do incremento")
        await expect_error(repo.place_bid(auction.id, no_kyc, 105_000, 100_000, "k5", now),
                           403, "ELIGIBILITY_FAILED", "conta sem KYC não dá lance")
        await expect_error(repo.place_bid(auction.id, no_coins, 105_000, 100_000, "k6", now),
                           409, "INSUFFICIENT_COINS_HOLD", "sem 5 moedas livres")
        await expect_error(repo.place_bid(str(uuid.uuid4()), bidder2, 1, 0, "k7", now),
                           404, "AUCTION_NOT_FOUND", "leilão que não existe")

        second = await repo.place_bid(auction.id, bidder2, 105_000, 100_000, "k8", now)
        check(second.bid.bidder_id == bidder2 and second.auction.participants == 2,
              "outro lance cobre o líder")
        check(await wallet(conn, bidder1) == (20, 0), "o líder anterior recebeu as 5 moedas de volta")
        check(await wallet(conn, bidder2) == (15, 5), "o novo líder tem 5 moedas reservadas")
        bids, more = await repo.list_bids(auction.id, 0, 10)
        check([b.status for b in bids] == ["LEADING", "OUTBID"] and not more,
              "lista: líder e coberto, do mais novo ao mais antigo")
        page, more = await repo.list_bids(auction.id, 0, 1)
        check(len(page) == 1 and more, "paginação pelo deslocamento")

        # ---- prorrogação
        await conn.execute(
            "UPDATE public.auctions SET ends_at = now() + interval '2 minutes' WHERE id = $1",
            uuid.UUID(auction.id),
        )
        before = (await repo.get(auction.id)).ends_at
        third = await repo.place_bid(auction.id, bidder1, 110_000, 105_000, "k9", now)
        check(third.extended and third.auction.extensions == 1, "lance nos últimos 3 min prorroga")
        check(third.auction.ends_at - before == timedelta(minutes=3), "prorrogou 3 minutos")

        # ---- encerramento
        await conn.execute(
            "UPDATE public.auctions SET starts_at = now() - interval '1 day',"
            " ends_at = now() - interval '1 second' WHERE id = $1",
            uuid.UUID(auction.id),
        )
        ended = await repo.get(auction.id)
        check(ended.status == "ENCERRADO", "vencido aparece ENCERRADO antes da varredura")
        await expect_error(repo.place_bid(auction.id, bidder2, 115_000, 110_000, "k10", now),
                           409, "AUCTION_ENDED", "lance depois do fim")
        await repo.run_jobs(now)
        closed = await repo.get(auction.id)
        check(closed.status == "ENCERRADO" and closed.awaiting_pickup and closed.winner_id == bidder1,
              "varredura fecha: vencedor aguarda a retirada")
        bids, _ = await repo.list_bids(auction.id, 0, 10)
        check(bids[0].status == "WON", "o lance vencedor vira WON")
        check(await wallet(conn, bidder1) == (15, 0), "as moedas do vencedor foram consumidas")

        opened = await conn.fetchval(
            "SELECT status::text FROM public.auctions WHERE id = $1", uuid.UUID(scheduled.id)
        )
        check(opened == "AGENDADO", "o agendado continua esperando")
        await conn.execute(
            "UPDATE public.auctions SET starts_at = now() - interval '1 second',"
            " ends_at = now() + interval '1 hour' WHERE id = $1", uuid.UUID(scheduled.id),
        )
        await repo.run_jobs(now)
        reopened = await repo.get(scheduled.id)
        check(reopened.status == "ABERTO", "agendado vencido o início é aberto pela varredura")
    finally:
        await outer.rollback()
        await conn.close()
    print("Tudo desfeito (rollback).")


asyncio.run(main())
