"""Carteira no banco: `wallets`, `coin_ledger` e lotes FIFO; `brl_wallets` e `brl_ledger`.

O saldo muda sempre na mesma transação do lançamento no extrato (ADR-10). As funções que
recebem `conn` são usadas também pelo checkout e pela entrega, dentro da transação deles.
"""

import hashlib
import uuid
from datetime import datetime, timedelta

import asyncpg

from app.domain.models import (
    CoinLot,
    Currency,
    DepositMethod,
    EntryCategory,
    EntryType,
    LedgerEntry,
    LotUse,
    Wallet,
)
from app.repositories.users import ensure_account, user_uuid
from app.services.base import Context
from app.services.commerce import BalanceSnapshot, StatementEntry
from app.services.wallet import (
    EXPIRING_SOON_DAYS,
    deposit_description,
    ensure_deposit_limit,
    ensure_second_factor,
    frozen_wallet,
    insufficient_money,
)

# `coin_ledger` não guarda texto: a descrição vem do tipo do lançamento.
_COIN_LABELS = {
    EntryType.SIGNUP_BONUS: "Bônus de boas-vindas",
    EntryType.SCANNER_REWARD: "Recompensa do Scanner IA",
    EntryType.CAPTCHA_REWARD: "Recompensa de verificação",
    EntryType.REVIEW_REWARD: "Recompensa por avaliação",
    EntryType.ECOPONTO_REWARD: "Descarte em ecoponto",
    EntryType.BID_HOLD: "Moedas reservadas em lance",
    EntryType.BID_RELEASE: "Lance liberado",
    EntryType.BID_CAPTURE_BURN: "Lance vencedor",
    EntryType.BOOST_PURCHASE: "Destaque de anúncio",
    EntryType.SERVICE_DISCOUNT: "Desconto em compra",
    EntryType.CASHBACK_HOLD: "Cashback (libera após a garantia)",
    EntryType.CASHBACK_RELEASE: "Cashback liberado",
    EntryType.CASHBACK_CANCEL: "Cashback cancelado",
    EntryType.DEBIT_EXPIRATION: "Moedas expiradas",
    EntryType.ADMIN_ADJUSTMENT: "Ajuste de moedas",
}
_CANCEL_REFUND = "ORDER_CANCEL_REFUND"  # referência gravada pela função de cancelamento


def _seq(moment: datetime) -> int:
    """Número crescente para a paginação por cursor: o instante em microssegundos."""
    return int(moment.timestamp() * 1_000_000)


def _hash(text: str) -> str:
    return hashlib.sha256(text.encode()).hexdigest()


async def ensure_wallets(conn: asyncpg.Connection, user: uuid.UUID, email: str | None) -> None:
    """Conta, carteira de moedas e carteira em reais."""
    await ensure_account(conn, user, email)
    await conn.execute(
        "INSERT INTO public.brl_wallets (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING",
        user,
    )


async def coin_state(conn, user: uuid.UUID, now: datetime, *, lock: bool) -> tuple[int, int, bool]:
    """Saldo disponível, quanto dá para gastar (lotes válidos) e se a carteira está retida."""
    row = await conn.fetchrow(
        "SELECT available_balance, is_frozen FROM public.wallets WHERE user_id = $1"
        + (" FOR UPDATE" if lock else ""),
        user,
    )
    if row is None:
        return 0, 0, False
    in_lots = await conn.fetchval(
        "SELECT COALESCE(sum(remaining_amount), 0) FROM public.coin_fifo_lots"
        " WHERE user_id = $1 AND remaining_amount > 0 AND expires_at > $2",
        user,
        now,
    )
    return row["available_balance"], min(row["available_balance"], in_lots), row["is_frozen"]


async def _coin_entry(
    conn: asyncpg.Connection,
    user: uuid.UUID,
    entry_type: EntryType,
    order_id: uuid.UUID,
    key: str,
    *,
    available: int = 0,
    pending: int = 0,
    reference_type: str = "ORDER",
) -> uuid.UUID | None:
    """Lança no extrato de moedas. `None` se esta chave já foi lançada."""
    return await conn.fetchval(
        "INSERT INTO public.coin_ledger (user_id, entry_type, delta_available, delta_pending,"
        " reference_type, reference_id, idempotency_key, request_hash, created_at)"
        " VALUES ($1, $2::text::public.coin_entry_type, $3, $4, $8, $5, $6, $7,"
        "         clock_timestamp())"
        " ON CONFLICT (user_id, entry_type, idempotency_key) DO NOTHING RETURNING id",
        user,
        entry_type.value,
        available,
        pending,
        order_id,
        key,
        _hash(f"{key}:{available}:{pending}"),
        reference_type,
    )


