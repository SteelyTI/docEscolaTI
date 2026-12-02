"""Leilões e lances (telas 042 e 043; ADR-15, STY037)."""

import time
from collections import deque
from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, Header, Query, Request, status
from pydantic import Field

from app.api.deps import Idempotent, Svc, User
from app.core.errors import ProblemError
from app.core.schemas import CamelModel, Page, PageMeta, RequestModel
from app.repositories.auctions import (
    EXTENSION_SECONDS,
    MAX_EXTENSIONS,
    WINDOW_SECONDS,
    AuctionData,
    BidData,
    next_bid_cents,
)
from app.repositories.profiles import FALLBACK_NAME

router = APIRouter(tags=["leiloes"])

# Depois de 2 lances em 60 s a pessoa precisa resolver o captcha (STY037-RN05).
_CAPTCHA_AFTER = 2
_CAPTCHA_WINDOW = 60.0


class AuctionIn(RequestModel):
    offer_id: str = Field(min_length=1, max_length=64)
    title: str = Field(max_length=120)
    starting_price_cents: int = Field(strict=True)
    min_increment_cents: int = Field(strict=True)
    starts_at: datetime
    ends_at: datetime
    anti_sniping: bool = True


class BidIn(RequestModel):
    amount_cents: int = Field(strict=True, gt=0)
    last_seen_bid: int | None = Field(
        None, strict=True, ge=0,
        description="Valor vigente que a pessoa viu; se mudou, o lance é recusado (409 BID_OUTDATED)",
    )


class SellerOut(CamelModel):
    id: str
    display_name: str
    verified: bool


class AntiSnipingOut(CamelModel):
    enabled: bool
    window_seconds: int
    extension_seconds: int
    max_extensions: int


class WinnerOut(CamelModel):
    display_name: str
    amount_cents: int
    is_me: bool


class AuctionOut(CamelModel):
    id: str
    offer_id: str
    title: str
    neighborhood: str
    seller: SellerOut
    status: str = Field(description="AGENDADO, ABERTO ou ENCERRADO")
    starting_price_cents: int
    min_increment_cents: int
    current_price_cents: int
    min_next_bid_cents: int
    bids_count: int
    participants: int
    starts_at: datetime
    ends_at: datetime
    anti_sniping: AntiSnipingOut
    extensions: int
    is_seller: bool
    is_leading: bool
    winner: WinnerOut | None = None
    awaiting_pickup: bool = Field(description="Encerrado com vencedor que ainda vai retirar")
    server_time: datetime


class BidOut(CamelModel):
    id: str
    bidder_name: str
    mine: bool
    amount_cents: int
    status: str
    created_at: datetime


class BidResultOut(CamelModel):
    bid: BidOut
    auction: AuctionOut
    extended: bool = Field(description="O lance caiu nos últimos 3 min e prorrogou o fim")


def mask(name: str) -> str:
    """`Lucas M.` vira `L*** M.`: o primeiro nome não aparece inteiro para quem não é a pessoa."""
    first, *rest = name.split()
    return " ".join([first[0] + "***", *rest])


async def _names(services, ids: set[str]) -> dict[str, str]:
    found = await services.profiles.get_many(sorted(ids))
    return {i: found[i].display_name if i in found else FALLBACK_NAME for i in ids}


async def auction_out(services, auction: AuctionData, viewer: str) -> AuctionOut:
    ids = {auction.seller_id} | ({auction.winner_id} if auction.winner_id else set())
    profiles = await services.profiles.get_many(sorted(ids))
    names = await _names(services, ids)
    seller = auction.seller_id
    ended = auction.status == "ENCERRADO"
    winner = None
    if ended and auction.winner_id:
        me = auction.winner_id == viewer
        winner = WinnerOut(
            display_name="Você" if me else mask(names[auction.winner_id]),
            amount_cents=auction.current_price_cents, is_me=me,
        )
    return AuctionOut(
        id=auction.id, offer_id=auction.offer_id, title=auction.title,
        neighborhood=auction.neighborhood,
        seller=SellerOut(
            id=seller, display_name="Você" if seller == viewer else names[seller],
            verified=profiles[seller].verified if seller in profiles else False,
        ),
        status=auction.status, starting_price_cents=auction.starting_price_cents,
        min_increment_cents=auction.min_increment_cents,
        current_price_cents=auction.current_price_cents,
        min_next_bid_cents=next_bid_cents(auction), bids_count=auction.bids_count,
        participants=auction.participants, starts_at=auction.starts_at, ends_at=auction.ends_at,
        anti_sniping=AntiSnipingOut(
            enabled=True, window_seconds=WINDOW_SECONDS, extension_seconds=EXTENSION_SECONDS,
            max_extensions=MAX_EXTENSIONS,
        ),
        extensions=auction.extensions, is_seller=seller == viewer,
        is_leading=auction.winner_id == viewer and auction.status == "ABERTO",
        winner=winner, awaiting_pickup=auction.awaiting_pickup, server_time=auction.server_time,
    )


