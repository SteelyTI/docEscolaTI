"""Entidades de negociação, carteira e custódia.

Os nomes seguem as migrações do banco (EDTS-376 e EDTS-412) onde elas já existem.
Valores em reais são centavos inteiros; moedas do Steely são inteiros (ADR-13).
"""

from dataclasses import dataclass, field
from datetime import datetime
from enum import StrEnum


class OfferStatus(StrEnum):
    ATIVA = "ATIVA"
    PAUSADA = "PAUSADA"
    RESERVADA = "RESERVADA"
    VENDIDA = "VENDIDA"
    FINALIZADA = "FINALIZADA"
    REMOVIDA = "REMOVIDA"


class Currency(StrEnum):
    COINS = "COINS"
    BRL = "BRL"


class EntryCategory(StrEnum):
    """Filtros do extrato (tela 038: Tudo, Ganhos, Gastos, Bloqueios)."""

    GANHO = "GANHO"
    GASTO = "GASTO"
    BLOQUEIO = "BLOQUEIO"


class EntryType(StrEnum):
    # Reais simulados
    DEPOSIT = "DEPOSIT"
    WITHDRAWAL = "WITHDRAWAL"
    PURCHASE_HOLD = "PURCHASE_HOLD"
    PURCHASE_RELEASE = "PURCHASE_RELEASE"
    SALE_HOLD = "SALE_HOLD"
    SALE_RELEASE = "SALE_RELEASE"
    # Moedas (ADR-10)
    SIGNUP_BONUS = "SIGNUP_BONUS"
    SCANNER_REWARD = "SCANNER_REWARD"
    CAPTCHA_REWARD = "CAPTCHA_REWARD"
    REVIEW_REWARD = "REVIEW_REWARD"
    ECOPONTO_REWARD = "ECOPONTO_REWARD"
    BOOST_PURCHASE = "BOOST_PURCHASE"
    SERVICE_DISCOUNT = "SERVICE_DISCOUNT"
    CASHBACK_HOLD = "CASHBACK_HOLD"
    CASHBACK_RELEASE = "CASHBACK_RELEASE"
    DEBIT_EXPIRATION = "DEBIT_EXPIRATION"

    @property
    def category(self) -> EntryCategory:
        if self in (EntryType.PURCHASE_HOLD, EntryType.SALE_HOLD, EntryType.CASHBACK_HOLD):
            return EntryCategory.BLOQUEIO
        if self in (
            EntryType.WITHDRAWAL,
            EntryType.PURCHASE_RELEASE,
            EntryType.BOOST_PURCHASE,
            EntryType.SERVICE_DISCOUNT,
            EntryType.DEBIT_EXPIRATION,
        ):
            return EntryCategory.GASTO
        return EntryCategory.GANHO


class Party(StrEnum):
    COMPRADOR = "COMPRADOR"
    VENDEDOR = "VENDEDOR"


class ProposalStatus(StrEnum):
    PENDENTE = "PENDENTE"
    ACEITA = "ACEITA"
    RECUSADA = "RECUSADA"
    CANCELADA = "CANCELADA"
    EXPIRADA = "EXPIRADA"


class DeliveryMode(StrEnum):
    PONTO_SEGURO = "PONTO_SEGURO"
    LOCAL_COMBINADO = "LOCAL_COMBINADO"


class PaymentMethod(StrEnum):
    """Formas aceitas pelo gateway (no banco: `PIX` e `CARTAO`, migração 0006)."""

    PIX_SANDBOX = "PIX_SANDBOX"
    CARTAO_SANDBOX = "CARTAO_SANDBOX"


class DepositMethod(StrEnum):
    PIX_SANDBOX = "PIX_SANDBOX"
    CARTAO_SANDBOX = "CARTAO_SANDBOX"


class CustodyReleaseStatus(StrEnum):
    AGUARDANDO_QR = "AGUARDANDO_QR"
    EM_GARANTIA_7D = "EM_GARANTIA_7D"
    LIBERADO_GATEWAY = "LIBERADO_GATEWAY"
    ESTORNADO_GATEWAY = "ESTORNADO_GATEWAY"


class OrderStatus(StrEnum):
    AWAITING_MEETUP = "AWAITING_MEETUP"
    IN_CUSTODY = "IN_CUSTODY"
    COMPLETED = "COMPLETED"


class EscrowStatus(StrEnum):
    RETIDO = "RETIDO"
    LIBERADO = "LIBERADO"
    ESTORNADO = "ESTORNADO"


class EscrowFinalType(StrEnum):
    LIBERACAO_AUTOMATICA = "LIBERACAO_AUTOMATICA"


class MeetupStatus(StrEnum):
    PENDENTE = "PENDENTE"
    CONFIRMADO = "CONFIRMADO"
    CONCLUIDO = "CONCLUIDO"
    CANCELADO = "CANCELADO"
    EXPIRADO = "EXPIRADO"


class NotificationCategory(StrEnum):
    NEGOCIACOES = "NEGOCIACOES"
    ANUNCIOS = "ANUNCIOS"
    CONTA = "CONTA"