async def debit_discount(
    conn: asyncpg.Connection, user: uuid.UUID, coins: int, order_id: uuid.UUID
) -> None:
    """Desconto do checkout: debita a carteira e consome os lotes (`consume_coins_fifo`)."""
    entry = await _coin_entry(
        conn, user, EntryType.SERVICE_DISCOUNT, order_id, f"checkout:{order_id}", available=-coins
    )
    await conn.execute(
        "UPDATE public.wallets SET available_balance = available_balance - $2,"
        " last_activity_at = now(), updated_at = now() WHERE user_id = $1",
        user,
        coins,
    )
    await conn.execute("SELECT private.consume_coins_fifo($1, $2, $3)", user, coins, entry)


async def _earned_since(conn: asyncpg.Connection, user: uuid.UUID, since: datetime) -> int:
    # Cashback conta na emissão (HOLD), não de novo na liberação.
    return await conn.fetchval(
        "SELECT COALESCE(sum(CASE WHEN entry_type = 'CASHBACK_HOLD' THEN delta_pending"
        "                         ELSE delta_available END), 0)"
        "  FROM public.coin_ledger WHERE user_id = $1 AND created_at >= $2"
        "   AND entry_type IN ('SIGNUP_BONUS', 'SCANNER_REWARD', 'CAPTCHA_REWARD',"
        "                      'REVIEW_REWARD', 'ECOPONTO_REWARD', 'CASHBACK_HOLD')",
        user,
        since,
    )


async def hold_cashback(
    conn: asyncpg.Connection, ctx: Context, user: uuid.UUID, order_id: uuid.UUID
) -> int:
    """Cashback entra bloqueado na entrega (STY028-RN04), dentro dos tetos (STY042-RN04)."""
    await conn.execute(
        "SELECT 1 FROM public.wallets WHERE user_id = $1 FOR UPDATE", user
    )
    day = ctx.now().replace(hour=0, minute=0, second=0, microsecond=0)
    cap = min(
        ctx.settings.coin_daily_cap - await _earned_since(conn, user, day),
        ctx.settings.coin_monthly_cap - await _earned_since(conn, user, day.replace(day=1)),
    )
    granted = max(0, min(ctx.settings.cashback_coins_per_order, cap))
    if granted and await _coin_entry(
        conn, user, EntryType.CASHBACK_HOLD, order_id, f"cashback_hold:{order_id}",
        pending=granted,
    ):
        await conn.execute(
            "UPDATE public.wallets SET pending_balance = pending_balance + $2, updated_at = now()"
            " WHERE user_id = $1",
            user,
            granted,
        )
    return granted


async def release_cashback(
    conn: asyncpg.Connection, ctx: Context, user: uuid.UUID, order_id: uuid.UUID, coins: int
) -> None:
    """Fim da garantia: o cashback fica disponível num lote novo. Repetir não tem efeito."""
    if coins <= 0:
        return
    entry = await _coin_entry(
        conn, user, EntryType.CASHBACK_RELEASE, order_id, f"cashback_release:{order_id}",
        available=coins, pending=-coins,
    )
    if entry is None:
        return
    await conn.execute(
        "UPDATE public.wallets SET available_balance = available_balance + $2,"
        " pending_balance = pending_balance - $2, updated_at = now() WHERE user_id = $1",
        user,
        coins,
    )
    await conn.execute(
        "INSERT INTO public.coin_fifo_lots"
        " (ledger_id, user_id, initial_amount, remaining_amount, expires_at)"
        " VALUES ($1, $2, $3, $3, $4)",
        entry,
        user,
        coins,
        ctx.now() + timedelta(days=ctx.settings.coin_lot_days),
    )


