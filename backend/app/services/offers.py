"""Consulta e reserva de anúncios.

O cadastro de ofertas é de outro módulo (STY016): aqui só há o que a negociação usa.
"""

from datetime import timedelta

from app.domain.models import Offer, OfferStatus, ProposalStatus
from app.services.base import Context, not_found
from app.services.notifications import NotificationService


class OfferService:
    def __init__(self, ctx: Context, notifications: NotificationService) -> None:
        self.ctx = ctx
        self.notifications = notifications

    def add(self, offer: Offer) -> Offer:
        self.ctx.store.offers[offer.id] = offer
        return offer

    def get(self, offer_id: str) -> Offer:
        offer = self.ctx.store.offers.get(offer_id)
        if offer is None:
            raise not_found("Anúncio")
        return offer

    def reserve(self, offer: Offer, buyer_id: str, amount_cents: int, proposal_id: str) -> None:
        offer.status = OfferStatus.RESERVADA
        offer.reserved_for = buyer_id
        offer.reserved_amount_cents = amount_cents
        offer.reserved_proposal_id = proposal_id
        offer.reserved_until = self.ctx.now() + timedelta(
            hours=self.ctx.settings.reservation_ttl_hours
        )

    def expire_reservations(self) -> None:
        """Reserva aceita e não paga volta para o catálogo."""
        now = self.ctx.now()
        for offer in self.ctx.store.offers.values():
            if offer.status is not OfferStatus.RESERVADA or offer.reserved_until is None:
                continue
            if offer.reserved_until > now:
                continue
            buyer = offer.reserved_for
            proposal = self.ctx.store.proposals.get(offer.reserved_proposal_id or "")
            if proposal:
                proposal.status = ProposalStatus.EXPIRADA
                proposal.updated_at = now
            offer.status = OfferStatus.ATIVA
            offer.reserved_for = offer.reserved_proposal_id = None
            offer.reserved_amount_cents = offer.reserved_until = None
            for user_id in filter(None, (buyer, offer.seller_id)):
                self.notifications.notify(
                    user_id, "RESERVATION_EXPIRED", "Reserva expirada",
                    f"O prazo de pagamento de “{offer.title}” terminou.",
                    reference=("OFFER", offer.id),
                )
