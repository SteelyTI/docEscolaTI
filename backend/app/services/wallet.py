"""Carteira digital: reais simulados (ADR-03) e moedas com lotes FIFO (ADR-10).

São duas contabilidades separadas: moeda nunca vira dinheiro (RB-09), só abate parte de
uma compra como cupom (adendo EDTS-455). O saldo é materializado em `Wallet` e muda só
junto com um lançamento imutável no extrato.
"""

from datetime import datetime, timedelta

from app.core.config import Settings
from app.core.errors import ProblemError
from app.domain.models import (
    CoinLot,
    Currency,
    DepositMethod,
    EntryCategory,
    EntryType,
    LedgerEntry,
    LotUse,
    Order,
    Wallet,
)
from app.services.base import Context

EXPIRING_SOON_DAYS = 30
COIN_VALUE_CENTS = 1  # 1 moeda = R$ 0,01 (ADR-10)

_COIN_EARNINGS = {
    EntryType.SIGNUP_BONUS,
    EntryType.SCANNER_REWARD,
    EntryType.CAPTCHA_REWARD,
    EntryType.REVIEW_REWARD,
    EntryType.ECOPONTO_REWARD,
}


def frozen_wallet() -> ProblemError:
    return ProblemError(
        403, "WALLET_FROZEN", "Carteira em análise: o uso está temporariamente restrito."
    )


def ensure_deposit_limit(settings: Settings, amount_cents: int) -> None:
    limit = settings.deposit_max_cents
    if amount_cents > limit:
        raise ProblemError(
            422, "DEPOSIT_LIMIT_EXCEEDED",
            f"O depósito simulado é limitado a {limit} centavos por operação.",
        )


def deposit_description(method: DepositMethod) -> str:
    label = "Pix" if method is DepositMethod.PIX_SANDBOX else "cartão"
    return f"Depósito por {label} (sandbox)"


def ensure_second_factor(settings: Settings, mfa_verified: bool) -> None:
    if settings.withdrawal_require_mfa and not mfa_verified:
        raise ProblemError(
            403, "MFA_REQUIRED",
            "Confirme a verificação em duas etapas para solicitar o saque.",
        )


def insufficient_money() -> ProblemError:
    return ProblemError(
        409, "INSUFFICIENT_BALANCE",
        "O valor é maior que o saldo disponível. O que está em custódia não pode ser sacado.",
    )


