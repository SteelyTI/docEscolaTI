"""Montagem dos serviços de negócio."""

import logging

from app.core.config import Settings
from app.domain.store import MemoryStore
from app.repositories.chat import InMemoryChatRepository
from app.security.qr_signature import QrSigner
from app.services.base import Clock, Context, utc_now
from app.services.chat import ChatService, MemoryOfferLookup
from app.services.complaints import ComplaintService
from app.services.disputes import DisputeService
from app.services.gateway import SandboxGateway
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
        self.notifications = NotificationService(ctx)
        self.wallet = WalletService(ctx)
        self.offers = OfferService(ctx, self.notifications)
        self.proposals = ProposalService(ctx, self.offers, self.notifications)
        # Com banco, `main.py` troca o repositório e a consulta de anúncios do chat.
        self.chat = ChatService(
            ctx,
            InMemoryChatRepository(ctx.store),
            MemoryOfferLookup(self.offers),
            self.notifications,
        )
        self.gateway = SandboxGateway(settings.payment_gateway_provider)
        self.orders = OrderService(
            ctx, self.offers, self.proposals, self.wallet, self.notifications, self.gateway
        )
        self.meetups = MeetupService(ctx, self.orders, self.notifications, _build_signer(settings))
        self.disputes = DisputeService(ctx, self.orders, self.notifications)
        self.complaints = ComplaintService(ctx)

    def run_due_jobs(self) -> None:
        """Substitui o `pg_cron` (ADR-16) enquanto o armazenamento é em memória."""
        self.proposals.expire_due()
        self.offers.expire_reservations()
        self.meetups.expire_due()
        self.disputes.sweep_revelia()
        self.orders.release_due()
        self.wallet.expire_lots()
