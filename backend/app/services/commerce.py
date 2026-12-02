"""Pedidos, encontro e carteira como as rotas os usam.

Há duas implementações com a mesma interface: a daqui, sobre os serviços em memória (sem
`DATABASE_URL`), e as de `sales_postgres` e `wallet_postgres`, que o `main.py` coloca no
lugar quando há banco.
"""

from dataclasses import dataclass
from datetime import datetime
from typing import TYPE_CHECKING, Protocol

from app.domain.models import (
    CoinLot,
    Currency,
    DepositMethod,
    EntryCategory,
    EntryType,
    LedgerEntry,
    Meetup,
    Order,
    OrderStatus,
    OrderView,
    Party,
    PaymentMethod,
    QrCode,
    Wallet,
)

if TYPE_CHECKING:
    from app.services import Services


@dataclass(frozen=True)
class CheckoutQuote:
    offer_id: str
    offer_title: str
    proposal_id: str | None
    amount_cents: int
    coins_available: int
    max_coins_discount: int


@dataclass(frozen=True)
class BalanceSnapshot:
    wallet: Wallet
    expiring_amount: int
    first_expiry: datetime | None
    next_cashback_release: datetime | None


@dataclass(frozen=True)
class StatementEntry:
    entry: LedgerEntry
    lot_remaining: int | None = None
    lot_expires_at: datetime | None = None

    @property
    def seq(self) -> int:
        return self.entry.seq


class Rewards(Protocol):
    async def scanner_reward(self, user_id: str, email: str | None, offer_id: str) -> int:
        """Moedas por publicar com o Scanner IA. Idempotente por anúncio; respeita os tetos
        (ADR-10) e devolve quanto foi creditado (0 se já creditou ou o teto foi atingido)."""


class Balances(Protocol):
    async def balance(self, user_id: str) -> BalanceSnapshot: ...

    async def statement(
        self,
        user_id: str,
        currency: Currency,
        category: EntryCategory | None,
        since: datetime | None,
        until: datetime | None,
    ) -> list[StatementEntry]: ...

    async def lots(self, user_id: str) -> list[CoinLot]: ...

    async def deposit(
        self, user_id: str, email: str | None, amount_cents: int, method: DepositMethod
    ) -> StatementEntry: ...

    async def withdraw(
        self, user_id: str, email: str | None, amount_cents: int, *, mfa_verified: bool
    ) -> StatementEntry: ...


class Sales(Protocol):
    async def quote(self, user_id: str, offer_id: str) -> CheckoutQuote: ...

    async def checkout(
        self,
        user_id: str,
        email: str | None,
        offer_id: str,
        *,
        payment_method: PaymentMethod,
        expected_amount_cents: int,
        proposal_id: str | None,
        coins_discount: int,
    ) -> OrderView: ...

    async def get(self, user_id: str, order_id: str) -> OrderView: ...

    async def list_for(
        self, user_id: str, role: Party, status: OrderStatus | None
    ) -> list[OrderView]: ...

    async def cancel(self, user_id: str, order_id: str, reason: str | None) -> OrderView: ...

    async def create_meetup(
        self,
        user_id: str,
        order_id: str,
        *,
        scheduled_at: datetime,
        safe_point_id: str | None,
        place_name: str | None,
        place_address: str | None,
        accept_unsafe_place: bool,
        notes: str | None,
    ) -> Meetup: ...

    async def confirm_meetup(
        self, user_id: str, meetup_id: str, *, accept_unsafe_place: bool
    ) -> Meetup: ...

    async def get_meetup(self, user_id: str, meetup_id: str) -> Meetup:
        """Só quem faz parte do pedido enxerga o encontro."""

    async def cancel_meetup(self, user_id: str, meetup_id: str) -> Meetup: ...

    async def check_in(
        self, user_id: str, meetup_id: str, *, checked_in_at: datetime | None
    ) -> Meetup: ...

    async def generate_qr(self, user_id: str, order_id: str) -> QrCode: ...

    async def confirm_delivery(
        self,
        user_id: str,
        order_id: str,
        *,
        qr_payload: str | None,
        manual_code: str | None,
        scanned_at: datetime | None,
    ) -> OrderView: ...

    async def has_order(self, offer_id: str, buyer_id: str) -> bool:
        """Há pedido deste comprador para o anúncio (libera contato e chat na garantia)."""


class MemoryBalances:
    def __init__(self, services: "Services") -> None:
        self.services = services

    def _entry(self, entry: LedgerEntry) -> StatementEntry:
        lot = self.services.ctx.store.lots.get(entry.id)
        return StatementEntry(
            entry, lot.remaining_amount if lot else None, lot.expires_at if lot else None
        )

    async def balance(self, user_id: str) -> BalanceSnapshot:
        wallet = self.services.wallet
        amount, first = wallet.expiring_soon(user_id)
        return BalanceSnapshot(
            wallet.get(user_id), amount, first, wallet.next_cashback_release(user_id)
        )

    async def statement(
        self,
        user_id: str,
        currency: Currency,
        category: EntryCategory | None,
        since: datetime | None,
        until: datetime | None,
    ) -> list[StatementEntry]:
        entries = self.services.wallet.statement(user_id, currency, category, since, until)
        return [self._entry(e) for e in entries]

    async def lots(self, user_id: str) -> list[CoinLot]:
        return self.services.wallet.active_lots(user_id)

    async def deposit(
        self, user_id: str, email: str | None, amount_cents: int, method: DepositMethod
    ) -> StatementEntry:
        return self._entry(self.services.wallet.deposit(user_id, amount_cents, method))

    async def withdraw(
        self, user_id: str, email: str | None, amount_cents: int, *, mfa_verified: bool
    ) -> StatementEntry:
        return self._entry(
            self.services.wallet.withdraw(user_id, amount_cents, mfa_verified=mfa_verified)
        )


