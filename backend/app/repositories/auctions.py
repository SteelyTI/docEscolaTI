"""Leilões e lances: em memória (sem `DATABASE_URL`) ou em `public.auctions` e `public.bids`.

Com banco, o lance é da função `private.place_bid` (ADR-15): ela trava o leilão e as carteiras,
reserva as 5 moedas do lance, devolve as do líder anterior e prorroga o fim. A API só passa a
identidade de quem deu o lance (`auth.uid()` lê o `sub` configurado na transação) e traduz os
erros da função.
"""

import json
import re
import uuid
from collections.abc import Callable
from dataclasses import dataclass, replace
from datetime import datetime, timedelta
from typing import Protocol

import asyncpg

from app.core.errors import ProblemError
from app.domain.models import OfferStatus
from app.domain.store import MemoryStore

# Anti-sniping (STY037-RN02): lance nos últimos 180 s prorroga o fim em 180 s.
WINDOW_SECONDS = 180
EXTENSION_SECONDS = 180
# Regra de produto do app (leilão prorroga até 10 vezes). O `place_bid` ainda não limita.
MAX_EXTENSIONS = 10


@dataclass(frozen=True)
class AuctionData:
    id: str
    offer_id: str
    title: str
    neighborhood: str
    seller_id: str
    status: str  # AGENDADO, ABERTO ou ENCERRADO
    starting_price_cents: int
    min_increment_cents: int
    current_price_cents: int
    winner_id: str | None
    starts_at: datetime
    ends_at: datetime
    extensions: int
    bids_count: int
    participants: int
    server_time: datetime
    awaiting_pickup: bool = False


@dataclass(frozen=True)
class BidData:
    id: str
    auction_id: str
    bidder_id: str
    amount_cents: int
    status: str
    created_at: datetime


@dataclass(frozen=True)
class BidResult:
    bid: BidData
    auction: AuctionData
    extended: bool


def auction_not_found() -> ProblemError:
    return ProblemError(404, "AUCTION_NOT_FOUND", "Esse leilão não existe ou foi cancelado.")


def next_bid_cents(auction: AuctionData) -> int:
    if auction.current_price_cents == 0:
        return auction.starting_price_cents
    return auction.current_price_cents + auction.min_increment_cents


class AuctionRepository(Protocol):
    async def get(self, auction_id: str) -> AuctionData | None: ...

    async def list_bids(self, auction_id: str, offset: int, limit: int) -> tuple[list[BidData], bool]:
        """Do lance mais novo para o mais antigo; o segundo valor diz se há mais páginas."""

    async def create(
        self, seller_id: str, offer_id: str, starting_price_cents: int,
        min_increment_cents: int, starts_at: datetime, ends_at: datetime, now: datetime,
    ) -> AuctionData: ...

    async def place_bid(
        self, auction_id: str, bidder_id: str, amount_cents: int, last_seen_cents: int,
        idempotency_key: str, now: datetime,
    ) -> BidResult: ...

    async def run_jobs(self, now: datetime) -> None:
        """Abre os agendados e fecha os vencidos."""


# ---------------------------------------------------------------- memória

@dataclass
class _MemAuction:
    id: str
    offer_id: str
    seller_id: str
    title: str
    starting: int
    increment: int
    starts_at: datetime
    ends_at: datetime
    status: str = "ABERTO"
    current: int = 0
    winner_id: str | None = None
    extensions: int = 0


