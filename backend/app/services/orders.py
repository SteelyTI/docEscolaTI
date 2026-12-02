"""Checkout, pedidos e custódia no gateway sandbox (ADR-03 + EDTS-455; telas 028 a 031).

O comprador paga por PIX ou cartão, com desconto parcial em moedas, e o valor fica retido.
O prazo de 7 dias só começa quando o servidor recebe a confirmação da entrega (ADR-23) e a
liberação é recusada se houver disputa aberta.
"""

from dataclasses import dataclass
from datetime import timedelta

from app.core.config import Settings
from app.core.errors import ProblemError
from app.domain.models import (
    CustodyReleaseStatus,
    EntryType,
    Escrow,
    EscrowFinalType,
    EscrowStatus,
    Offer,
    OfferStatus,
    Order,
    OrderStatus,
    Party,
    PaymentMethod,
    TimelineEvent,
)
from app.services import sale_notices as notices
from app.services.base import Context, not_found
from app.services.gateway import SandboxGateway
from app.services.notifications import NotificationService
from app.services.offers import OfferService
from app.services.proposals import ProposalService
from app.services.wallet import COIN_VALUE_CENTS, WalletService


@dataclass(frozen=True)
class Quote:
    offer: Offer
    amount_cents: int
    proposal_id: str | None


def coin_discount_limit(settings: Settings, amount_cents: int) -> int:
    """Teto de moedas por compra: percentual do valor ou máximo fixo, o que for menor."""
    by_percent = amount_cents * settings.coin_discount_max_percent // 100 // COIN_VALUE_CENTS
    return min(by_percent, settings.coin_discount_max_coins)


def ensure_within_limit(settings: Settings, amount_cents: int, coins: int) -> None:
    limit = coin_discount_limit(settings, amount_cents)
    if coins > limit:
        raise ProblemError(
            422, "COIN_DISCOUNT_LIMIT_EXCEEDED",
            f"Nesta compra o desconto vai até {limit} moedas.",
        )


def insufficient_coins() -> ProblemError:
    return ProblemError(409, "INSUFFICIENT_BALANCE", "Moedas insuficientes.")


def ensure_payment(
    quote_amount: int,
    quote_proposal: str | None,
    proposal_id: str | None,
    coins_discount: int,
    expected_amount_cents: int,
) -> int:
    """Confere a proposta e o total exibido ao comprador; devolve o valor a pagar."""
    if proposal_id is not None and proposal_id != quote_proposal:
        raise ProblemError(
            409, "PROPOSAL_NOT_ACCEPTED", "Esta proposta não está aceita para o anúncio."
        )
    if quote_amount <= 0:
        raise ProblemError(422, "VALIDATION_ERROR", "O anúncio não tem valor a pagar.")
    payable = quote_amount - coins_discount * COIN_VALUE_CENTS
    if expected_amount_cents != payable:
        raise ProblemError(
            409, "PRICE_CHANGED",
            f"O total a pagar é de {payable} centavos. Confira e confirme de novo.",
        )
    return payable


def own_offer() -> ProblemError:
    return ProblemError(422, "OWN_OFFER", "Não é possível comprar o próprio anúncio.")


def offer_unavailable() -> ProblemError:
    return ProblemError(409, "OFFER_NOT_AVAILABLE", "O anúncio não está disponível.")


def not_cancellable() -> ProblemError:
    return ProblemError(
        409, "ORDER_NOT_CANCELLABLE", "Só é possível cancelar antes da entrega."
    )


