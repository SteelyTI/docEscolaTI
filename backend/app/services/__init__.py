"""Montagem dos serviços de negócio."""

import logging

from app.core.config import Settings
from app.domain.store import MemoryStore
from app.repositories.chat import InMemoryChatRepository
from app.repositories.deletions import DeletionRepository, InMemoryDeletionRepository
from app.repositories.notifications import InMemoryNotificationRepository
from app.repositories.profiles import InMemoryProfileDirectory, ProfileDirectory
from app.repositories.proposals import InMemoryProposalRepository
from app.repositories.reviews import InMemoryReviewRepository, ReviewRepository
from app.security.qr_signature import QrSigner
from app.services.auctions import AuctionService
from app.services.base import Clock, Context, utc_now
from app.services.chat import ChatService, MemoryOfferLookup
from app.services.commerce import (
    Balances,
    MemoryBalances,
    MemoryRewards,
    MemorySales,
    Rewards,
    Sales,
)
from app.services.complaints import ComplaintService
from app.services.dispute_store import Cases, MemoryCases
from app.services.disputes import DisputeService
from app.services.gateway import SandboxGateway
from app.services.impact import EsgService, OngService
from app.services.meetups import MeetupService
from app.services.notifications import NotificationService
from app.services.offers import OfferService
from app.services.orders import OrderService
from app.services.proposals import ProposalService
from app.services.wallet import WalletService

logger = logging.getLogger("steely")


def _build_signer(settings: Settings) -> QrSigner | None:
    if settings.qr_signing_private_key:
        return QrSigner.from_base64(settings.qr_signing_private_key)
    if settings.environment == "local":
        return QrSigner.ephemeral()  # muda a cada reinício
    logger.warning("QR_SIGNING_PRIVATE_KEY ausente: o QR Code ficará indisponível.")
    return None


class Services:
    def __init__(
        self, settings: Settings, store: MemoryStore | None = None, clock: Clock = utc_now
    ) -> None:
        ctx = Context(settings, store or MemoryStore(), clock)
        self.ctx = ctx
        # Com banco, `main.py` troca os repositórios e a consulta de anúncios do chat.
        self.notifications = NotificationService(
            ctx, InMemoryNotificationRepository(ctx.store)
        )
        self.esg = EsgService(ctx)
        self.ong = OngService(ctx)
        self.wallet = WalletService(ctx)
        self.offers = OfferService(ctx, self.notifications)
        self.proposals = ProposalService(
            ctx, InMemoryProposalRepository(ctx.store, self.offers), self.notifications
        )
        self.chat = ChatService(
            ctx,
            InMemoryChatRepository(ctx.store),
            MemoryOfferLookup(self.offers),
            self.notifications,
        )
        self.gateway = SandboxGateway(
            settings.payment_gateway_provider,
            stripe_secret_key=settings.stripe_secret_key,
        )
        self.orders = OrderService(
            ctx, self.offers, self.proposals, self.wallet, self.notifications, self.gateway
        )
        self.meetups = MeetupService(ctx, self.orders, self.notifications, _build_signer(settings))
        self.disputes = DisputeService(ctx, self.orders, self.notifications)
        self.complaints = ComplaintService(ctx)
        self.auctions = AuctionService(ctx)
        # O que as rotas de pedido e carteira usam; com banco, `main.py` os troca.
        self.sales: Sales = MemorySales(self)
        self.profiles: ProfileDirectory = InMemoryProfileDirectory()
        self.reviews: ReviewRepository = InMemoryReviewRepository()
        self.deletions: DeletionRepository = InMemoryDeletionRepository(ctx.now)
        self.balances: Balances = MemoryBalances(self)
        self.rewards: Rewards = MemoryRewards(self)
        self.cases: Cases = MemoryCases(self.disputes)
        self.chat.has_order = lambda offer, buyer: self.sales.has_order(offer, buyer)

    async def run_request_jobs(self) -> None:
        """Varreduras feitas a cada requisição."""
        if self.proposals.expire_on_request:
            await self.proposals.expire_due()
        if self.auctions.sweep_on_request:
            await self.auctions.run_jobs()
        self.run_due_jobs()

    def run_due_jobs(self) -> None:
        """Substitui o `pg_cron` (ADR-16) no que ainda está em memória."""
        self.offers.expire_reservations()
        self.meetups.expire_due()
        self.disputes.sweep_revelia()
        self.orders.release_due()
        self.wallet.expire_lots()
