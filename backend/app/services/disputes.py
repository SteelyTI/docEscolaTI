"""Garantia, disputa, laudo técnico e arbitragem (ADR-03, ADR-06; telas 031, 033-035).

O comprador tem 7 dias da entrega (PRM-29) para pedir devolução ou abrir reclamação. Abrir
qualquer um dos dois pausa a liberação do escrow (`order.has_open_dispute`). A mesa de
arbitragem decide por critério objetivo quando possível (revelia do vendedor em 3 dias,
PRM-30) ou por moderador; estorno ao comprador ou qualquer disputa de valor acima do limiar
exige dois moderadores distintos (dupla aprovação, ADR-06).
"""

from datetime import timedelta

from app.core.errors import ProblemError
from app.domain.models import (
    ArbitrationDecision,
    ArbitrationDecisionType,
    ArbitrationOutcome,
    Dispute,
    DisputeReason,
    DisputeStatus,
    EscrowStatus,
    OrderStatus,
    TechnicalReport,
    TimelineEvent,
)
from app.services.base import Context, not_found
from app.services.content_moderation import ensure_clean
from app.services.notifications import NotificationService
from app.services.orders import OrderService


def is_open(dispute: Dispute) -> bool:
    return dispute.status not in (
        DisputeStatus.RESOLVIDA_COMPRADOR, DisputeStatus.RESOLVIDA_VENDEDOR, DisputeStatus.ENCERRADA,
    )