@dataclass
class Offer:
    """Recorte do anúncio de que a negociação precisa (o módulo de ofertas é outra tarefa)."""

    id: str
    seller_id: str
    title: str
    price_cents: int
    min_price_cents: int | None = None
    allows_proposals: bool = True
    allows_trade: bool = False
    status: OfferStatus = OfferStatus.ATIVA
    reserved_for: str | None = None
    reserved_amount_cents: int | None = None
    reserved_proposal_id: str | None = None
    reserved_until: datetime | None = None


@dataclass
class Wallet:
    """Saldo materializado: atualizado junto com cada lançamento do extrato (ADR-10)."""

    user_id: str
    updated_at: datetime
    coins_available: int = 0
    coins_locked: int = 0
    coins_pending: int = 0
    brl_available_cents: int = 0
    brl_sales_held_cents: int = 0
    brl_purchases_held_cents: int = 0
    is_frozen: bool = False


@dataclass(frozen=True)
class LotUse:
    lot_entry_id: str
    amount: int


@dataclass(frozen=True)
class LedgerEntry:
    """Lançamento imutável. Em BRL, `delta_locked` é o valor em custódia."""

    id: str
    seq: int
    user_id: str
    currency: Currency
    entry_type: EntryType
    description: str
    created_at: datetime
    delta_available: int = 0
    delta_locked: int = 0
    delta_pending: int = 0
    reference_type: str | None = None
    reference_id: str | None = None
    consumed_lots: tuple[LotUse, ...] = ()


@dataclass
class CoinLot:
    entry_id: str
    seq: int
    user_id: str
    initial_amount: int
    remaining_amount: int
    expires_at: datetime
    created_at: datetime


@dataclass
class Proposal:
    id: str
    seq: int
    offer_id: str
    buyer_id: str
    seller_id: str
    amount_cents: int
    delivery_mode: DeliveryMode
    expires_at: datetime
    created_at: datetime
    updated_at: datetime
    trade_description: str | None = None
    trade_value_cents: int = 0
    safe_point_id: str | None = None
    message: str | None = None
    status: ProposalStatus = ProposalStatus.PENDENTE
    awaiting: Party = Party.VENDEDOR
    counter_rounds: int = 0

    @property
    def cash_amount_cents(self) -> int:
        return self.amount_cents - self.trade_value_cents


@dataclass
class ChatThread:
    id: str
    seq: int
    offer_id: str
    buyer_id: str
    seller_id: str
    created_at: datetime
    updated_at: datetime


@dataclass
class ChatMessage:
    id: str
    seq: int
    thread_id: str
    sender_id: str
    content: str
    created_at: datetime
    read_at: datetime | None = None


@dataclass(frozen=True)
class TimelineEvent:
    code: str
    label: str
    at: datetime


@dataclass
class Order:
    id: str
    seq: int
    number: str
    offer_id: str
    offer_title: str
    buyer_id: str
    seller_id: str
    amount_cents: int  # valor da venda: é o que o vendedor recebe
    paid_cents: int  # cobrado do comprador no gateway, já com o desconto
    payment_method: PaymentMethod
    created_at: datetime
    proposal_id: str | None = None
    coins_discount_used: int = 0
    status: OrderStatus = OrderStatus.AWAITING_MEETUP
    delivered_at: datetime | None = None
    completed_at: datetime | None = None
    cashback_coins: int = 0
    has_open_dispute: bool = False
    timeline: list[TimelineEvent] = field(default_factory=list)

    @property
    def discount_cents(self) -> int:
        """Desconto em moedas, bancado pela plataforma."""
        return self.amount_cents - self.paid_cents


@dataclass
class Escrow:
    id: str
    order_id: str
    amount_cents: int
    held_at: datetime
    gateway_provider: str
    gateway_transaction_id: str
    custody_release_status: CustodyReleaseStatus = CustodyReleaseStatus.AGUARDANDO_QR
    status: EscrowStatus = EscrowStatus.RETIDO
    custody_releases_at: datetime | None = None  # definido só na entrega (ADR-03, ADR-23)
    finalized_at: datetime | None = None
    final_type: EscrowFinalType | None = None


@dataclass(frozen=True)
class SafePoint:
    id: str
    name: str
    address: str


@dataclass
class Meetup:
    id: str
    seq: int
    order_id: str
    place_name: str
    place_address: str
    scheduled_at: datetime
    confirm_by: datetime
    created_at: datetime
    safe_point_id: str | None = None
    notes: str | None = None
    status: MeetupStatus = MeetupStatus.PENDENTE


@dataclass
class QrCode:
    jti: str
    order_id: str
    meetup_id: str
    manual_code: str
    payload: str
    valid_from: datetime
    valid_until: datetime
    revoked: bool = False
    used_at: datetime | None = None
    device_scanned_at: datetime | None = None  # só auditoria (ADR-23)
    failed_attempts: int = 0


@dataclass
class Notification:
    id: str
    seq: int
    user_id: str
    category: NotificationCategory
    type: str
    title: str
    body: str
    created_at: datetime
    reference_type: str | None = None
    reference_id: str | None = None
    read_at: datetime | None = None
