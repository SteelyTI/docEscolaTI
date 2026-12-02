"""Propostas e contrapropostas (telas 023 e 024; regras de STY038 aplicadas a uma oferta)."""

from datetime import timedelta

from app.core.errors import ProblemError
from app.domain.models import (
    DeliveryMode,
    Offer,
    OfferStatus,
    Party,
    Proposal,
    ProposalStatus,
)
from app.repositories.proposals import NewProposal, ProposalRepository
from app.services.base import Context, not_found
from app.services.content_moderation import ensure_clean
from app.services.notifications import NotificationService


def _brl(cents: int) -> str:
    return f"R$ {cents / 100:,.2f}".replace(",", "x").replace(".", ",").replace("x", ".")


class ProposalService:
    def __init__(
        self, ctx: Context, repository: ProposalRepository, notifications: NotificationService
    ) -> None:
        self.ctx = ctx
        self.repository = repository
        self.notifications = notifications
        # Com banco, a varredura roda em segundo plano (`main.py`), não a cada requisição.
        self.expire_on_request = True

    def _expiry(self):
        return self.ctx.now() + timedelta(hours=self.ctx.settings.proposal_ttl_hours)

    def _ensure_open_offer(self, offer: Offer) -> None:
        if offer.status is not OfferStatus.ATIVA:
            raise ProblemError(409, "OFFER_NOT_AVAILABLE", "O anúncio não está disponível.")

    @staticmethod
    def _ensure_minimum(offer: Offer, amount_cents: int) -> None:
        """Abaixo do mínimo do vendedor a proposta é recusada na hora (STY038-RN02)."""
        if offer.min_price_cents is not None and amount_cents < offer.min_price_cents:
            raise ProblemError(
                422, "PROPOSAL_BELOW_MINIMUM",
                f"O vendedor aceita propostas a partir de {_brl(offer.min_price_cents)}.",
            )

    async def _offer(self, offer_id: str) -> Offer:
        offer = await self.repository.offer(offer_id)
        if offer is None:
            raise not_found("Anúncio")
        return offer

    async def create(
        self,
        buyer_id: str,
        offer_id: str,
        *,
        amount_cents: int,
        delivery_mode: DeliveryMode,
        trade_description: str | None = None,
        trade_value_cents: int = 0,
        safe_point_id: str | None = None,
        message: str | None = None,
        buyer_email: str | None = None,
    ) -> Proposal:
        await self.expire_due()
        offer = await self._offer(offer_id)
        if offer.seller_id == buyer_id:
            raise ProblemError(
                422, "OWN_OFFER", "Não é possível fazer proposta no próprio anúncio."
            )
        self._ensure_open_offer(offer)
        if not offer.allows_proposals:
            raise ProblemError(422, "PROPOSALS_NOT_ALLOWED", "O anúncio não aceita propostas.")
        if trade_description and not offer.allows_trade:
            raise ProblemError(422, "TRADE_NOT_ALLOWED", "O anúncio não aceita troca.")
        if bool(trade_description) != (trade_value_cents > 0):
            raise ProblemError(
                422, "VALIDATION_ERROR", "Informe juntos a peça de troca e o valor estimado dela."
            )
        if trade_value_cents >= amount_cents:
            raise ProblemError(
                422, "VALIDATION_ERROR", "A proposta precisa de uma parte em dinheiro."
            )
        self._ensure_minimum(offer, amount_cents)
        ensure_clean(message, "body.message", buyer_id)
        ensure_clean(trade_description, "body.tradeItem.description", buyer_id)

        now = self.ctx.now()
        proposal = await self.repository.create(
            NewProposal(
                offer_id=offer.id, buyer_id=buyer_id, buyer_email=buyer_email,
                seller_id=offer.seller_id, amount_cents=amount_cents,
                delivery_mode=delivery_mode, trade_description=trade_description,
                trade_value_cents=trade_value_cents, safe_point_id=safe_point_id,
                message=message, expires_at=self._expiry(), created_at=now,
            )
        )
        if proposal is None:
            raise ProblemError(
                409, "PROPOSAL_ALREADY_PENDING", "Você já tem uma proposta pendente neste anúncio."
            )
        self.notifications.notify(
            offer.seller_id, "PROPOSAL_RECEIVED", "Nova proposta recebida",
            f"Proposta de {_brl(amount_cents)} em “{offer.title}”. Válida por "
            f"{self.ctx.settings.proposal_ttl_hours} h.",
            reference=("PROPOSAL", proposal.id),
        )
        await self.notifications.flush()
        return proposal

    async def get(self, user_id: str, proposal_id: str) -> Proposal:
        await self.expire_due()
        proposal = await self.repository.get(proposal_id)
        if proposal is None or user_id not in (proposal.buyer_id, proposal.seller_id):
            raise not_found("Proposta")
        return proposal

    async def list_for(
        self, user_id: str, role: Party, status: ProposalStatus | None, offer_id: str | None
    ) -> list[Proposal]:
        await self.expire_due()
        return await self.repository.list_for(user_id, role, status, offer_id)

    async def latest_between(self, offer_id: str, buyer_id: str) -> Proposal | None:
        return await self.repository.latest_between(offer_id, buyer_id)

    @staticmethod
    def _role(proposal: Proposal, user_id: str) -> Party:
        return Party.COMPRADOR if user_id == proposal.buyer_id else Party.VENDEDOR

    async def _pending(self, user_id: str, proposal_id: str, *, my_turn: bool) -> Proposal:
        proposal = await self.get(user_id, proposal_id)
        if proposal.status is not ProposalStatus.PENDENTE:
            raise ProblemError(
                409, "PROPOSAL_NOT_PENDING",
                f"A proposta está {proposal.status.value.lower()}.",
            )
        if my_turn and proposal.awaiting is not self._role(proposal, user_id):
            raise ProblemError(
                409, "PROPOSAL_NOT_YOUR_TURN", "Aguarde a resposta da outra parte."
            )
        return proposal

    @staticmethod
    def _other(proposal: Proposal, user_id: str) -> str:
        return proposal.seller_id if user_id == proposal.buyer_id else proposal.buyer_id

    @staticmethod
    def _changed() -> ProblemError:
        return ProblemError(
            409, "PROPOSAL_NOT_PENDING", "A proposta mudou. Atualize e confira a situação."
        )

    async def counter(
        self, user_id: str, proposal_id: str, amount_cents: int, message: str | None
    ) -> Proposal:
        proposal = await self._pending(user_id, proposal_id, my_turn=True)
        offer = await self._offer(proposal.offer_id)
        self._ensure_open_offer(offer)
        if proposal.counter_rounds >= self.ctx.settings.proposal_max_counter_rounds:
            raise ProblemError(
                409, "COUNTER_LIMIT_REACHED",
                "Limite de contrapropostas atingido: aceite ou recuse.",
            )
        if amount_cents <= proposal.trade_value_cents:
            raise ProblemError(
                422, "VALIDATION_ERROR", "O valor precisa ser maior que o da peça de troca."
            )
        role = self._role(proposal, user_id)
        if role is Party.COMPRADOR:
            self._ensure_minimum(offer, amount_cents)
        ensure_clean(message, "body.message", user_id)

        updated = await self.repository.counter(
            proposal,
            amount_cents,
            message,
            Party.VENDEDOR if role is Party.COMPRADOR else Party.COMPRADOR,
            self._expiry(),
            self.ctx.now(),
        )
        if updated is None:
            raise self._changed()
        self.notifications.notify(
            self._other(updated, user_id), "PROPOSAL_COUNTERED", "Contraproposta recebida",
            f"Novo valor: {_brl(amount_cents)} em “{offer.title}”.",
            reference=("PROPOSAL", updated.id),
        )
        await self.notifications.flush()
        return updated

    async def accept(self, user_id: str, proposal_id: str) -> Proposal:
        proposal = await self._pending(user_id, proposal_id, my_turn=True)
        offer = await self._offer(proposal.offer_id)
        self._ensure_open_offer(offer)
        now = self.ctx.now()
        accepted, cancelled = await self.repository.accept(
            proposal, now + timedelta(hours=self.ctx.settings.reservation_ttl_hours), now
        )
        self._notify_cancelled(cancelled, "O anúncio foi reservado para outra proposta.")
        self.notifications.notify(
            self._other(accepted, user_id), "PROPOSAL_ACCEPTED", "Proposta aceita",
            f"“{offer.title}” reservado por {_brl(accepted.cash_amount_cents)}.",
            reference=("PROPOSAL", accepted.id),
        )
        await self.notifications.flush()
        return accepted

    async def reject(self, user_id: str, proposal_id: str) -> Proposal:
        """Quem deve responder recusa; quem fez a última oferta cancela."""
        proposal = await self._pending(user_id, proposal_id, my_turn=False)
        mine = proposal.awaiting is self._role(proposal, user_id)
        closed = await self.repository.close(
            proposal,
            ProposalStatus.RECUSADA if mine else ProposalStatus.CANCELADA,
            self.ctx.now(),
        )
        if closed is None:
            raise self._changed()
        self.notifications.notify(
            self._other(closed, user_id),
            f"PROPOSAL_{'REJECTED' if mine else 'CANCELLED'}",
            "Proposta recusada" if mine else "Proposta cancelada",
            f"Valor: {_brl(closed.amount_cents)}.",
            reference=("PROPOSAL", closed.id),
        )
        await self.notifications.flush()
        return closed

    def _notify_cancelled(self, proposals: list[Proposal], reason: str) -> None:
        for p in proposals:
            self.notifications.notify(
                p.buyer_id, "PROPOSAL_CANCELLED", "Proposta cancelada", reason,
                reference=("PROPOSAL", p.id),
            )

    def cancel_pending(self, offer: Offer, reason: str) -> None:
        """Usado pelo checkout, que ainda é em memória (vai para o banco na fase 2)."""
        pending = [
            p for p in self.ctx.store.proposals.values()
            if p.offer_id == offer.id and p.status is ProposalStatus.PENDENTE
        ]
        for p in pending:
            p.status = ProposalStatus.CANCELADA
            p.updated_at = self.ctx.now()
        self._notify_cancelled(pending, reason)

    def cancel_accepted(self, proposal_id: str | None) -> None:
        """Proposta de um pedido cancelado deixa de valer (versão em memória)."""
        proposal = self.ctx.store.proposals.get(proposal_id or "")
        if proposal and proposal.status is ProposalStatus.ACEITA:
            proposal.status = ProposalStatus.CANCELADA
            proposal.updated_at = self.ctx.now()

    async def expire_due(self) -> None:
        """Sem resposta em 24 h a proposta cai (STY038-RN06); reserva não paga é liberada."""
        expired, released = await self.repository.expire(self.ctx.now())
        for p in expired:
            for user_id in (p.buyer_id, p.seller_id):
                self.notifications.notify(
                    user_id, "PROPOSAL_EXPIRED", "Proposta expirada",
                    f"A proposta de {_brl(p.amount_cents)} venceu sem resposta.",
                    reference=("PROPOSAL", p.id),
                )
        for r in released:
            for user_id in filter(None, (r.buyer_id, r.seller_id)):
                self.notifications.notify(
                    user_id, "RESERVATION_EXPIRED", "Reserva expirada",
                    f"O prazo de pagamento de “{r.title}” terminou.",
                    reference=("OFFER", r.offer_id),
                )
        if expired or released:
            await self.notifications.flush()
