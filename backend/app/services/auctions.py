"""Leilões e lances (ADR-15, STY037). As regras de dinheiro e moedas estão no banco."""

from datetime import timedelta

from app.core.errors import ProblemError
from app.repositories.auctions import (
    AuctionData,
    AuctionRepository,
    BidData,
    BidResult,
    InMemoryAuctionRepository,
    auction_not_found,
)
from app.services.base import Context
from app.services.content_moderation import ensure_clean

MIN_INCREMENT_CENTS = 500
MIN_DURATION = timedelta(hours=1)
MAX_DURATION = timedelta(days=7, minutes=1)


class AuctionService:
    def __init__(self, ctx: Context, repository: AuctionRepository | None = None) -> None:
        self.ctx = ctx
        self.repository: AuctionRepository = repository or InMemoryAuctionRepository(
            ctx.store, ctx.now
        )
        # Com banco, a varredura de fundo cuida de abrir e fechar; sem banco, a cada requisição.
        self.sweep_on_request = True

    async def create(
        self, seller_id: str, offer_id: str, title: str, starting_price_cents: int,
        min_increment_cents: int, starts_at, ends_at,
    ) -> AuctionData:
        errors: list[dict] = []
        if len(title.strip()) < 5:
            errors.append({"field": "title", "message": "Título muito curto"})
        if starting_price_cents <= 0:
            errors.append({"field": "startingPriceCents", "message": "Lance inicial inválido"})
        if min_increment_cents < MIN_INCREMENT_CENTS:
            errors.append(
                {"field": "minIncrementCents", "message": "Incremento mínimo de R$ 5,00"}
            )
        if ends_at <= starts_at:
            errors.append(
                {"field": "endsAt", "message": "O encerramento tem que ser depois da abertura"}
            )
        elif ends_at - starts_at > MAX_DURATION:
            errors.append({"field": "endsAt", "message": "O leilão dura no máximo 7 dias"})
        elif ends_at - starts_at < MIN_DURATION:
            errors.append({"field": "endsAt", "message": "O leilão dura no mínimo 1 hora"})
        if errors:
            raise ProblemError(
                422, "VALIDATION_ERROR", errors[0]["message"], errors=errors,
                title="Dados inválidos",
            )
        ensure_clean(title, "title", seller_id)
        return await self.repository.create(
            seller_id, offer_id, starting_price_cents, min_increment_cents, starts_at, ends_at,
            self.ctx.now(),
        )

    async def get(self, auction_id: str) -> AuctionData:
        auction = await self.repository.get(auction_id)
        if auction is None:
            raise auction_not_found()
        if auction.status == "AGENDADO" and auction.starts_at <= auction.server_time:
            await self.repository.run_jobs(self.ctx.now())  # abre sem esperar a varredura
            auction = await self.repository.get(auction_id) or auction
        return auction

    async def bids(
        self, auction_id: str, offset: int, limit: int
    ) -> tuple[list[BidData], bool]:
        await self.get(auction_id)
        return await self.repository.list_bids(auction_id, offset, limit)

    async def bid(
        self, auction_id: str, user_id: str, amount_cents: int, last_seen_cents: int | None,
        idempotency_key: str,
    ) -> BidResult:
        auction = await self.get(auction_id)
        if auction.status == "AGENDADO":
            raise ProblemError(409, "AUCTION_NOT_STARTED", "Esse leilão ainda não começou.")
        if auction.status != "ABERTO":
            raise ProblemError(409, "AUCTION_ENDED", "Esse leilão já foi encerrado.")
        if auction.seller_id == user_id:
            raise ProblemError(
                422, "OWN_AUCTION", "Você não pode dar lance no seu próprio leilão."
            )
        # Sem `lastSeenBid` o app vê o valor atual; o banco exige o valor que a pessoa viu.
        seen = auction.current_price_cents if last_seen_cents is None else last_seen_cents
        return await self.repository.place_bid(
            auction_id, user_id, amount_cents, seen, idempotency_key, self.ctx.now()
        )

    async def run_jobs(self) -> None:
        await self.repository.run_jobs(self.ctx.now())