def _coin_entry_out(row: asyncpg.Record) -> StatementEntry:
    entry_type = EntryType(row["entry_type"])
    reference_type = row["reference_type"]
    description = _COIN_LABELS.get(entry_type, entry_type.value)
    if reference_type == _CANCEL_REFUND:
        reference_type = "ORDER"
        description = "Moedas devolvidas: compra cancelada"
    if row["order_number"]:
        description = f"{description} · {row['order_number']}"
    reference_id = row["reference_id"]
    entry = LedgerEntry(
        id=str(row["id"]), seq=_seq(row["created_at"]), user_id=str(row["user_id"]),
        currency=Currency.COINS, entry_type=entry_type, description=description,
        created_at=row["created_at"], delta_available=row["delta_available"],
        delta_locked=row["delta_locked"], delta_pending=row["delta_pending"],
        reference_type=reference_type,
        reference_id=str(reference_id) if reference_id else None,
        consumed_lots=tuple(
            LotUse(str(lot), amount)
            for lot, amount in zip(row["used_lots"], row["used_amounts"], strict=True)
        ),
    )
    return StatementEntry(entry, row["lot_remaining"], row["lot_expires_at"])


def _brl_entry_out(row: asyncpg.Record) -> StatementEntry:
    reference_id = row["reference_id"]
    entry = LedgerEntry(
        id=str(row["id"]), seq=_seq(row["created_at"]), user_id=str(row["user_id"]),
        currency=Currency.BRL, entry_type=EntryType(row["entry_type"]),
        description=row["description"] or row["entry_type"], created_at=row["created_at"],
        delta_available=row["delta_available"], delta_locked=row["delta_locked"],
        reference_type=row["reference_type"],
        reference_id=str(reference_id) if reference_id else None,
    )
    return StatementEntry(entry)


_COIN_STATEMENT = """
SELECT l.id, l.user_id, l.entry_type::text AS entry_type, l.delta_available, l.delta_locked,
       l.delta_pending, l.reference_type, l.reference_id, l.created_at, o.order_number,
       lot.remaining_amount AS lot_remaining, lot.expires_at AS lot_expires_at,
       ARRAY(SELECT c.lot_id FROM public.coin_fifo_consumptions c
              WHERE c.ledger_id = l.id ORDER BY c.created_at, c.id) AS used_lots,
       ARRAY(SELECT c.amount FROM public.coin_fifo_consumptions c
              WHERE c.ledger_id = l.id ORDER BY c.created_at, c.id) AS used_amounts
  FROM public.coin_ledger l
  LEFT JOIN escrow.orders o ON o.id = l.reference_id
  LEFT JOIN public.coin_fifo_lots lot ON lot.ledger_id = l.id
 WHERE l.user_id = $1
   AND ($2::timestamptz IS NULL OR l.created_at >= $2)
   AND ($3::timestamptz IS NULL OR l.created_at <= $3)
"""

_BRL_COLUMNS = (
    "id, user_id, entry_type::text AS entry_type, delta_available, delta_locked, description,"
    " reference_type, reference_id, created_at"
)