async def bids_out(services, bids: list[BidData], viewer: str) -> list[BidOut]:
    names = await _names(services, {b.bidder_id for b in bids})
    return [
        BidOut(
            id=b.id, bidder_name="Você" if b.bidder_id == viewer else mask(names[b.bidder_id]),
            mine=b.bidder_id == viewer, amount_cents=b.amount_cents, status=b.status,
            created_at=b.created_at,
        )
        for b in bids
    ]


async def _require_captcha(request: Request, user_id: str, token: str | None) -> None:
    attempts: dict[str, deque[float]] = request.app.state.__dict__.setdefault("bid_attempts", {})
    now = time.monotonic()
    recent = attempts.setdefault(user_id, deque())
    while recent and now - recent[0] > _CAPTCHA_WINDOW:
        recent.popleft()
    if len(recent) >= _CAPTCHA_AFTER:
        ip = request.client.host if request.client else None
        await request.app.state.captcha_gate.require(token, ip)
        recent.clear()
    recent.append(now)


@router.post(
    "/auctions", status_code=status.HTTP_201_CREATED, response_model=AuctionOut,
    summary="Cria um leilão para um anúncio ativo meu", dependencies=[Idempotent],
)
async def create_auction(body: AuctionIn, user: User, services: Svc):
    auction = await services.auctions.create(
        user.id, body.offer_id, body.title, body.starting_price_cents,
        body.min_increment_cents, body.starts_at, body.ends_at,
    )
    return await auction_out(services, auction, user.id)


@router.get("/auctions/{auction_id}", response_model=AuctionOut, summary="Detalhe do leilão")
async def get_auction(auction_id: str, user: User, services: Svc):
    return await auction_out(services, await services.auctions.get(auction_id), user.id)


@router.get(
    "/auctions/{auction_id}/bids", response_model=Page[BidOut],
    summary="Lances do leilão, do mais novo para o mais antigo",
)
async def list_bids(
    auction_id: str, user: User, services: Svc,
    limit: Annotated[int, Query(ge=1, le=50)] = 10,
    cursor: Annotated[str | None, Query(description="`meta.nextCursor` da página anterior")] = None,
):
    try:
        offset = int(cursor) if cursor else 0
        if offset < 0:
            raise ValueError
    except ValueError as exc:
        raise ProblemError(422, "VALIDATION_ERROR", "Cursor de paginação inválido.") from exc
    bids, has_more = await services.auctions.bids(auction_id, offset, limit)
    return Page[BidOut](
        data=await bids_out(services, bids, user.id),
        meta=PageMeta(
            next_cursor=str(offset + limit) if has_more else None, limit=limit, has_more=has_more
        ),
    )


@router.post(
    "/auctions/{auction_id}/bids", status_code=status.HTTP_201_CREATED,
    response_model=BidResultOut, summary="Dá um lance",
    description="Reserva 5 moedas (devolvidas se outro cobrir). `lastSeenBid` evita cobrir um "
    "valor que já mudou. A partir do 3º lance em 1 minuto exige `X-Turnstile-Token`.",
    dependencies=[Idempotent],
)
async def place_bid(
    auction_id: str, body: BidIn, request: Request, user: User, services: Svc,
    idempotency_key: Annotated[str, Header(alias="Idempotency-Key")],
    turnstile_token: Annotated[str | None, Header(alias="X-Turnstile-Token")] = None,
):
    await _require_captcha(request, user.id, turnstile_token)
    try:
        result = await services.auctions.bid(
            auction_id, user.id, body.amount_cents, body.last_seen_bid, idempotency_key
        )
    except ProblemError as exc:
        if exc.code != "BID_OUTDATED":
            raise
        # O app mostra o estado atual para a pessoa decidir se cobre (ADR-15).
        current = await auction_out(services, await services.auctions.get(auction_id), user.id)
        exc.extensions = {"auction": current.model_dump(by_alias=True, mode="json")}
        raise
    return BidResultOut(
        bid=(await bids_out(services, [result.bid], user.id))[0],
        auction=await auction_out(services, result.auction, user.id),
        extended=result.extended,
    )