class DisputeService:
    def __init__(self, ctx: Context, orders: OrderService, notifications: NotificationService) -> None:
        self.ctx = ctx
        self.orders = orders
        self.notifications = notifications

    # ---------- garantia e abertura de disputa ----------

    def abrir(
        self,
        buyer_id: str,
        order_id: str,
        reason: DisputeReason,
        description: str,
        *,
        contract: bool = False,
        field: str = "body.descricao",
        extras: dict | None = None,
    ) -> Dispute:
        """Abre garantia ou reclamação. `contract=True` usa os códigos de erro do app mobile
        (ORDER_NOT_DELIVERED, WARRANTY_EXPIRED, RETURN_*), as rotas em português mantêm os seus."""
        order = self.orders.get(buyer_id, order_id)
        if order.buyer_id != buyer_id:
            raise ProblemError(403, "FORBIDDEN", "Só o comprador pode abrir garantia ou disputa.")
        if order.delivered_at is None:
            if contract:
                raise ProblemError(
                    422, "ORDER_NOT_DELIVERED", "A garantia só começa depois da entrega confirmada."
                )
            raise ProblemError(
                409, "CONFLICT", "A garantia só começa a contar depois da entrega confirmada."
            )
        open_ones = [d for d in self.ctx.store.disputes.values() if d.order_id == order.id and is_open(d)]
        if contract and open_ones:
            if any(d.reason is DisputeReason.RECLAMACAO for d in open_ones):
                raise ProblemError(409, "DISPUTE_ALREADY_OPEN", "Já existe uma disputa em aberto.")
            if reason is DisputeReason.DEVOLUCAO:
                raise ProblemError(409, "RETURN_ALREADY_OPEN", "Já existe uma devolução em aberto.")
            raise ProblemError(
                409, "RETURN_PENDING", "A devolução em aberto precisa ser decidida antes da disputa."
            )
        if order.has_open_dispute:
            raise ProblemError(409, "DISPUTE_ALREADY_OPEN", "Já existe uma disputa em aberto.")

        now = self.ctx.now()
        window_ends = order.delivered_at + timedelta(days=self.ctx.settings.custody_days)
        if now > window_ends:
            raise ProblemError(
                422, "WARRANTY_EXPIRED" if contract else "DISPUTE_WINDOW_EXPIRED",
                f"A garantia de {self.ctx.settings.custody_days} dias já terminou.",
            )
        if (
            order.status is not OrderStatus.IN_CUSTODY
            or self.orders.escrow(order).status is not EscrowStatus.RETIDO
        ):
            # Pedido já decidido ou concluído: um novo pedido não teria o que decidir.
            raise ProblemError(
                409, "CONFLICT", "A garantia só pode ser pedida enquanto o valor está em custódia."
            )
        ensure_clean(description, field, buyer_id)

        store = self.ctx.store
        dispute = Dispute(
            id=store.new_id(), seq=store.next_seq(), order_id=order.id, buyer_id=order.buyer_id,
            seller_id=order.seller_id, opened_by=buyer_id, reason=reason, description=description,
            created_at=now, response_deadline=now + timedelta(days=self.ctx.settings.dispute_response_days),
            **(extras or {}),
        )
        store.disputes[dispute.id] = dispute
        order.has_open_dispute = True
        label = "Garantia solicitada" if reason is DisputeReason.DEVOLUCAO else "Reclamação aberta"
        self.orders.add_event(order, "DISPUTE_OPENED", label)
        dispute.timeline.append(TimelineEvent("OPENED", label, now))
        for user_id in (order.buyer_id, order.seller_id):
            self.notifications.notify(
                user_id, "DISPUTE_OPENED", "Disputa aberta",
                f"Pedido {order.number}: a liberação do valor está pausada até a decisão.",
                reference=("ORDER", order.id),
            )
        return dispute

    def abrir_devolucao(
        self,
        buyer_id: str,
        order_id: str,
        *,
        reason: str,
        description: str,
        serial_number: str,
        evidence_ids: tuple[str, ...],
    ) -> Dispute:
        """`POST /orders/{id}/returns`: relato, série e vídeo são obrigatórios (ADR-06)."""
        errors = []
        if len(description.strip()) < 10:
            errors.append({"field": "description", "message": "Descreva o problema (mín. 10 letras)."})
        if not serial_number.strip():
            errors.append({"field": "serialNumber", "message": "Informe o número de série."})
        if not evidence_ids:
            errors.append({"field": "evidenceIds", "message": "Envie o vídeo da evidência."})
        if errors:
            raise ProblemError(
                422, "EVIDENCE_REQUIRED",
                "Relato, número de série e vídeo são obrigatórios (STY031-RN03).", errors=errors,
            )
        dispute = self.abrir(
            buyer_id, order_id, DisputeReason.DEVOLUCAO, description, contract=True,
            field="body.description",
            extras={"return_reason": reason, "evidence_ids": evidence_ids},
        )
        self._add_report(dispute, buyer_id, relato=description, serial=serial_number.strip())
        return dispute

    def abrir_reclamacao(
        self,
        buyer_id: str,
        order_id: str,
        *,
        claim_type: str,
        desired_solution: str,
        description: str,
        evidence_ids: tuple[str, ...],
        request_technician: bool,
    ) -> Dispute:
        return self.abrir(
            buyer_id, order_id, DisputeReason.RECLAMACAO, description, contract=True,
            field="body.description",
            extras={
                "claim_type": claim_type, "desired_solution": desired_solution,
                "evidence_ids": evidence_ids, "request_technician": request_technician,
            },
        )

    # ---------- consulta e acompanhamento ----------

    def get(self, user_id: str, dispute_id: str, *, as_moderator: bool = False) -> Dispute:
        dispute = self.ctx.store.disputes.get(dispute_id)
        if dispute is None:
            raise not_found("Disputa")
        if not as_moderator and user_id not in (dispute.buyer_id, dispute.seller_id):
            raise not_found("Disputa")
        return dispute

    def list_for(
        self, user_id: str, status: DisputeStatus | None, *,
        reason: DisputeReason | None = None, order_id: str | None = None,
    ) -> list[Dispute]:
        return [
            d for d in self.ctx.store.disputes.values()
            if user_id in (d.buyer_id, d.seller_id) and (status is None or d.status is status)
            and (reason is None or d.reason is reason)
            and (order_id is None or d.order_id == order_id)
        ]

    def get_as(self, user_id: str, dispute_id: str, reason: DisputeReason) -> Dispute:
        """Detalhe pelo contrato do app: devolução e reclamação têm rotas e 404 próprios."""
        dispute = self.ctx.store.disputes.get(dispute_id)
        if dispute is None or dispute.reason is not reason or user_id not in (
            dispute.buyer_id, dispute.seller_id,
        ):
            code = "RETURN_NOT_FOUND" if reason is DisputeReason.DEVOLUCAO else "DISPUTE_NOT_FOUND"
            raise ProblemError(404, code, "Registro não encontrado.")
        return dispute

    def reports_of(self, dispute_id: str) -> list[TechnicalReport]:
        return [r for r in self.ctx.store.technical_reports if r.dispute_id == dispute_id]

    def fila_arbitragem(self) -> list[Dispute]:
        """Disputas pendentes de decisão (fila da mesa)."""
        pending = (
            DisputeStatus.ABERTA, DisputeStatus.EM_MEDIACAO,
            DisputeStatus.EM_ANALISE_TECNICA, DisputeStatus.AGUARDANDO_DUPLA_APROVACAO,
        )
        return [d for d in self.ctx.store.disputes.values() if d.status in pending]

    # ---------- laudo técnico ----------

    def submeter_laudo(
        self,
        user_id: str,
        dispute_id: str,
        *,
        relato: str,
        video_url: str,
        serial_number_informed: str,
        photo_urls: tuple[str, ...] = (),
    ) -> TechnicalReport:
        dispute = self.get(user_id, dispute_id)
        if dispute.status not in (
            DisputeStatus.ABERTA, DisputeStatus.EM_MEDIACAO, DisputeStatus.EM_ANALISE_TECNICA,
        ):
            raise ProblemError(409, "DISPUTE_NOT_OPEN", "Esta disputa já foi decidida.")
        if not (relato.strip() and video_url.strip() and serial_number_informed.strip()):
            raise ProblemError(
                422, "EVIDENCE_INCOMPLETE",
                "Relato, vídeo e número de série são obrigatórios (STY031-RN03); "
                "complemente o pedido.",
            )

        ensure_clean(relato, "body.relato", user_id)
        report = self._add_report(
            dispute, user_id, relato=relato, video=video_url,
            serial=serial_number_informed, photos=tuple(photo_urls),
        )
        dispute.status = DisputeStatus.EM_ANALISE_TECNICA
        order = self.ctx.store.orders[dispute.order_id]
        order = self.ctx.store.orders[dispute.order_id]
        self.orders.add_event(order, "TECHNICAL_REPORT_SUBMITTED", "Laudo técnico enviado")
        dispute.timeline.append(TimelineEvent("REPORT_SUBMITTED", "Laudo técnico enviado", report.created_at))
        return report

    def _add_report(
        self, dispute: Dispute, user_id: str, *, relato: str = "", video: str = "",
        serial: str = "", photos: tuple[str, ...] = (),
    ) -> TechnicalReport:
        store = self.ctx.store
        order = store.orders[dispute.order_id]
        offer = self.orders.offers.get(order.offer_id)
        matches = (
            None if not (serial and offer.serial_number)
            else serial.strip() == offer.serial_number.strip()
        )
        now = self.ctx.now()
        report = TechnicalReport(
            id=store.new_id(), seq=store.next_seq(), dispute_id=dispute.id, submitted_by=user_id,
            relato=relato, video_url=video, serial_number_informed=serial,
            serial_number_matches=matches, photo_urls=photos, created_at=now,
        )
        store.technical_reports.append(report)
        dispute.updated_at = now
        if user_id == dispute.seller_id and dispute.seller_responded_at is None:
            dispute.seller_responded_at = now  # a resposta do vendedor (PRM-30)
        return report

    def add_evidence(
        self, user_id: str, dispute_id: str, *, kind: str, tag: str | None,
        text: str | None, url: str | None,
    ) -> TechnicalReport:
        """`POST /disputes/{id}/evidences`: vira um laudo (vídeo, foto, série ou relato)."""
        dispute = self.ctx.store.disputes.get(dispute_id)
        if (
            dispute is None or dispute.reason is not DisputeReason.RECLAMACAO
            or user_id not in (dispute.buyer_id, dispute.seller_id)
        ):
            raise ProblemError(404, "DISPUTE_NOT_FOUND", "Disputa não encontrada.")
        if not is_open(dispute):
            raise ProblemError(409, "DISPUTE_CLOSED", "Esta disputa já foi decidida.")
        if kind == "TEXT" and tag != "SERIAL":
            ensure_clean(text, "body.text", user_id)
        if kind == "VIDEO":
            report = self._add_report(dispute, user_id, video=url or "")
        elif kind == "PHOTO":
            report = self._add_report(dispute, user_id, photos=(url or "",))
        elif tag == "SERIAL":
            report = self._add_report(dispute, user_id, serial=text or "")
        else:
            report = self._add_report(dispute, user_id, relato=text or "")
        dispute.status = DisputeStatus.EM_ANALISE_TECNICA
        dispute.updated_at = self.ctx.now()
        if user_id == dispute.seller_id and dispute.seller_responded_at is None:
            dispute.seller_responded_at = dispute.updated_at  # a resposta do vendedor (PRM-30)
        order = self.ctx.store.orders[dispute.order_id]
        self.orders.add_event(order, "TECHNICAL_REPORT_SUBMITTED", "Laudo técnico enviado")
        dispute.timeline.append(TimelineEvent("EVIDENCE_ADDED", "Evidência enviada", report.created_at))
        return report

    def responder_devolucao(self, user_id: str, return_id: str, *, message: str) -> Dispute:
        """Recusa da devolução pelo vendedor (`POST /returns/{id}/respond`)."""
        dispute = self.get_as(user_id, return_id, DisputeReason.DEVOLUCAO)
        if user_id != dispute.seller_id:
            raise ProblemError(403, "NOT_ORDER_SELLER", "Só o vendedor responde à devolução.")
        if not is_open(dispute):
            raise ProblemError(409, "RETURN_CLOSED", "Esta devolução já foi decidida.")
        if dispute.seller_responded_at is not None:
            raise ProblemError(409, "RETURN_ALREADY_ANSWERED", "Você já respondeu a esta devolução.")
        ensure_clean(message, "body.message", user_id)
        report = self._add_report(dispute, user_id, relato=message)
        dispute.status = DisputeStatus.EM_ANALISE_TECNICA
        dispute.updated_at = report.created_at
        dispute.seller_responded_at = report.created_at  # a resposta do vendedor (PRM-30)
        order = self.ctx.store.orders[dispute.order_id]
        self.orders.add_event(order, "RETURN_REFUSED", "Vendedor recusou a devolução")
        dispute.timeline.append(
            TimelineEvent("SELLER_RESPONDED", "Vendedor respondeu à devolução", report.created_at)
        )
        return dispute

    def laudos(self, user_id: str, dispute_id: str) -> list[TechnicalReport]:
        self.get(user_id, dispute_id)  # garante participação
        return [r for r in self.ctx.store.technical_reports if r.dispute_id == dispute_id]

    # ---------- decisão da mesa de arbitragem ----------

    def decidir(
        self,
        moderator_id: str | None,
        dispute_id: str,
        outcome: ArbitrationOutcome,
        reason: str,
        rubric: dict | None = None,
        *,
        is_revelia: bool = False,
    ) -> ArbitrationDecision:
        dispute = self.ctx.store.disputes.get(dispute_id)
        if dispute is None:
            raise not_found("Disputa")
        if dispute.status in (DisputeStatus.RESOLVIDA_COMPRADOR, DisputeStatus.RESOLVIDA_VENDEDOR):
            raise ProblemError(409, "DECISION_ALREADY_FINALIZED", "Esta disputa já foi decidida.")
        if not is_revelia and moderator_id is None:
            raise ProblemError(422, "MODERATOR_ID_REQUIRED", "Informe o moderador responsável.")

        order = self.ctx.store.orders[dispute.order_id]
        self.orders.ensure_resolvable(
            order, outcome is ArbitrationOutcome.REFUND_BUYER, dispute.escalation_level
        )
        decision_type = ArbitrationDecisionType.REVELIA if is_revelia else ArbitrationDecisionType.MODERADOR
        store = self.ctx.store
        now = self.ctx.now()
        decision = store.arbitration_decisions.get(dispute_id)

        if decision is None:
            needs_dual = decision_type is ArbitrationDecisionType.MODERADOR and (
                outcome is ArbitrationOutcome.REFUND_BUYER
                or order.amount_cents > self.ctx.settings.arbitration_dual_approval_threshold_cents
            )
            decision = ArbitrationDecision(
                id=store.new_id(), dispute_id=dispute.id, order_id=order.id,
                decision_type=decision_type, outcome=outcome, amount_cents=order.amount_cents,
                reason=reason, rubric_criteria=rubric or {}, requires_dual_approval=needs_dual,
                moderator_1_id=moderator_id, decided_at=now, escalation_level=dispute.escalation_level,
                finalized=not needs_dual, finalized_at=None if needs_dual else now,
            )
            store.arbitration_decisions[dispute_id] = decision
            if needs_dual:
                dispute.status = DisputeStatus.AGUARDANDO_DUPLA_APROVACAO
                dispute.updated_at = now
                return decision
        else:
            if decision.finalized:
                raise ProblemError(409, "DECISION_ALREADY_FINALIZED", "Decisão já finalizada.")
            if decision.moderator_1_id == moderator_id:
                raise ProblemError(
                    403, "DISTINCT_SECOND_MODERATOR_REQUIRED",
                    "O segundo aprovador precisa ser um moderador diferente (R-04).",
                )
            decision.moderator_2_id = moderator_id
            decision.finalized = True
            decision.finalized_at = now

        dispute.status = (
            DisputeStatus.RESOLVIDA_COMPRADOR if decision.outcome is ArbitrationOutcome.REFUND_BUYER
            else DisputeStatus.RESOLVIDA_VENDEDOR
        )
        dispute.resolution_notes = decision.reason
        dispute.revelia = decision.decision_type is ArbitrationDecisionType.REVELIA
        dispute.timeline.append(TimelineEvent(
            "DECIDED",
            "Decidida por revelia do vendedor" if dispute.revelia else "Decisão da mesa de arbitragem",
            now,
        ))
        dispute.resolved_at = now
        dispute.updated_at = now
        dispute.escalation_request_deadline = now + timedelta(
            days=self.ctx.settings.dispute_escalation_request_days
        )

        if decision.outcome is ArbitrationOutcome.REFUND_BUYER:
            self.orders.resolve_refund(order, dispute.escalation_level)
        else:
            self.orders.resolve_release_early(order, dispute.escalation_level)
        return decision

    def decisao(self, dispute_id: str) -> ArbitrationDecision | None:
        return self.ctx.store.arbitration_decisions.get(dispute_id)

    # ---------- revelia e escalamento ----------

    def sweep_revelia(self) -> None:
        """Equivale à varredura do ADR-16: vendedor sem resposta em 3 dias (PRM-30) defere
        a disputa ao comprador por revelia, sem precisar de um moderador."""
        now = self.ctx.now()
        for dispute in self.ctx.store.disputes.values():
            if (
                dispute.status not in (
                    DisputeStatus.ABERTA, DisputeStatus.EM_MEDIACAO,
                    DisputeStatus.EM_ANALISE_TECNICA,
                )
                or dispute.escalation_level > 1
                or dispute.seller_responded_at is not None
                or dispute.response_deadline > now
                or dispute.id in self.ctx.store.arbitration_decisions
            ):
                continue
            self.decidir(
                None, dispute.id, ArbitrationOutcome.REFUND_BUYER,
                "Revelia: o vendedor não respondeu no prazo (PRM-30).", is_revelia=True,
            )

    def escalonar(self, user_id: str, dispute_id: str) -> Dispute:
        """Pedido de escalamento ao nível 2 (STY034, PRM-33): reabre a disputa para uma
        nova rodada de decisão, dentro de 10 dias da primeira decisão."""
        dispute = self.get(user_id, dispute_id)
        if dispute.status not in (DisputeStatus.RESOLVIDA_COMPRADOR, DisputeStatus.RESOLVIDA_VENDEDOR):
            raise ProblemError(409, "ESCALATION_NOT_ALLOWED", "Só dá para escalar após uma decisão.")
        if dispute.escalation_level >= 2:
            raise ProblemError(409, "ESCALATION_NOT_ALLOWED", "Já está no segundo nível de atendimento.")
        if dispute.escalation_request_deadline is None or self.ctx.now() > dispute.escalation_request_deadline:
            raise ProblemError(409, "ESCALATION_WINDOW_CLOSED", "O prazo para pedir escalamento acabou.")

        order = self.ctx.store.orders[dispute.order_id]
        order.has_open_dispute = True
        dispute.escalation_level = 2
        dispute.status = DisputeStatus.EM_ANALISE_TECNICA
        dispute.resolved_at = None
        dispute.escalation_request_deadline = None
        dispute.updated_at = self.ctx.now()
        del self.ctx.store.arbitration_decisions[dispute.id]
        dispute.timeline.append(TimelineEvent("ESCALATED", "Escalada ao segundo nível", dispute.updated_at))
        self.orders.add_event(order, "DISPUTE_ESCALATED", "Escalado para o segundo nível de atendimento")
        return dispute