class PostgresBalances:
    def __init__(self, pool: asyncpg.Pool, ctx: Context) -> None:
        self.pool = pool
        self.ctx = ctx

    async def balance(self, user_id: str) -> BalanceSnapshot:
        user, now = user_uuid(user_id), self.ctx.now()
        coins = await self.pool.fetchrow(
            "SELECT available_balance, locked_balance, pending_balance, is_frozen, updated_at"
            "  FROM public.wallets WHERE user_id = $1",
            user,
        )
        money = await self.pool.fetchrow(
            "SELECT brl_available_cents, brl_sales_held_cents, brl_purchases_held_cents,"
            "       updated_at FROM public.brl_wallets WHERE user_id = $1",
            user,
        )
        wallet = Wallet(user_id=user_id, updated_at=now)
        if coins:
            wallet.coins_available = coins["available_balance"]
            wallet.coins_locked = coins["locked_balance"]
            wallet.coins_pending = coins["pending_balance"]
            wallet.is_frozen = coins["is_frozen"]
        if money:
            wallet.brl_available_cents = money["brl_available_cents"]
            wallet.brl_sales_held_cents = money["brl_sales_held_cents"]
            wallet.brl_purchases_held_cents = money["brl_purchases_held_cents"]
        stamps = [r["updated_at"] for r in (coins, money) if r]
        wallet.updated_at = max(stamps, default=now)

        limit = now + timedelta(days=EXPIRING_SOON_DAYS)
        soon = [lot for lot in await self.lots(user_id) if lot.expires_at <= limit]
        release = await self.pool.fetchval(
            "SELECT min(e.custody_releases_at) FROM escrow.orders o"
            "  JOIN escrow.escrow_accounts e ON e.order_id = o.id"
            " WHERE o.buyer_id = $1 AND o.cashback_coins > 0 AND e.status = 'RETIDO'",
            user,
        )
        return BalanceSnapshot(
            wallet,
            sum(lot.remaining_amount for lot in soon),
            soon[0].expires_at if soon else None,
            release,
        )

    async def statement(
        self,
        user_id: str,
        currency: Currency,
        category: EntryCategory | None,
        since: datetime | None,
        until: datetime | None,
    ) -> list[StatementEntry]:
        user = user_uuid(user_id)
        if currency is Currency.COINS:
            rows = await self.pool.fetch(_COIN_STATEMENT, user, since, until)
            entries = [_coin_entry_out(r) for r in rows]
        else:
            rows = await self.pool.fetch(
                f"SELECT {_BRL_COLUMNS} FROM public.brl_ledger WHERE user_id = $1"
                " AND ($2::timestamptz IS NULL OR created_at >= $2)"
                " AND ($3::timestamptz IS NULL OR created_at <= $3)",
                user,
                since,
                until,
            )
            entries = [_brl_entry_out(r) for r in rows]
        return [e for e in entries if category is None or e.entry.entry_type.category is category]

    async def lots(self, user_id: str) -> list[CoinLot]:
        rows = await self.pool.fetch(
            "SELECT ledger_id, initial_amount, remaining_amount, expires_at, created_at"
            "  FROM public.coin_fifo_lots"
            " WHERE user_id = $1 AND remaining_amount > 0 AND expires_at > $2"
            " ORDER BY expires_at, created_at",
            user_uuid(user_id),
            self.ctx.now(),
        )
        return [
            CoinLot(
                entry_id=str(r["ledger_id"]), seq=_seq(r["created_at"]), user_id=user_id,
                initial_amount=r["initial_amount"], remaining_amount=r["remaining_amount"],
                expires_at=r["expires_at"], created_at=r["created_at"],
            )
            for r in rows
        ]

    async def _ensure_usable(self, conn, user: uuid.UUID, email: str | None) -> None:
        await ensure_wallets(conn, user, email)
        if await conn.fetchval(
            "SELECT is_frozen FROM public.wallets WHERE user_id = $1 FOR UPDATE", user
        ):
            raise frozen_wallet()

    @staticmethod
    async def _brl_movement(
        conn: asyncpg.Connection,
        user: uuid.UUID,
        entry_type: EntryType,
        description: str,
        delta: int,
    ) -> StatementEntry:
        row = await conn.fetchrow(
            "INSERT INTO public.brl_ledger"
            " (user_id, entry_type, delta_available, description, idempotency_key, created_at)"
            " VALUES ($1, $2::text::public.brl_entry_type, $3, $4, $5, clock_timestamp())"
            f" RETURNING {_BRL_COLUMNS}",
            user,
            entry_type.value,
            delta,
            description,
            f"{entry_type.value.lower()}:{uuid.uuid4()}",
        )
        return _brl_entry_out(row)

    async def deposit(
        self, user_id: str, email: str | None, amount_cents: int, method: DepositMethod
    ) -> StatementEntry:
        user = user_uuid(user_id)
        async with self.pool.acquire() as conn, conn.transaction():
            await self._ensure_usable(conn, user, email)
            ensure_deposit_limit(self.ctx.settings, amount_cents)
            await conn.execute(
                "UPDATE public.brl_wallets SET brl_available_cents = brl_available_cents + $2,"
                " updated_at = now() WHERE user_id = $1",
                user,
                amount_cents,
            )
            return await self._brl_movement(
                conn, user, EntryType.DEPOSIT, deposit_description(method), amount_cents
            )

    async def withdraw(
        self, user_id: str, email: str | None, amount_cents: int, *, mfa_verified: bool
    ) -> StatementEntry:
        user = user_uuid(user_id)
        async with self.pool.acquire() as conn, conn.transaction():
            await self._ensure_usable(conn, user, email)
            ensure_second_factor(self.ctx.settings, mfa_verified)
            done = await conn.fetchval(
                "UPDATE public.brl_wallets SET brl_available_cents = brl_available_cents - $2,"
                " updated_at = now() WHERE user_id = $1 AND brl_available_cents >= $2"
                " RETURNING user_id",
                user,
                amount_cents,
            )
            if done is None:
                raise insufficient_money()
            return await self._brl_movement(
                conn, user, EntryType.WITHDRAWAL, "Saque para conta simulada", -amount_cents
            )