class OrderService:
    def __init__(
        self,
        ctx: Context,
        offers: OfferService,
        proposals: ProposalService,
        wallet: WalletService,
        notifications: NotificationService,
        gateway: SandboxGateway,
    ) -> None:
        self.ctx = ctx
        self.offers = offers
        self.proposals = proposals
        self.wallet = wallet
        self.notifications = notifications
        self.gateway = gateway

    def coin_discount_limit(self, amount_cents: int) -> int:
        return coin_discount_limit(self.ctx.settings, amount_cents)

    def max_coin_discount(self, buyer_id: str, amount_cents: int) -> int:
        """Quanto este comprador consegue usar agora."""
        if self.wallet.get(buyer_id).is_frozen:
            return 0
        return min(self.coin_discount_limit(amount_cents), self.wallet.spendable_coins(buyer_id))

    def _ensure_discount(self, buyer_id: str, amount_cents: int, coins: int) -> None:
        if coins == 0:
            return
        ensure_within_limit(self.ctx.settings, amount_cents, coins)
        self.wallet.ensure_usable(buyer_id)
        if coins > self.wallet.spendable_coins(buyer_id):
            raise insufficient_coins()

    def quote(self, buyer_id: str, offer_id: str) -> Quote:
        """Quanto este comprador paga agora: preço do anúncio ou valor da proposta aceita."""
        offer = self.offers.get(offer_id)
        if offer.seller_id == buyer_id:
            raise own_offer()
        taken = any(
            o.offer_id == offer_id and o.status is not OrderStatus.CANCELLED
            for o in self.ctx.store.orders.values()
        )
        if not taken:
            if offer.status is OfferStatus.ATIVA:
                return Quote(offer, offer.price_cents, None)
            if offer.status is OfferStatus.RESERVADA and offer.reserved_for == buyer_id:
                return Quote(offer, offer.reserved_amount_cents, offer.reserved_proposal_id)
        raise offer_unavailable()

    def checkout(
        self,
        buyer_id: str,
        offer_id: str,
        *,
        payment_method: PaymentMethod,
        expected_amount_cents: int,
        proposal_id: str | None = None,
        coins_discount: int = 0,
    ) -> Order:
        quote = self.quote(buyer_id, offer_id)
        self._ensure_discount(buyer_id, quote.amount_cents, coins_discount)
        payable = ensure_payment(
            quote.amount_cents, quote.proposal_id, proposal_id, coins_discount,
            expected_amount_cents,
        )

        store = self.ctx.store
        now = self.ctx.now()
        offer = quote.offer
        order = Order(
            id=store.new_id(), seq=store.next_seq(), number=store.next_order_number(),
            offer_id=offer.id, offer_title=offer.title, buyer_id=buyer_id,
            seller_id=offer.seller_id, proposal_id=quote.proposal_id,
            amount_cents=quote.amount_cents, paid_cents=payable,
            coins_discount_used=coins_discount, payment_method=payment_method, created_at=now,
        )
        # Cobra primeiro: se o gateway falhar, nenhuma moeda é gasta (STY044-RN03).
        transaction_id = self.gateway.charge(order.number, payable, payment_method)
        if coins_discount:
            self.wallet.debit_coins_fifo(
                buyer_id, coins_discount, EntryType.SERVICE_DISCOUNT,
                f"Desconto na compra {order.number}", ("ORDER", order.id),
            )
        self.wallet.hold_purchase(order)
        store.orders[order.id] = order
        store.escrows[order.id] = Escrow(
            id=store.new_id(), order_id=order.id, amount_cents=order.amount_cents, held_at=now,
            gateway_provider=self.gateway.provider, gateway_transaction_id=transaction_id,
        )
        offer.status = OfferStatus.RESERVADA
        offer.reserved_for = buyer_id
        offer.reserved_amount_cents = order.amount_cents
        offer.reserved_proposal_id = quote.proposal_id
        offer.reserved_until = None  # pago: a reserva não expira mais
        self.proposals.cancel_pending(offer, "O anúncio foi vendido.")
        self.add_event(order, "PAYMENT_HELD", "Pagamento confirmado e retido em custódia")
        notices.order_created(self.notifications, order)
        return order

    def cancel(self, user_id: str, order_id: str, reason: str | None) -> Order:
        """Desfaz o pedido antes da entrega: estorna o pago, devolve as moedas e reabre o
        anúncio. Quem chama encerra o encontro (`MeetupService.release_order`)."""
        order = self.get(user_id, order_id)
        if order.status is OrderStatus.CANCELLED:
            return order
        if order.status is not OrderStatus.AWAITING_MEETUP:
            raise not_cancellable()
        now = self.ctx.now()
        escrow = self.escrow(order)
        self.gateway.refund(escrow.gateway_transaction_id)
        self.wallet.refund_purchase(order, "cancelada antes da entrega")
        self.wallet.return_discount_coins(order)
        escrow.status = EscrowStatus.ESTORNADO
        escrow.custody_release_status = CustodyReleaseStatus.ESTORNADO_GATEWAY
        escrow.finalized_at = now
        escrow.final_type = EscrowFinalType.ESTORNO
        order.status = OrderStatus.CANCELLED
        offer = self.offers.get(order.offer_id)
        offer.status = OfferStatus.ATIVA
        offer.reserved_for = offer.reserved_proposal_id = None
        offer.reserved_amount_cents = offer.reserved_until = None
        self.proposals.cancel_accepted(order.proposal_id)
        self.add_event(
            order, "ORDER_CANCELLED_BEFORE_DELIVERY",
            reason or "Pedido cancelado antes da entrega",
        )
        notices.order_cancelled(self.notifications, order, user_id)
        return order

    def add_event(self, order: Order, code: str, label: str) -> None:
        order.timeline.append(TimelineEvent(code, label, self.ctx.now()))

    def get(self, user_id: str, order_id: str) -> Order:
        order = self.ctx.store.orders.get(order_id)
        if order is None or user_id not in (order.buyer_id, order.seller_id):
            raise not_found("Pedido")
        return order

    def list_for(self, user_id: str, role: Party, status: OrderStatus | None) -> list[Order]:
        attr = "seller_id" if role is Party.VENDEDOR else "buyer_id"
        return [
            o for o in self.ctx.store.orders.values()
            if getattr(o, attr) == user_id and (status is None or o.status is status)
        ]

    def escrow(self, order: Order) -> Escrow:
        return self.ctx.store.escrows[order.id]

    def mark_delivered(self, order: Order) -> None:
        """Chamado após validar o QR Code. `delivered_at` é sempre o relógio do servidor."""
        now = self.ctx.now()
        escrow = self.escrow(order)
        order.status = OrderStatus.IN_CUSTODY
        order.delivered_at = now
        escrow.custody_releases_at = now + timedelta(days=self.ctx.settings.custody_days)
        escrow.custody_release_status = CustodyReleaseStatus.EM_GARANTIA_7D
        self.offers.get(order.offer_id).status = OfferStatus.VENDIDA
        order.cashback_coins = self.wallet.hold_cashback(order)
        self.add_event(order, "DELIVERED", "Entrega confirmada por QR Code")
        notices.delivery_confirmed(self.notifications, self.ctx.settings, order)

    def release_due(self) -> None:
        """Equivale à varredura `sweep_custodia_7d` (ADR-16): idempotente por estado."""
        now = self.ctx.now()
        for order in self.ctx.store.orders.values():
            escrow = self.escrow(order)
            if (
                escrow.status is not EscrowStatus.RETIDO
                or escrow.custody_releases_at is None
                or escrow.custody_releases_at > now
                or order.has_open_dispute
            ):
                continue
            self.gateway.release(escrow.gateway_transaction_id)
            self.wallet.release_sale(order)
            self.wallet.release_cashback(order)
            escrow.status = EscrowStatus.LIBERADO
            escrow.custody_release_status = CustodyReleaseStatus.LIBERADO_GATEWAY
            escrow.finalized_at = now
            escrow.final_type = EscrowFinalType.LIBERACAO_AUTOMATICA
            order.status = OrderStatus.COMPLETED
            order.completed_at = now
            self.offers.get(order.offer_id).status = OfferStatus.FINALIZADA
            self.add_event(order, "ESCROW_RELEASED", "Valor liberado ao vendedor")
            notices.escrow_released(self.notifications, order)

    def ensure_resolvable(self, order: Order, refund: bool, level: int) -> None:
        """Antes de decidir o nível 2, confere que a reversão do nível 1 é possível."""
        status = self.escrow(order).status
        if level > 1 and refund and status is EscrowStatus.LIBERADO:
            self.wallet.ensure_reversible_release(order)
        elif level > 1 and not refund and status is EscrowStatus.ESTORNADO:
            self.wallet.ensure_reversible_refund(order)

    def _finish_dispute(self, order: Order, status: OrderStatus, code: str, label: str) -> None:
        now = self.ctx.now()
        order.status = status
        order.completed_at = now
        order.has_open_dispute = False
        self.offers.get(order.offer_id).status = OfferStatus.FINALIZADA
        self.add_event(order, code, label)

    def resolve_release_early(self, order: Order, level: int = 1) -> None:
        """Decisão da mesa de arbitragem favorável ao vendedor (ADR-06): libera a custódia
        antes do fim da garantia de 7 dias. No nível 2, se o nível 1 tinha estornado, devolve
        ao vendedor o que saiu do comprador. Idempotente: sem efeito se nada mudou."""
        escrow = self.escrow(order)
        if level > 1 and escrow.status is EscrowStatus.ESTORNADO:
            self.wallet.reverse_refund(order)
            self.gateway.release(escrow.gateway_transaction_id)
            escrow.status = EscrowStatus.LIBERADO
            escrow.custody_release_status = CustodyReleaseStatus.LIBERADO_GATEWAY
            escrow.finalized_at = self.ctx.now()
            escrow.final_type = EscrowFinalType.LIBERACAO_ANTECIPADA
            self._finish_dispute(
                order, OrderStatus.COMPLETED, "ESCROW_REVERSED_N2",
                "Decisão do nível 2 reverteu o estorno e liberou o valor ao vendedor",
            )
            self.notifications.notify(
                order.seller_id, "DISPUTE_RESOLVED", "Disputa decidida a seu favor",
                f"O valor do pedido {order.number} já está no seu saldo.",
                reference=("ORDER", order.id),
            )
            return
        if escrow.status is not EscrowStatus.RETIDO:
            order.has_open_dispute = False
            return
        now = self.ctx.now()
        self.gateway.release(escrow.gateway_transaction_id)
        self.wallet.release_sale(order)
        self.wallet.release_cashback(order)
        escrow.status = EscrowStatus.LIBERADO
        escrow.custody_release_status = CustodyReleaseStatus.LIBERADO_GATEWAY
        escrow.finalized_at = now
        escrow.final_type = EscrowFinalType.LIBERACAO_ANTECIPADA
        order.status = OrderStatus.COMPLETED
        order.completed_at = now
        order.has_open_dispute = False
        self.offers.get(order.offer_id).status = OfferStatus.FINALIZADA
        self.add_event(order, "ESCROW_RELEASED_EARLY", "Valor liberado por decisão da mesa de arbitragem")
        self.notifications.notify(
            order.seller_id, "DISPUTE_RESOLVED", "Disputa decidida a seu favor",
            f"O valor do pedido {order.number} já está no seu saldo.",
            reference=("ORDER", order.id),
        )

    def resolve_refund(self, order: Order, level: int = 1) -> None:
        """Decisão da mesa de arbitragem (ou revelia do vendedor) favorável ao comprador
        (ADR-06): estorna a custódia. No nível 2, se o nível 1 tinha liberado ao vendedor,
        o valor volta ao comprador. Idempotente: sem efeito se nada mudou."""
        escrow = self.escrow(order)
        if level > 1 and escrow.status is EscrowStatus.LIBERADO:
            self.wallet.reverse_release(order)
            self.gateway.refund(escrow.gateway_transaction_id)
            escrow.status = EscrowStatus.ESTORNADO
            escrow.custody_release_status = CustodyReleaseStatus.ESTORNADO_GATEWAY
            escrow.finalized_at = self.ctx.now()
            escrow.final_type = EscrowFinalType.ESTORNO
            self._finish_dispute(
                order, OrderStatus.REFUNDED, "ESCROW_REVERSED_N2",
                "Decisão do nível 2 reverteu a liberação e estornou o valor ao comprador",
            )
            self.notifications.notify(
                order.buyer_id, "DISPUTE_RESOLVED", "Disputa decidida a seu favor",
                f"O valor do pedido {order.number} foi estornado para o seu saldo.",
                reference=("ORDER", order.id),
            )
            return
        if escrow.status is not EscrowStatus.RETIDO:
            order.has_open_dispute = False
            return
        now = self.ctx.now()
        self.gateway.refund(escrow.gateway_transaction_id)
        self.wallet.refund_purchase(order)
        self.wallet.return_discount_coins(order, "estornada")
        self.wallet.cancel_cashback(order)
        escrow.status = EscrowStatus.ESTORNADO
        escrow.custody_release_status = CustodyReleaseStatus.ESTORNADO_GATEWAY
        escrow.finalized_at = now
        escrow.final_type = EscrowFinalType.ESTORNO
        order.status = OrderStatus.REFUNDED
        order.completed_at = now
        order.has_open_dispute = False
        self.offers.get(order.offer_id).status = OfferStatus.FINALIZADA
        self.add_event(order, "ESCROW_REFUNDED", "Valor estornado ao comprador por decisão de disputa")
        self.notifications.notify(
            order.buyer_id, "DISPUTE_RESOLVED", "Disputa decidida a seu favor",
            f"O valor do pedido {order.number} foi estornado para o seu saldo.",
            reference=("ORDER", order.id),
        )