class InMemoryAuctionRepository:
    def __init__(self, store: MemoryStore, clock: Callable[[], datetime]) -> None:
        self.store = store
        self.clock = clock
        self._auctions: dict[str, _MemAuction] = {}
        self._bids: dict[str, list[BidData]] = {}
        self._keys: dict[str, str] = {}

    def _view(self, a: _MemAuction, now: datetime) -> AuctionData:
        status = a.status
        if status == "AGENDADO" and a.starts_at <= now:
            status = "ABERTO"
        if status == "ABERTO" and a.ends_at <= now:
            status = "ENCERRADO"
        bids = self._bids.get(a.id, [])
        return AuctionData(
            id=a.id, offer_id=a.offer_id, title=a.title, neighborhood="", seller_id=a.seller_id,
            status=status, starting_price_cents=a.starting, min_increment_cents=a.increment,
            current_price_cents=a.current, winner_id=a.winner_id, starts_at=a.starts_at,
            ends_at=a.ends_at, extensions=a.extensions, bids_count=len(bids),
            participants=len({b.bidder_id for b in bids}), server_time=now,
        )

    async def get(self, auction_id: str) -> AuctionData | None:
        a = self._auctions.get(auction_id)
        return self._view(a, self.clock()) if a else None

    async def list_bids(self, auction_id, offset, limit):
        bids = list(reversed(self._bids.get(auction_id, [])))
        page = bids[offset: offset + limit]
        return page, offset + limit < len(bids)

    async def create(self, seller_id, offer_id, starting_price_cents, min_increment_cents,
                     starts_at, ends_at, now) -> AuctionData:
        offer = self.store.offers.get(offer_id)
        if offer is None or offer.seller_id != seller_id:
            raise ProblemError(404, "NOT_FOUND", "Anúncio não encontrado.")
        if offer.status is not OfferStatus.ATIVA:
            raise ProblemError(
                409, "OFFER_NOT_AVAILABLE", "Só anúncio ativo pode ir para leilão."
            )
        if any(a.offer_id == offer_id for a in self._auctions.values()):
            raise ProblemError(409, "AUCTION_ALREADY_EXISTS", "Esse anúncio já está em um leilão.")
        auction = _MemAuction(
            id=self.store.new_id(), offer_id=offer_id, seller_id=seller_id, title=offer.title,
            starting=starting_price_cents, increment=min_increment_cents, starts_at=starts_at,
            ends_at=ends_at, status="AGENDADO" if starts_at > now + timedelta(minutes=1) else "ABERTO",
        )
        self._auctions[auction.id] = auction
        self._bids[auction.id] = []
        return self._view(auction, now)

    async def place_bid(self, auction_id, bidder_id, amount_cents, last_seen_cents,
                        idempotency_key, now) -> BidResult:
        scoped = f"{bidder_id}:{idempotency_key}"
        a = self._auctions.get(auction_id)
        if a is None:
            raise auction_not_found()
        if scoped in self._keys:
            bid = next(b for b in self._bids[auction_id] if b.id == self._keys[scoped])
            return BidResult(bid, self._view(a, now), False)
        if a.status != "ABERTO" or now >= a.ends_at:
            raise ProblemError(409, "AUCTION_ENDED", "Esse leilão já foi encerrado.")
        if last_seen_cents != a.current:
            raise ProblemError(409, "BID_OUTDATED", "Alguém deu um lance antes de você.")
        if a.winner_id == bidder_id:
            raise ProblemError(409, "ALREADY_LEADING", "Seu lance já é o maior.")
        minimum = a.starting if a.current == 0 else a.current + a.increment
        if amount_cents < minimum:
            raise ProblemError(
                422, "BID_TOO_LOW", f"O lance mínimo agora é {minimum / 100:.2f}.".replace(".", ",")
            )
        extended = a.ends_at - now <= timedelta(seconds=WINDOW_SECONDS)
        if extended:
            a.ends_at += timedelta(seconds=EXTENSION_SECONDS)
            a.extensions += 1
        bids = self._bids[auction_id]
        for i, b in enumerate(bids):
            if b.status == "LEADING":
                bids[i] = replace(b, status="OUTBID")
        bid = BidData(self.store.new_id(), auction_id, bidder_id, amount_cents, "LEADING", now)
        bids.append(bid)
        self._keys[scoped] = bid.id
        a.current, a.winner_id = amount_cents, bidder_id
        return BidResult(bid, self._view(a, now), extended)

    async def run_jobs(self, now: datetime) -> None:
        for a in self._auctions.values():
            if a.status == "AGENDADO" and a.starts_at <= now:
                a.status = "ABERTO"
            if a.status == "ABERTO" and a.ends_at <= now:
                a.status = "ENCERRADO"
                bids = self._bids[a.id]
                for i, b in enumerate(bids):
                    if b.status == "LEADING":
                        bids[i] = replace(b, status="WON")


# ---------------------------------------------------------------- Postgres

_AUCTION_SQL = """
SELECT a.id, a.offer_id, o.title, COALESCE(o.approx_neighborhood, '') AS neighborhood,
       o.seller_id, a.status::text AS db_status, a.starting_price_cents, a.min_increment_cents,
       a.current_price_cents, a.winner_id, a.starts_at, a.ends_at, a.anti_sniping_extensions,
       (SELECT count(*) FROM public.bids b WHERE b.auction_id = a.id) AS bids_count,
       (SELECT count(DISTINCT b.bidder_id) FROM public.bids b WHERE b.auction_id = a.id)
         AS participants,
       now() AS server_time
  FROM public.auctions a JOIN public.offers o ON o.id = a.offer_id
"""

