"""Garantia, devolução, disputa e decisão como as rotas as usam.

Há duas implementações com a mesma interface: a daqui, sobre o `DisputeService` em memória
(sem `DATABASE_URL`), e a de `disputes_postgres`, que o `main.py` coloca no lugar quando há
banco. As duas devolvem os modelos de `app.domain.models`.
"""

from typing import TYPE_CHECKING, Protocol

from app.domain.models import (
    ArbitrationDecision,
    ArbitrationOutcome,
    Dispute,
    DisputeReason,
    DisputeStatus,
    TechnicalReport,
)

if TYPE_CHECKING:
    from app.services.disputes import DisputeService


class Cases(Protocol):
    async def abrir(
        self, buyer_id: str, order_id: str, reason: DisputeReason, description: str
    ) -> Dispute: ...

    async def abrir_devolucao(
        self, buyer_id: str, order_id: str, *, reason: str, description: str,
        serial_number: str, evidence_ids: tuple[str, ...],
    ) -> Dispute: ...

    async def abrir_reclamacao(
        self, buyer_id: str, order_id: str, *, claim_type: str, desired_solution: str,
        description: str, evidence_ids: tuple[str, ...], request_technician: bool,
    ) -> Dispute: ...

    async def get(self, user_id: str, dispute_id: str) -> Dispute: ...

    async def get_as(self, user_id: str, dispute_id: str, reason: DisputeReason) -> Dispute: ...

    async def list_for(
        self, user_id: str, status: DisputeStatus | None, *,
        reason: DisputeReason | None = None, order_id: str | None = None,
    ) -> list[Dispute]: ...

    async def fila_arbitragem(self) -> list[Dispute]: ...

    async def submeter_laudo(
        self, user_id: str, dispute_id: str, *, relato: str, video_url: str,
        serial_number_informed: str, photo_urls: tuple[str, ...] = (),
    ) -> TechnicalReport: ...

    async def add_evidence(
        self, user_id: str, dispute_id: str, *, kind: str, tag: str | None,
        text: str | None, url: str | None,
    ) -> TechnicalReport: ...

    async def responder_devolucao(
        self, user_id: str, return_id: str, *, message: str
    ) -> Dispute:
        """O vendedor recusa a devolução e justifica (PRM-30): conta como resposta e leva o caso
        à análise, sem estorno automático."""

    async def laudos(self, user_id: str, dispute_id: str) -> list[TechnicalReport]: ...

    async def decidir(
        self, moderator_id: str | None, dispute_id: str, outcome: ArbitrationOutcome,
        reason: str, rubric: dict | None = None,
    ) -> ArbitrationDecision: ...

    async def decisao(self, dispute_id: str) -> ArbitrationDecision | None: ...

    async def escalonar(self, user_id: str, dispute_id: str) -> Dispute: ...

    async def sweep_revelia(self) -> None: ...


class MemoryCases:
    def __init__(self, service: "DisputeService") -> None:
        self.service = service

    async def abrir(self, buyer_id, order_id, reason, description):
        return self.service.abrir(buyer_id, order_id, reason, description)

    async def abrir_devolucao(self, buyer_id, order_id, **kwargs):
        return self.service.abrir_devolucao(buyer_id, order_id, **kwargs)

    async def abrir_reclamacao(self, buyer_id, order_id, **kwargs):
        return self.service.abrir_reclamacao(buyer_id, order_id, **kwargs)

    async def get(self, user_id, dispute_id):
        return self.service.get(user_id, dispute_id)

    async def get_as(self, user_id, dispute_id, reason):
        return self.service.get_as(user_id, dispute_id, reason)

    async def list_for(self, user_id, status, *, reason=None, order_id=None):
        return self.service.list_for(user_id, status, reason=reason, order_id=order_id)

    async def fila_arbitragem(self):
        return self.service.fila_arbitragem()

    async def submeter_laudo(self, user_id, dispute_id, **kwargs):
        return self.service.submeter_laudo(user_id, dispute_id, **kwargs)

    async def add_evidence(self, user_id, dispute_id, **kwargs):
        return self.service.add_evidence(user_id, dispute_id, **kwargs)

    async def responder_devolucao(self, user_id, return_id, *, message):
        return self.service.responder_devolucao(user_id, return_id, message=message)

    async def laudos(self, user_id, dispute_id):
        return self.service.laudos(user_id, dispute_id)

    async def decidir(self, moderator_id, dispute_id, outcome, reason, rubric=None):
        return self.service.decidir(moderator_id, dispute_id, outcome, reason, rubric)

    async def decisao(self, dispute_id):
        return self.service.decisao(dispute_id)

    async def escalonar(self, user_id, dispute_id):
        return self.service.escalonar(user_id, dispute_id)

    async def sweep_revelia(self):
        self.service.sweep_revelia()