class MemorySales:
    def __init__(self, services: "Services") -> None:
        self.services = services

    def _view(self, order: Order) -> OrderView:
        return OrderView(
            order,
            self.services.orders.escrow(order),
            self.services.meetups.for_order(order.id),
        )

    async def quote(self, user_id: str, offer_id: str) -> CheckoutQuote:
        orders = self.services.orders
        quote = orders.quote(user_id, offer_id)
        return CheckoutQuote(
            quote.offer.id, quote.offer.title, quote.proposal_id, quote.amount_cents,
            self.services.wallet.get(user_id).coins_available,
            orders.max_coin_discount(user_id, quote.amount_cents),
        )

    async def checkout(
        self,
        user_id: str,
        email: str | None,
        offer_id: str,
        *,
        payment_method: PaymentMethod,
        expected_amount_cents: int,
        proposal_id: str | None,
        coins_discount: int,
    ) -> OrderView:
        return self._view(
            self.services.orders.checkout(
                user_id, offer_id, payment_method=payment_method,
                expected_amount_cents=expected_amount_cents, proposal_id=proposal_id,
                coins_discount=coins_discount,
            )
        )

    async def get(self, user_id: str, order_id: str) -> OrderView:
        return self._view(self.services.orders.get(user_id, order_id))

    async def list_for(
        self, user_id: str, role: Party, status: OrderStatus | None
    ) -> list[OrderView]:
        return [self._view(o) for o in self.services.orders.list_for(user_id, role, status)]

    async def cancel(self, user_id: str, order_id: str, reason: str | None) -> OrderView:
        orders, meetups = self.services.orders, self.services.meetups
        order = orders.get(user_id, order_id)
        if order.status is OrderStatus.AWAITING_MEETUP:
            meetups.ensure_buyer_may_cancel(user_id, order)
        order = orders.cancel(user_id, order_id, reason)
        meetups.release_order(order)
        return self._view(order)

    async def create_meetup(
        self,
        user_id: str,
        order_id: str,
        *,
        scheduled_at: datetime,
        safe_point_id: str | None,
        place_name: str | None,
        place_address: str | None,
        accept_unsafe_place: bool,
        notes: str | None,
    ) -> Meetup:
        return self.services.meetups.create(
            user_id, order_id, scheduled_at=scheduled_at, safe_point_id=safe_point_id,
            place_name=place_name, place_address=place_address,
            accept_unsafe_place=accept_unsafe_place, notes=notes,
        )

    async def confirm_meetup(
        self, user_id: str, meetup_id: str, *, accept_unsafe_place: bool
    ) -> Meetup:
        return self.services.meetups.confirm(
            user_id, meetup_id, accept_unsafe_place=accept_unsafe_place
        )

    async def get_meetup(self, user_id: str, meetup_id: str) -> Meetup:
        return self.services.meetups.get(user_id, meetup_id)

    async def cancel_meetup(self, user_id: str, meetup_id: str) -> Meetup:
        return self.services.meetups.cancel(user_id, meetup_id)

    async def check_in(
        self, user_id: str, meetup_id: str, *, checked_in_at: datetime | None
    ) -> Meetup:
        return self.services.meetups.check_in(user_id, meetup_id, checked_in_at=checked_in_at)

    async def generate_qr(self, user_id: str, order_id: str) -> QrCode:
        return self.services.meetups.generate_qr(user_id, order_id)

    async def confirm_delivery(
        self,
        user_id: str,
        order_id: str,
        *,
        qr_payload: str | None,
        manual_code: str | None,
        scanned_at: datetime | None,
    ) -> OrderView:
        return self._view(
            self.services.meetups.confirm_delivery(
                user_id, order_id, qr_payload=qr_payload, manual_code=manual_code,
                scanned_at=scanned_at,
            )
        )

    async def has_order(self, offer_id: str, buyer_id: str) -> bool:
        return any(
            o.offer_id == offer_id and o.buyer_id == buyer_id
            and o.status is not OrderStatus.CANCELLED
            for o in self.services.ctx.store.orders.values()
        )


class MemoryRewards:
    def __init__(self, services: "Services") -> None:
        self.services = services
        self._granted: set[str] = set()

    async def scanner_reward(self, user_id: str, email: str | None, offer_id: str) -> int:
        amount = self.services.ctx.settings.scanner_reward_coins
        if offer_id in self._granted or amount <= 0:
            return 0
        self._granted.add(offer_id)
        entry = self.services.wallet.earn_coins(
            user_id, amount, EntryType.SCANNER_REWARD, "Recompensa do Scanner IA"
        )
        return entry.delta_available if entry else 0