_BID_COLUMNS = "id, auction_id, bidder_id, amount_cents, status::text AS status, created_at"
_FUNCTION_ERROR = re.compile(r"^(\d{3}) ([A-Z_]+)")

# Erros do `place_bid` -> (status, código da API, mensagem)
_BID_ERRORS = {
    "AUCTION_NOT_FOUND": (404, "AUCTION_NOT_FOUND", "Esse leilão não existe ou foi cancelado."),
    "AUCTION_CLOSED": (409, "AUCTION_ENDED", "Esse leilão já foi encerrado."),
    "BID_OUTDATED": (409, "BID_OUTDATED", "Alguém deu um lance antes de você."),
    "ALREADY_LEADING": (409, "ALREADY_LEADING", "Seu lance já é o maior. Espere alguém cobrir."),
    "BID_TOO_LOW": (422, "BID_TOO_LOW", "Seu lance está abaixo do mínimo."),
    "ELIGIBILITY_FAILED": (
        403, "ELIGIBILITY_FAILED",
        "Para dar lances a conta precisa estar ativa, com KYC verificado e pontuação de confiança.",
    ),
    "INSUFFICIENT_COINS_OR_FROZEN": (
        409, "INSUFFICIENT_COINS_HOLD",
        "Você precisa de 5 moedas livres para dar um lance (ou a carteira está congelada).",
    ),
    "INVALID_IDEMPOTENCY_KEY": (422, "VALIDATION_ERROR", "Chave de idempotência inválida."),
}


def _uuid_or_none(value: str | None) -> uuid.UUID | None:
    try:
        return uuid.UUID(value) if value else None
    except ValueError:
        return None


def _auction(row: asyncpg.Record) -> AuctionData:
    status = row["db_status"]
    ended = status in ("ENCERRADO", "AGUARDANDO_RESGATE", "CANCELADO") or (
        status == "ABERTO" and row["ends_at"] <= row["server_time"]
    )
    public = "ENCERRADO" if ended else status
    return AuctionData(
        id=str(row["id"]), offer_id=str(row["offer_id"]), title=row["title"],
        neighborhood=row["neighborhood"], seller_id=str(row["seller_id"]), status=public,
        starting_price_cents=row["starting_price_cents"],
        min_increment_cents=row["min_increment_cents"],
        current_price_cents=row["current_price_cents"],
        winner_id=str(row["winner_id"]) if row["winner_id"] else None,
        starts_at=row["starts_at"], ends_at=row["ends_at"],
        extensions=row["anti_sniping_extensions"], bids_count=row["bids_count"],
        participants=row["participants"], server_time=row["server_time"],
        awaiting_pickup=status == "AGUARDANDO_RESGATE",
    )


def _bid(row: asyncpg.Record) -> BidData:
    return BidData(
        id=str(row["id"]), auction_id=str(row["auction_id"]), bidder_id=str(row["bidder_id"]),
        amount_cents=row["amount_cents"], status=row["status"], created_at=row["created_at"],
    )


