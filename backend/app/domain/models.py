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
    BID_HOLD = "BID_HOLD"  # lances em leilão (gravados pelo banco)
    BID_RELEASE = "BID_RELEASE"
    BID_CAPTURE_BURN = "BID_CAPTURE_BURN"
    ADMIN_ADJUSTMENT = "ADMIN_ADJUSTMENT"  # ex.: moedas devolvidas no cancelamento ou estorno
    CASHBACK_CANCEL = "CASHBACK_CANCEL"  # estorno por disputa (ADR-03, ADR-06): cashback não chega a liberar
    DEBIT_EXPIRATION = "DEBIT_EXPIRATION"

    @property
    def category(self) -> EntryCategory:
        if self in (
            EntryType.PURCHASE_HOLD,
            EntryType.SALE_HOLD,
            EntryType.CASHBACK_HOLD,
            EntryType.BID_HOLD,
        ):
            return EntryCategory.BLOQUEIO
        if self in (
            EntryType.WITHDRAWAL,
            EntryType.PURCHASE_RELEASE,
            EntryType.BOOST_PURCHASE,
            EntryType.SERVICE_DISCOUNT,
            EntryType.DEBIT_EXPIRATION,
            EntryType.CASHBACK_CANCEL,
            EntryType.BID_CAPTURE_BURN,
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
    CREATED = "CREATED"
    AWAITING_MEETUP = "AWAITING_MEETUP"
    DISPUTED = "DISPUTED"
    CANCELLED = "CANCELLED"  # desfeito antes da entrega
    IN_CUSTODY = "IN_CUSTODY"
    COMPLETED = "COMPLETED"
    REFUNDED = "REFUNDED"  # estornado por decisão da mesa de arbitragem (ADR-06)


class EscrowStatus(StrEnum):
    RETIDO = "RETIDO"
    LIBERADO = "LIBERADO"
    ESTORNADO = "ESTORNADO"


class EscrowFinalType(StrEnum):
    LIBERACAO_AUTOMATICA = "LIBERACAO_AUTOMATICA"
    LIBERACAO_ANTECIPADA = "LIBERACAO_ANTECIPADA"  # decisão da mesa favorável ao vendedor
    ESTORNO = "ESTORNO"  # decisão da mesa (ou revelia) favorável ao comprador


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
    serial_number: str | None = None  # número de série declarado no anúncio (STY031-RN06)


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
    route_destination: str = ""  # texto que a Routes API entende (ADR-26)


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
    buyer_checked_in_at: datetime | None = None
    seller_checked_in_at: datetime | None = None


@dataclass
class OrderView:
    """Pedido com a custódia e o último encontro, como as rotas respondem."""

    order: Order
    escrow: Escrow
    meetup: "Meetup | None" = None

    @property
    def seq(self) -> int:
        return self.order.seq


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


# ---------------------------------------------------------------------------
# Garantia, disputa, laudo técnico e arbitragem (ADR-03, ADR-06; EDTS-446)
# ---------------------------------------------------------------------------


class DisputeReason(StrEnum):
    """Duas portas de entrada para a mesma mesa de arbitragem (ADR-06)."""

    DEVOLUCAO = "DEVOLUCAO"  # pedido de garantia (STY031)
    RECLAMACAO = "RECLAMACAO"  # reclamação formal (STY033-STY035)


class DisputeStatus(StrEnum):
    ABERTA = "ABERTA"
    EM_MEDIACAO = "EM_MEDIACAO"
    EM_ANALISE_TECNICA = "EM_ANALISE_TECNICA"
    AGUARDANDO_DUPLA_APROVACAO = "AGUARDANDO_DUPLA_APROVACAO"
    RESOLVIDA_COMPRADOR = "RESOLVIDA_COMPRADOR"
    RESOLVIDA_VENDEDOR = "RESOLVIDA_VENDEDOR"
    ENCERRADA = "ENCERRADA"  # indeferida automaticamente (fora do prazo), sem mérito julgado


class ArbitrationDecisionType(StrEnum):
    REVELIA = "REVELIA"  # vendedor sem resposta em PRM-30 (3 dias): defere ao comprador
    MODERADOR = "MODERADOR"


class ArbitrationOutcome(StrEnum):
    REFUND_BUYER = "REFUND_BUYER"
    RELEASE_SELLER = "RELEASE_SELLER"


class ComplaintReason(StrEnum):
    ANUNCIO_FALSO = "ANUNCIO_FALSO"
    GOLPE = "GOLPE"
    CONDUTA_INADEQUADA = "CONDUTA_INADEQUADA"
    SPAM = "SPAM"
    OUTRO = "OUTRO"


class ComplaintStatus(StrEnum):
    ABERTA = "ABERTA"
    EM_ANALISE = "EM_ANALISE"
    PROCEDENTE = "PROCEDENTE"
    IMPROCEDENTE = "IMPROCEDENTE"


class SanctionType(StrEnum):
    """Mesmos valores de `public.sanction_type` (migração 0001)."""

    WARNING = "WARNING"
    TEMP_SUSPENSION = "TEMP_SUSPENSION"
    PERMANENT_BAN = "PERMANENT_BAN"


@dataclass
class TechnicalReport:
    """Laudo técnico anexado à disputa: relato, vídeo e número de série (STY031-RN03)."""

    id: str
    seq: int
    dispute_id: str
    submitted_by: str
    relato: str
    video_url: str
    serial_number_informed: str
    serial_number_matches: bool | None  # None quando o anúncio não declarou número de série
    photo_urls: tuple[str, ...]
    created_at: datetime


@dataclass
class Dispute:
    """Garantia (devolução) ou reclamação formal sobre um pedido (ADR-03, ADR-06)."""

    id: str
    seq: int
    order_id: str
    buyer_id: str
    seller_id: str
    opened_by: str
    reason: DisputeReason
    description: str
    created_at: datetime
    response_deadline: datetime  # PRM-30: 3 dias para o vendedor responder
    status: DisputeStatus = DisputeStatus.ABERTA
    escalation_level: int = 1  # PRM-34: 2 níveis de atendimento
    updated_at: datetime | None = None
    resolution_notes: str | None = None
    resolved_at: datetime | None = None
    escalation_request_deadline: datetime | None = None  # PRM-33: 10 dias após a decisão
    seller_responded_at: datetime | None = None  # só a resposta do vendedor evita a revelia
    timeline: list[TimelineEvent] = field(default_factory=list)
    # Contrato do app (EDTS-470): a devolução é uma disputa DEVOLUCAO com estes extras.
    return_reason: str | None = None  # NAO_LIGA | SERIAL_DIVERGENTE | DEFEITO_NAO_INFORMADO
    claim_type: str | None = None  # tipo da reclamação (tela 034)
    desired_solution: str | None = None  # ESTORNO_TOTAL | TROCA
    request_technician: bool = False
    evidence_ids: tuple[str, ...] = ()  # ids opacos devolvidos pelo app (sem endpoint de mídia)
    revelia: bool = False  # decidida por revelia do vendedor (PRM-30)

    @property
    def number(self) -> str:
        """Protocolo legível, derivado do id (sem coluna própria no banco): GAR-… ou DSP-…"""
        prefix = "GAR" if self.reason is DisputeReason.DEVOLUCAO else "DSP"
        return f"{prefix}-{self.id.replace('-', '')[:6].upper()}"


@dataclass
class ArbitrationDecision:
    """Decisão da mesa de arbitragem; dupla aprovação acima do limiar (ADR-06)."""

    id: str
    dispute_id: str
    order_id: str
    decision_type: ArbitrationDecisionType
    outcome: ArbitrationOutcome
    amount_cents: int
    reason: str
    rubric_criteria: dict
    requires_dual_approval: bool
    moderator_1_id: str | None
    decided_at: datetime
    escalation_level: int = 1
    moderator_2_id: str | None = None
    finalized: bool = False
    finalized_at: datetime | None = None


@dataclass
class Complaint:
    """Denúncia de um usuário contra outro (ADR-06, ADR-09)."""

    id: str
    seq: int
    reporter_id: str
    reported_user_id: str
    reason: ComplaintReason
    description: str
    created_at: datetime
    evidence_urls: tuple[str, ...] = ()
    order_id: str | None = None
    status: ComplaintStatus = ComplaintStatus.ABERTA
    moderator_id: str | None = None
    resolution_notes: str | None = None
    resolved_at: datetime | None = None


@dataclass
class Sanction:
    """Sanção aplicada a um usuário; banimento definitivo exige dois moderadores distintos
    (STY050-RN03, mesmo critério de dupla aprovação do ADR-06)."""

    id: str
    seq: int
    user_id: str
    type: SanctionType
    reason: str
    moderator_1_id: str
    applied_at: datetime
    complaint_id: str | None = None
    dispute_id: str | None = None
    expires_at: datetime | None = None  # só em TEMP_SUSPENSION
    requires_dual_approval: bool = False
    moderator_2_id: str | None = None
    finalized: bool = True
    revoked: bool = False
