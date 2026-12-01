"""Armazenamento em memória (desenvolvimento e testes).

Os serviços são síncronos e rodam no event loop, sem `await` no meio: cada operação é
atômica dentro de **um** processo. Todos validam antes de alterar o estado. No PostgreSQL
isso vira transação com `SELECT ... FOR UPDATE` nas funções do schema `private` (ADR-09).
"""

import itertools
import uuid

from app.domain.models import (
    ArbitrationDecision,
    ChatMessage,
    ChatThread,
    CoinLot,
    Complaint,
    Dispute,
    Escrow,
    LedgerEntry,
    Meetup,
    Notification,
    Offer,
    Order,
    Proposal,
    QrCode,
    Sanction,
    TechnicalReport,
    Wallet,
)


class MemoryStore:
    def __init__(self) -> None:
        self.offers: dict[str, Offer] = {}
        self.wallets: dict[str, Wallet] = {}
        self.ledger: list[LedgerEntry] = []
        self.lots: dict[str, CoinLot] = {}
        self.proposals: dict[str, Proposal] = {}
        self.threads: dict[str, ChatThread] = {}
        self.messages: list[ChatMessage] = []
        self.orders: dict[str, Order] = {}
        self.escrows: dict[str, Escrow] = {}  # chave: order_id (UNIQUE, ADR-14)
        self.meetups: dict[str, Meetup] = {}
        self.qr_codes: dict[str, QrCode] = {}  # chave: jti
        self.notifications: list[Notification] = []
        self.disputes: dict[str, Dispute] = {}
        self.technical_reports: list[TechnicalReport] = []
        self.arbitration_decisions: dict[str, ArbitrationDecision] = {}  # chave: dispute_id
        self.complaints: dict[str, Complaint] = {}
        self.sanctions: list[Sanction] = []
        self._seq = itertools.count(1)
        self._order_number = itertools.count(1001)

    def next_seq(self) -> int:
        return next(self._seq)

    def next_order_number(self) -> str:
        return f"STY-{next(self._order_number)}"

    @staticmethod
    def new_id() -> str:
        return str(uuid.uuid4())