class PostgresAuctionRepository:
    def __init__(self, pool: asyncpg.Pool) -> None:
        self.pool = pool

    async def get(self, auction_id: str) -> AuctionData | None:
        key = _uuid_or_none(auction_id)
        if key is None:
            return None
        row = await self.pool.fetchrow(f"{_AUCTION_SQL} WHERE a.id = $1", key)
        return _auction(row) if row else None

    async def list_bids(self, auction_id, offset, limit):
        key = _uuid_or_none(auction_id)
        if key is None:
            return [], False
        rows = await self.pool.fetch(
            f"SELECT {_BID_COLUMNS} FROM public.bids WHERE auction_id = $1"
            # Cada lance válido cobre o anterior: o maior valor é sempre o mais novo (e ainda
            # desempata lances gravados no mesmo instante).
            " ORDER BY amount_cents DESC, id DESC OFFSET $2 LIMIT $3",
            key, offset, limit + 1,
        )
        return [_bid(r) for r in rows[:limit]], len(rows) > limit

    async def create(self, seller_id, offer_id, starting_price_cents, min_increment_cents,
                     starts_at, ends_at, now) -> AuctionData:
        seller, offer_key = _uuid_or_none(seller_id), _uuid_or_none(offer_id)
        async with self.pool.acquire() as conn, conn.transaction():
            offer = None
            if offer_key is not None:
                offer = await conn.fetchrow(
                    "SELECT seller_id, status::text AS status FROM public.offers"
                    " WHERE id = $1 FOR UPDATE", offer_key,
                )
            if offer is None or offer["seller_id"] != seller:
                raise ProblemError(404, "NOT_FOUND", "Anúncio não encontrado.")
            if offer["status"] != "ATIVA":
                raise ProblemError(
                    409, "OFFER_NOT_AVAILABLE", "Só anúncio ativo pode ir para leilão."
                )
            if await conn.fetchval(
                "SELECT EXISTS (SELECT 1 FROM escrow.orders WHERE offer_id = $1"
                " AND status IN ('CREATED', 'AWAITING_MEETUP', 'IN_CUSTODY', 'DISPUTED'))",
                offer_key,
            ):
                raise ProblemError(
                    409, "OFFER_NOT_AVAILABLE",
                    "Esse anúncio tem uma negociação em andamento. Conclua ou cancele antes de leiloar.",
                )
            try:
                row = await conn.fetchrow(
                    "INSERT INTO public.auctions (offer_id, starting_price_cents,"
                    " min_increment_cents, starts_at, ends_at, status)"
                    " VALUES ($1, $2, $3, $4, $5,"
                    "   CASE WHEN $4 > now() + interval '1 minute'"
                    "        THEN 'AGENDADO' ELSE 'ABERTO' END::auction_status)"
                    " RETURNING id",
                    offer_key, starting_price_cents, min_increment_cents, starts_at, ends_at,
                )
            except asyncpg.UniqueViolationError as exc:
                raise ProblemError(
                    409, "AUCTION_ALREADY_EXISTS", "Esse anúncio já está em um leilão."
                ) from exc
            created = await conn.fetchrow(f"{_AUCTION_SQL} WHERE a.id = $1", row["id"])
        return _auction(created)

    async def place_bid(self, auction_id, bidder_id, amount_cents, last_seen_cents,
                        idempotency_key, now) -> BidResult:
        key, bidder = _uuid_or_none(auction_id), _uuid_or_none(bidder_id)
        if key is None or bidder is None:
            raise auction_not_found()
        # A chave do banco é única no sistema todo: o usuário entra na frente para duas
        # pessoas nunca "repetirem" o lance uma da outra.
        scoped = f"{bidder_id}:{idempotency_key}"
        claims = json.dumps({"sub": bidder_id, "role": "authenticated"})
        async with self.pool.acquire() as conn:
            try:
                async with conn.transaction():
                    # `auth.uid()` da função lê estas configurações (só valem nesta transação).
                    await conn.execute(
                        "SELECT set_config('request.jwt.claim.sub', $1, true),"
                        " set_config('request.jwt.claims', $2, true)",
                        bidder_id, claims,
                    )
                    raw = await conn.fetchval(
                        "SELECT private.place_bid($1, $2, $3, $4)::text",
                        key, amount_cents, last_seen_cents, scoped,
                    )
            except asyncpg.RaiseError as exc:
                raise self._translate(exc) from exc
            result = json.loads(raw)
            bid_id = uuid.UUID(result["bid_id"])
            bid = await conn.fetchrow(
                f"SELECT {_BID_COLUMNS} FROM public.bids WHERE id = $1", bid_id
            )
            auction = await conn.fetchrow(f"{_AUCTION_SQL} WHERE a.id = $1", key)
        return BidResult(
            _bid(bid), _auction(auction), bool(result.get("anti_sniping_extended", False))
        )

    @staticmethod
    def _translate(exc: asyncpg.RaiseError) -> ProblemError:
        match = _FUNCTION_ERROR.match(exc.message or "")
        known = _BID_ERRORS.get(match.group(2)) if match else None
        if known is None:
            return ProblemError(500, "INTERNAL_ERROR", "Não foi possível registrar o lance.")
        status, code, detail = known
        if code == "BID_TOO_LOW" and "minimum required=" in (exc.message or ""):
            minimum = int(exc.message.rsplit("=", 1)[1])
            detail = f"O lance mínimo agora é R$ {minimum / 100:,.2f}.".replace(",", "x").replace(
                ".", ","
            ).replace("x", ".")
        return ProblemError(status, code, detail)

    async def run_jobs(self, now: datetime) -> None:
        await self.pool.execute(
            "UPDATE public.auctions SET status = 'ABERTO', updated_at = now()"
            " WHERE status = 'AGENDADO' AND starts_at <= now()"
        )
        await self.pool.fetchval("SELECT private.sweep_close_expired_auctions()")