class WalletService:
    def __init__(self, ctx: Context) -> None:
        self.ctx = ctx

    # ---------- base ----------

    def get(self, user_id: str) -> Wallet:
        wallets = self.ctx.store.wallets
        if user_id not in wallets:
            wallets[user_id] = Wallet(user_id=user_id, updated_at=self.ctx.now())
        return wallets[user_id]

    def ensure_usable(self, user_id: str) -> Wallet:
        wallet = self.get(user_id)
        if wallet.is_frozen:
            raise frozen_wallet()
        return wallet

    def _record(
        self,
        user_id: str,
        currency: Currency,
        entry_type: EntryType,
        description: str,
        *,
        available: int = 0,
        locked: int = 0,
        pending: int = 0,
        reference: tuple[str, str] | None = None,
        consumed: tuple[LotUse, ...] = (),
    ) -> LedgerEntry:
        wallet = self.get(user_id)
        if currency is Currency.COINS:
            targets = [("coins_available", available), ("coins_locked", locked),
                       ("coins_pending", pending)]
        else:
            held = (
                "brl_purchases_held_cents"
                if entry_type in (EntryType.PURCHASE_HOLD, EntryType.PURCHASE_RELEASE)
                else "brl_sales_held_cents"
            )
            targets = [("brl_available_cents", available), (held, locked)]

        updated = {name: getattr(wallet, name) + delta for name, delta in targets}
        if any(value < 0 for value in updated.values()):
            raise ProblemError(409, "INSUFFICIENT_BALANCE", "Saldo insuficiente.")

        store = self.ctx.store
        entry = LedgerEntry(
            id=store.new_id(), seq=store.next_seq(), user_id=user_id, currency=currency,
            entry_type=entry_type, description=description, created_at=self.ctx.now(),
            delta_available=available, delta_locked=locked, delta_pending=pending,
            reference_type=reference[0] if reference else None,
            reference_id=reference[1] if reference else None,
            consumed_lots=consumed,
        )
        for name, value in updated.items():
            setattr(wallet, name, value)
        wallet.updated_at = entry.created_at
        store.ledger.append(entry)
        return entry

    # ---------- reais simulados (telas 039 e 040) ----------

    def deposit(self, user_id: str, amount_cents: int, method: DepositMethod) -> LedgerEntry:
        self.ensure_usable(user_id)
        ensure_deposit_limit(self.ctx.settings, amount_cents)
        return self._record(
            user_id, Currency.BRL, EntryType.DEPOSIT, deposit_description(method),
            available=amount_cents,
        )

    def withdraw(self, user_id: str, amount_cents: int, *, mfa_verified: bool) -> LedgerEntry:
        wallet = self.ensure_usable(user_id)
        ensure_second_factor(self.ctx.settings, mfa_verified)
        if amount_cents > wallet.brl_available_cents:
            raise insufficient_money()
        return self._record(
            user_id, Currency.BRL, EntryType.WITHDRAWAL, "Saque para conta simulada",
            available=-amount_cents,
        )

    def hold_purchase(self, order: Order) -> None:
        """Registra a custódia do gateway: o que o comprador pagou e o que o vendedor receberá.

        Com desconto em moedas, o vendedor recebe o valor cheio e a plataforma cobre a diferença.
        """
        reference = ("ORDER", order.id)
        self._record(
            order.buyer_id, Currency.BRL, EntryType.PURCHASE_HOLD,
            f"Compra {order.number} retida em custódia no gateway",
            locked=order.paid_cents, reference=reference,
        )
        self._record(
            order.seller_id, Currency.BRL, EntryType.SALE_HOLD,
            f"Venda {order.number} aguardando fim da garantia",
            locked=order.amount_cents, reference=reference,
        )

    def release_sale(self, order: Order) -> None:
        reference = ("ORDER", order.id)
        self._record(
            order.buyer_id, Currency.BRL, EntryType.PURCHASE_RELEASE,
            f"Compra {order.number} concluída",
            locked=-order.paid_cents, reference=reference,
        )
        self._record(
            order.seller_id, Currency.BRL, EntryType.SALE_RELEASE,
            f"Venda {order.number} liberada",
            available=order.amount_cents, locked=-order.amount_cents, reference=reference,
        )

    def refund_purchase(
        self, order: Order, why: str = "estornada por decisão de disputa"
    ) -> None:
        """Estorno por disputa (ADR-06) ou cancelamento: o valor retido volta ao saldo
        disponível do comprador; o vendedor não recebe nada."""
        reference = ("ORDER", order.id)
        self._record(
            order.buyer_id, Currency.BRL, EntryType.PURCHASE_RELEASE,
            f"Compra {order.number} {why}",
            available=order.paid_cents, locked=-order.paid_cents, reference=reference,
        )
        self._record(
            order.seller_id, Currency.BRL, EntryType.SALE_RELEASE,
            f"Venda {order.number} {why}",
            locked=-order.amount_cents, reference=reference,
        )

    def return_discount_coins(self, order: Order, why: str = "cancelada") -> None:
        """Moedas usadas como desconto voltam num lote novo (como no banco)."""
        if order.coins_discount_used <= 0:
            return
        entry = self._record(
            order.buyer_id, Currency.COINS, EntryType.ADMIN_ADJUSTMENT,
            f"Moedas devolvidas: compra {order.number} {why}",
            available=order.coins_discount_used, reference=("ORDER", order.id),
        )
        self._open_lot(entry, order.coins_discount_used)

    def ensure_reversible_release(self, order: Order) -> None:
        if self.get(order.seller_id).brl_available_cents < order.amount_cents:
            raise ProblemError(
                409, "INSUFFICIENT_FUNDS_FOR_REVERSAL",
                "O vendedor não tem saldo disponível para a reversão.",
            )

    def ensure_reversible_refund(self, order: Order) -> None:
        if self.get(order.buyer_id).brl_available_cents < order.paid_cents:
            raise ProblemError(
                409, "INSUFFICIENT_FUNDS_FOR_REVERSAL",
                "O comprador não tem saldo disponível para a reversão.",
            )

    def reverse_release(self, order: Order) -> None:
        """Nível 2 estorna o que o nível 1 liberou: o valor sai do vendedor e volta ao
        comprador. Sem saldo disponível no vendedor, nada muda."""
        self.ensure_reversible_release(order)
        reference = ("ORDER", order.id)
        self._record(
            order.seller_id, Currency.BRL, EntryType.WITHDRAWAL,
            f"Reversão do nível 2 da compra {order.number}",
            available=-order.amount_cents, reference=reference,
        )
        self._record(
            order.buyer_id, Currency.BRL, EntryType.DEPOSIT,
            f"Crédito pela reversão do nível 2 da compra {order.number}",
            available=order.paid_cents, reference=reference,
        )

    def reverse_refund(self, order: Order) -> None:
        """Nível 2 libera o que o nível 1 estornou: o valor sai do comprador e vai ao vendedor."""
        self.ensure_reversible_refund(order)
        reference = ("ORDER", order.id)
        self._record(
            order.buyer_id, Currency.BRL, EntryType.WITHDRAWAL,
            f"Reversão do nível 2 da compra {order.number}",
            available=-order.paid_cents, reference=reference,
        )
        self._record(
            order.seller_id, Currency.BRL, EntryType.DEPOSIT,
            f"Crédito pela reversão do nível 2 da venda {order.number}",
            available=order.amount_cents, reference=reference,
        )

    def cancel_cashback(self, order: Order) -> None:
        """O cashback bloqueado na entrega (STY028-RN04) não é liberado em caso de estorno."""
        if order.cashback_coins <= 0:
            return
        self._record(
            order.buyer_id, Currency.COINS, EntryType.CASHBACK_CANCEL,
            f"Cashback da compra {order.number} cancelado por estorno de disputa",
            pending=-order.cashback_coins, reference=("ORDER", order.id),
        )

    # ---------- moedas (ADR-10) ----------

    def _remaining_cap(self, user_id: str) -> int:
        """Teto diário e mensal sobre todas as fontes de crédito (STY042-RN04)."""
        now = self.ctx.now()
        day = month = 0
        for entry in self.ctx.store.ledger:
            if entry.user_id != user_id or entry.currency is not Currency.COINS:
                continue
            # Cashback conta na emissão (HOLD), não de novo na liberação.
            if entry.entry_type is EntryType.CASHBACK_HOLD:
                amount = entry.delta_pending
            elif entry.entry_type in _COIN_EARNINGS:
                amount = entry.delta_available
            else:
                continue
            created = entry.created_at
            if (created.year, created.month) == (now.year, now.month):
                month += amount
                if created.day == now.day:
                    day += amount
        settings = self.ctx.settings
        return max(0, min(settings.coin_daily_cap - day, settings.coin_monthly_cap - month))

    def _open_lot(self, entry: LedgerEntry, amount: int) -> None:
        expires = entry.created_at + timedelta(days=self.ctx.settings.coin_lot_days)
        self.ctx.store.lots[entry.id] = CoinLot(
            entry_id=entry.id, seq=entry.seq, user_id=entry.user_id, initial_amount=amount,
            remaining_amount=amount, expires_at=expires, created_at=entry.created_at,
        )

    def earn_coins(
        self, user_id: str, amount: int, entry_type: EntryType, description: str
    ) -> LedgerEntry | None:
        """Crédito de recompensa. Devolve None se o teto do período já foi atingido."""
        if entry_type not in _COIN_EARNINGS or amount <= 0:
            raise ValueError("Crédito de moedas exige um tipo de ganho e valor positivo.")
        granted = min(amount, self._remaining_cap(user_id))
        if granted == 0:
            return None
        entry = self._record(
            user_id, Currency.COINS, entry_type, description, available=granted
        )
        self._open_lot(entry, granted)
        return entry

    def hold_cashback(self, order: Order) -> int:
        """Cashback entra bloqueado na entrega (STY028-RN04)."""
        granted = min(self.ctx.settings.cashback_coins_per_order,
                      self._remaining_cap(order.buyer_id))
        if granted > 0:
            self._record(
                order.buyer_id, Currency.COINS, EntryType.CASHBACK_HOLD,
                f"Cashback da compra {order.number} (libera após a garantia)",
                pending=granted, reference=("ORDER", order.id),
            )
        return granted

    def release_cashback(self, order: Order) -> None:
        if order.cashback_coins <= 0:
            return
        entry = self._record(
            order.buyer_id, Currency.COINS, EntryType.CASHBACK_RELEASE,
            f"Cashback da compra {order.number} liberado",
            available=order.cashback_coins, pending=-order.cashback_coins,
            reference=("ORDER", order.id),
        )
        self._open_lot(entry, order.cashback_coins)

    def active_lots(self, user_id: str) -> list[CoinLot]:
        """Lotes com saldo, na ordem de consumo: vence primeiro, sai primeiro."""
        now = self.ctx.now()
        lots = [
            lot for lot in self.ctx.store.lots.values()
            if lot.user_id == user_id and lot.remaining_amount > 0 and lot.expires_at > now
        ]
        return sorted(lots, key=lambda lot: (lot.expires_at, lot.seq))

    def spendable_coins(self, user_id: str) -> int:
        in_lots = sum(lot.remaining_amount for lot in self.active_lots(user_id))
        return min(self.get(user_id).coins_available, in_lots)

    def debit_coins_fifo(
        self,
        user_id: str,
        amount: int,
        entry_type: EntryType,
        description: str,
        reference: tuple[str, str] | None = None,
    ) -> LedgerEntry:
        """Gasto de moedas (equivale a `private.consume_coins_fifo`): checkout, boost e leilão."""
        if entry_type.category is not EntryCategory.GASTO or amount <= 0:
            raise ValueError("Débito de moedas exige um tipo de gasto e valor positivo.")
        self.ensure_usable(user_id)
        if amount > self.spendable_coins(user_id):
            raise ProblemError(409, "INSUFFICIENT_BALANCE", "Moedas insuficientes.")
        uses: list[LotUse] = []
        pending = amount
        for lot in self.active_lots(user_id):
            take = min(lot.remaining_amount, pending)
            uses.append(LotUse(lot.entry_id, take))
            pending -= take
            if pending == 0:
                break
        entry = self._record(
            user_id, Currency.COINS, entry_type, description, available=-amount,
            reference=reference, consumed=tuple(uses),
        )
        for use in uses:
            self.ctx.store.lots[use.lot_entry_id].remaining_amount -= use.amount
        return entry

    def expire_lots(self) -> None:
        """Expiração por lote (365 dias). Cobre também a inatividade: todo lote de uma conta
        parada há 365 dias já é mais antigo que isso."""
        now = self.ctx.now()
        for lot in list(self.ctx.store.lots.values()):
            if lot.remaining_amount == 0 or lot.expires_at > now:
                continue
            # Moedas reservadas em lance não expiram enquanto bloqueadas.
            amount = min(lot.remaining_amount, self.get(lot.user_id).coins_available)
            if amount == 0:
                continue
            self._record(
                lot.user_id, Currency.COINS, EntryType.DEBIT_EXPIRATION, "Moedas expiradas",
                available=-amount, consumed=(LotUse(lot.entry_id, amount),),
            )
            lot.remaining_amount -= amount

    # ---------- consultas ----------

    def expiring_soon(self, user_id: str) -> tuple[int, datetime | None]:
        limit = self.ctx.now() + timedelta(days=EXPIRING_SOON_DAYS)
        soon = [x for x in self.active_lots(user_id) if x.expires_at <= limit]
        return sum(x.remaining_amount for x in soon), (soon[0].expires_at if soon else None)

    def next_cashback_release(self, user_id: str) -> datetime | None:
        dates = [
            escrow.custody_releases_at
            for order in self.ctx.store.orders.values()
            if order.buyer_id == user_id and order.cashback_coins > 0
            and (escrow := self.ctx.store.escrows[order.id]).status.value == "RETIDO"
            and escrow.custody_releases_at is not None
        ]
        return min(dates, default=None)

    def statement(
        self,
        user_id: str,
        currency: Currency,
        category: EntryCategory | None = None,
        since: datetime | None = None,
        until: datetime | None = None,
    ) -> list[LedgerEntry]:
        return [
            e for e in self.ctx.store.ledger
            if e.user_id == user_id and e.currency is currency
            and (category is None or e.entry_type.category is category)
            and (since is None or e.created_at >= since)
            and (until is None or e.created_at <= until)
        ]
