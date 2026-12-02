"""Carteira Digital (telas 038 a 040): saldo, extrato FIFO, depósito e saque."""

from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, Query
from pydantic import AwareDatetime, Field

from app.api.deps import Cursor, Idempotent, Limit, Svc, User
from app.core.schemas import CamelModel, Page, RequestModel, paginate
from app.domain.models import Currency, DepositMethod, EntryCategory, EntryType
from app.services import Services
from app.services.commerce import StatementEntry
from app.services.wallet import COIN_VALUE_CENTS

router = APIRouter(prefix="/wallet", tags=["carteira"])

class ExpiringCoins(CamelModel):
    amount: int
    within_days: int
    first_expires_at: datetime | None = None


class CoinBalance(CamelModel):
    available: int
    locked: int = Field(description="Reservadas em lances")
    pending: int = Field(description="A liberar no fim da garantia")
    pending_release_at: datetime | None = None
    reference_value_cents: int = Field(description="Equivalência estimada; moedas não são sacáveis")
    expiring_soon: ExpiringCoins


class MoneyBalance(CamelModel):
    available_cents: int = Field(description="Saldo que pode ser usado ou sacado")
    sales_held_cents: int = Field(description="Vendas em custódia, ainda não liberadas")
    purchases_held_cents: int = Field(description="Compras suas em custódia")
    simulated: bool = True


class WalletOut(CamelModel):
    coins: CoinBalance
    money: MoneyBalance
    is_frozen: bool
    updated_at: datetime


class LotUseOut(CamelModel):
    lot_entry_id: str
    amount: int


class EntryOut(CamelModel):
    id: str
    currency: Currency
    type: EntryType
    category: EntryCategory
    description: str
    amount: int = Field(description="Valor com sinal: centavos em BRL, unidades em COINS")
    delta_available: int
    delta_locked: int
    delta_pending: int
    reference_type: str | None = None
    reference_id: str | None = None
    consumed_lots: list[LotUseOut] = Field(description="Lotes abatidos, do mais antigo ao novo")
    lot_remaining: int | None = Field(None, description="Saldo do lote aberto por este crédito")
    lot_expires_at: datetime | None = None
    created_at: datetime


class CoinLotOut(CamelModel):
    entry_id: str
    initial_amount: int
    remaining_amount: int
    expires_at: datetime
    created_at: datetime


class CoinLots(CamelModel):
    data: list[CoinLotOut] = Field(description="Em ordem de consumo (FIFO)")


class DepositIn(RequestModel):
    amount_cents: int = Field(gt=0, strict=True)
    method: DepositMethod


class WithdrawalIn(RequestModel):
    amount_cents: int = Field(gt=0, strict=True)


class MovementOut(CamelModel):
    entry: EntryOut
    wallet: WalletOut


async def _wallet_out(services: Services, user_id: str) -> WalletOut:
    snapshot = await services.balances.balance(user_id)
    wallet = snapshot.wallet
    return WalletOut(
        coins=CoinBalance(
            available=wallet.coins_available,
            locked=wallet.coins_locked,
            pending=wallet.coins_pending,
            pending_release_at=snapshot.next_cashback_release,
            reference_value_cents=wallet.coins_available * COIN_VALUE_CENTS,
            expiring_soon=ExpiringCoins(
                amount=snapshot.expiring_amount, within_days=30,
                first_expires_at=snapshot.first_expiry,
            ),
        ),
        money=MoneyBalance(
            available_cents=wallet.brl_available_cents,
            sales_held_cents=wallet.brl_sales_held_cents,
            purchases_held_cents=wallet.brl_purchases_held_cents,
        ),
        is_frozen=wallet.is_frozen,
        updated_at=wallet.updated_at,
    )


def _entry_out(item: StatementEntry) -> EntryOut:
    entry = item.entry
    # O valor principal é o primeiro movimento não nulo: disponível, pendente ou bloqueado.
    amount = entry.delta_available or entry.delta_pending or entry.delta_locked
    return EntryOut(
        id=entry.id, currency=entry.currency, type=entry.entry_type,
        category=entry.entry_type.category, description=entry.description, amount=amount,
        delta_available=entry.delta_available, delta_locked=entry.delta_locked,
        delta_pending=entry.delta_pending, reference_type=entry.reference_type,
        reference_id=entry.reference_id,
        consumed_lots=[LotUseOut.model_validate(u) for u in entry.consumed_lots],
        lot_remaining=item.lot_remaining,
        lot_expires_at=item.lot_expires_at,
        created_at=entry.created_at,
    )


@router.get("", response_model=WalletOut, summary="Saldo materializado")
async def get_wallet(user: User, services: Svc) -> WalletOut:
    return await _wallet_out(services, user.id)


@router.get("/statement", response_model=Page[EntryOut], summary="Extrato")
async def statement(
    user: User,
    services: Svc,
    currency: Currency = Currency.COINS,
    category: Annotated[EntryCategory | None, Query()] = None,
    since: Annotated[AwareDatetime | None, Query(alias="from")] = None,
    until: Annotated[AwareDatetime | None, Query(alias="to")] = None,
    cursor: Cursor = None,
    limit: Limit = 20,
) -> Page[EntryOut]:
    entries = await services.balances.statement(user.id, currency, category, since, until)
    page, meta = paginate(entries, cursor, limit)
    return Page[EntryOut](data=[_entry_out(e) for e in page], meta=meta)


@router.get("/coins/lots", response_model=CoinLots, summary="Lotes de moedas na ordem FIFO")
async def coin_lots(user: User, services: Svc) -> CoinLots:
    lots = await services.balances.lots(user.id)
    return CoinLots(data=[CoinLotOut.model_validate(x) for x in lots])


@router.post(
    "/deposits", status_code=201, response_model=MovementOut,
    summary="Depositar (sandbox)", dependencies=[Idempotent],
)
async def deposit(body: DepositIn, user: User, services: Svc) -> MovementOut:
    entry = await services.balances.deposit(
        user.id, user.email, body.amount_cents, body.method
    )
    return MovementOut(
        entry=_entry_out(entry), wallet=await _wallet_out(services, user.id)
    )


@router.post(
    "/withdrawals", status_code=201, response_model=MovementOut,
    summary="Sacar (sandbox)", dependencies=[Idempotent],
    description="Exige sessão com segundo fator (`aal2` no JWT do Supabase).",
)
async def withdraw(body: WithdrawalIn, user: User, services: Svc) -> MovementOut:
    entry = await services.balances.withdraw(
        user.id, user.email, body.amount_cents, mfa_verified=user.claims.get("aal") == "aal2"
    )
    return MovementOut(
        entry=_entry_out(entry), wallet=await _wallet_out(services, user.id)
    )