async def return_discount_coins(
    conn: asyncpg.Connection, ctx: Context, user: uuid.UUID, order_id: uuid.UUID, coins: int
) -> None:
    """Estorno por disputa: as moedas usadas como desconto voltam num lote novo (ADR-10)."""
    if coins <= 0:
        return
    entry = await _coin_entry(
        conn, user, EntryType.ADMIN_ADJUSTMENT, order_id, f"dispute_coin_refund:{order_id}",
        available=coins,
    )
    if entry is None:
        return
    await conn.execute(
        "UPDATE public.wallets SET available_balance = available_balance + $2,"
        " last_activity_at = now(), updated_at = now() WHERE user_id = $1",
        user,
        coins,
    )
    await conn.execute(
        "INSERT INTO public.coin_fifo_lots"
        " (ledger_id, user_id, initial_amount, remaining_amount, expires_at)"
        " VALUES ($1, $2, $3, $3, $4)",
        entry,
        user,
        coins,
        ctx.now() + timedelta(days=ctx.settings.coin_lot_days),
    )


async def cancel_cashback(
    conn: asyncpg.Connection, user: uuid.UUID, order_id: uuid.UUID, coins: int
) -> None:
    """O cashback bloqueado na entrega não é liberado quando a disputa estorna (ADR-03)."""
    if coins <= 0:
        return
    entry = await _coin_entry(
        conn, user, EntryType.CASHBACK_CANCEL, order_id, f"cashback_cancel:{order_id}",
        pending=-coins,
    )
    if entry is not None:
        await conn.execute(
            "UPDATE public.wallets SET pending_balance = pending_balance - $2,"
            " updated_at = now() WHERE user_id = $1",
            user,
            coins,
        )


class PostgresRewards:
    """Moedas de recompensa. Cada uma é lançada uma vez só, pela chave de idempotência."""

    def __init__(self, pool: asyncpg.Pool, ctx: Context) -> None:
        self.pool = pool
        self.ctx = ctx

    async def scanner_reward(self, user_id: str, email: str | None, offer_id: str) -> int:
        user, offer = user_uuid(user_id), uuid.UUID(offer_id)
        coins = self.ctx.settings.scanner_reward_coins
        async with self.pool.acquire() as conn, conn.transaction():
            await ensure_wallets(conn, user, email)
            await conn.execute("SELECT 1 FROM public.wallets WHERE user_id = $1 FOR UPDATE", user)
            day = self.ctx.now().replace(hour=0, minute=0, second=0, microsecond=0)
            cap = min(
                self.ctx.settings.coin_daily_cap - await _earned_since(conn, user, day),
                self.ctx.settings.coin_monthly_cap
                - await _earned_since(conn, user, day.replace(day=1)),
            )
            granted = max(0, min(coins, cap))
            if not granted:
                return 0
            entry = await _coin_entry(
                conn, user, EntryType.SCANNER_REWARD, offer, f"scanner_reward:{offer}",
                available=granted, reference_type="OFFER",
            )
            if entry is None:  # já creditado para este anúncio
                return 0
            await conn.execute(
                "UPDATE public.wallets SET available_balance = available_balance + $2,"
                " last_activity_at = now(), updated_at = now() WHERE user_id = $1",
                user, granted,
            )
            await conn.execute(
                "INSERT INTO public.coin_fifo_lots"
                " (ledger_id, user_id, initial_amount, remaining_amount, expires_at)"
                " VALUES ($1, $2, $3, $3, $4)",
                entry, user, granted, self.ctx.now() + timedelta(days=self.ctx.settings.coin_lot_days),
            )
        return granted
