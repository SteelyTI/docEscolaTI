"""Garantia, devolução, disputa, laudo e arbitragem gravados no schema `escrow` do banco.

Mesma interface de `dispute_store.MemoryCases`. O dinheiro só se move pelas funções
`private.*` (ADR-09): `register_arbitration_approval` (que chama `estornar_escrow` e
`release_escrow` e faz a reversão do nível 2), sempre na transação que também grava o
resto. As moedas e o cashback, que essas funções não tocam, são acertados aqui.

Não há tabela de devolução nem coluna para os dados extras do app: a devolução é uma
disputa `DEVOLUCAO`; o protocolo vem do id (`Dispute.number`); o motivo, o tipo, a solução
desejada e o pedido de técnico ficam em `dispute_events` com código `META_*`; os ids de
evidência (opacos) ficam em `evidence_paths`; relato, série, vídeo e fotos viram linhas de
`technical_reports`. O vendedor "respondeu" quando tem laudo dele na disputa.
"""

import json
import logging
import re
import uuid
from contextlib import asynccontextmanager
from datetime import datetime, timedelta

import asyncpg

from app.core.errors import ProblemError
from app.domain.models import (
    ArbitrationDecision,
    ArbitrationDecisionType,
    ArbitrationOutcome,
    Dispute,
    DisputeReason,
    DisputeStatus,
    TechnicalReport,
    TimelineEvent,
)
from app.services import wallet_postgres as wallet
from app.services.base import Context, not_found
from app.services.content_moderation import ensure_clean
from app.services.notifications import NotificationService

logger = logging.getLogger("steely.disputes")

_OPEN = ("ABERTA", "EM_MEDIACAO", "EM_ANALISE_TECNICA", "AGUARDANDO_DUPLA_APROVACAO")
_RESOLVED = (DisputeStatus.RESOLVIDA_COMPRADOR, DisputeStatus.RESOLVIDA_VENDEDOR)
_META = {
    "META_RETURN_REASON": "return_reason",
    "META_CLAIM_TYPE": "claim_type",
    "META_DESIRED_SOLUTION": "desired_solution",
    "META_TECHNICIAN": "request_technician",
}

_DISPUTES = """
SELECT d.id, d.order_id, d.opened_by, d.respondent_id, d.reason, d.evidence_paths,
       d.status::text AS status, d.resolution_notes, d.resolved_at, d.created_at, d.updated_at,
       d.dispute_type::text AS dispute_type, d.response_deadline, d.escalation_level,
       d.escalation_request_deadline, o.buyer_id, o.seller_id,
       (SELECT min(t.created_at) FROM escrow.technical_reports t
         WHERE t.dispute_id = d.id AND t.submitted_by = d.respondent_id) AS seller_responded_at,
       EXISTS (SELECT 1 FROM escrow.arbitration_decisions a
                WHERE a.dispute_id = d.id AND a.escalation_level = d.escalation_level
                  AND a.decision_type = 'REVELIA' AND a.finalized) AS revelia
  FROM escrow.disputes d
  JOIN escrow.orders o ON o.id = d.order_id
"""

_REPORT_COLUMNS = (
    "id, dispute_id, submitted_by, relato, video_path, serial_number_informed,"
    " serial_number_matches, photo_paths, created_at"
)

_DB_ERROR = re.compile(r"^(\d{3}) ([A-Z_]+)(?::\s*(.*))?$", re.DOTALL)


def _seq(moment: datetime) -> int:
    return int(moment.timestamp() * 1_000_000)


def _uuid(value: str, code: str = "NOT_FOUND", what: str = "Disputa") -> uuid.UUID:
    try:
        return uuid.UUID(value)
    except (ValueError, AttributeError, TypeError):
        if code == "NOT_FOUND":
            raise not_found(what) from None
        raise ProblemError(404, code, f"{what} não encontrado(a).") from None


def _db_problem(exc: asyncpg.RaiseError) -> ProblemError:
    """As funções do banco levantam `'<status> CODIGO: texto'`."""
    match = _DB_ERROR.match(exc.message or "")
    if match is None:
        return ProblemError(500, "INTERNAL_ERROR", "Falha ao gravar a decisão.")
    status, code, detail = match.groups()
    return ProblemError(int(status), code, detail or code)


def _report(row: asyncpg.Record) -> TechnicalReport:
    return TechnicalReport(
        id=str(row["id"]), seq=_seq(row["created_at"]), dispute_id=str(row["dispute_id"]),
        submitted_by=str(row["submitted_by"]), relato=row["relato"],
        video_url=row["video_path"] or "",
        serial_number_informed=row["serial_number_informed"] or "",
        serial_number_matches=row["serial_number_matches"],
        photo_urls=tuple(row["photo_paths"] or ()), created_at=row["created_at"],
    )


def _decision(row: asyncpg.Record) -> ArbitrationDecision:
    rubric = row["rubric_criteria"]
    return ArbitrationDecision(
        id=str(row["id"]), dispute_id=str(row["dispute_id"]), order_id=str(row["order_id"]),
        decision_type=ArbitrationDecisionType(row["decision_type"]),
        outcome=ArbitrationOutcome(row["outcome"]), amount_cents=row["amount_cents"],
        reason=row["reason"],
        rubric_criteria=json.loads(rubric) if isinstance(rubric, str) else dict(rubric or {}),
        requires_dual_approval=bool(row["requires_dual_approval"]),
        moderator_1_id=str(row["moderator_1_id"]) if row["moderator_1_id"] else None,
        decided_at=row["decided_at"], escalation_level=row["escalation_level"],
        moderator_2_id=str(row["moderator_2_id"]) if row["moderator_2_id"] else None,
        finalized=row["finalized"], finalized_at=row["finalized_at"],
    )


class PostgresCases:
    def __init__(
        self, pool: asyncpg.Pool, ctx: Context, notifications: NotificationService
    ) -> None:
        self.pool = pool
        self.ctx = ctx
        self.notifications = notifications

    @asynccontextmanager
    async def _transaction(self):
        async with self.pool.acquire() as conn, conn.transaction():
            yield conn

    # ---------- leitura ----------

    async def _hydrate(self, conn, rows: list[asyncpg.Record]) -> list[Dispute]:
        ids = [r["id"] for r in rows]
        events: dict[uuid.UUID, list[asyncpg.Record]] = {}
        for e in await conn.fetch(
            "SELECT dispute_id, code, label, created_at FROM escrow.dispute_events"
            " WHERE dispute_id = ANY($1::uuid[]) ORDER BY created_at, id",
            ids,
        ):
            events.setdefault(e["dispute_id"], []).append(e)
        days = self.ctx.settings.dispute_response_days
        disputes = []
        for r in rows:
            extras: dict = {}
            timeline = []
            for e in events.get(r["id"], []):
                if e["code"] in _META:
                    extras[_META[e["code"]]] = (
                        e["label"] == "true" if e["code"] == "META_TECHNICIAN" else e["label"]
                    )
                else:
                    timeline.append(TimelineEvent(e["code"], e["label"], e["created_at"]))
            disputes.append(Dispute(
                id=str(r["id"]), seq=_seq(r["created_at"]), order_id=str(r["order_id"]),
                buyer_id=str(r["buyer_id"]), seller_id=str(r["seller_id"]),
                opened_by=str(r["opened_by"]), reason=DisputeReason(r["dispute_type"]),
                description=r["reason"], created_at=r["created_at"],
                response_deadline=r["response_deadline"] or r["created_at"] + timedelta(days=days),
                status=DisputeStatus(r["status"]), escalation_level=r["escalation_level"],
                updated_at=r["updated_at"], resolution_notes=r["resolution_notes"],
                resolved_at=r["resolved_at"],
                escalation_request_deadline=r["escalation_request_deadline"],
                seller_responded_at=r["seller_responded_at"], timeline=timeline,
                evidence_ids=tuple(r["evidence_paths"] or ()), revelia=r["revelia"], **extras,
            ))
        return disputes

    async def _load(self, conn, dispute_id: uuid.UUID, *, lock: bool = False) -> Dispute | None:
        if lock:  # trava só a disputa; as demais tabelas são lidas sem trava
            await conn.execute("SELECT 1 FROM escrow.disputes WHERE id = $1 FOR UPDATE", dispute_id)
        rows = await conn.fetch(f"{_DISPUTES} WHERE d.id = $1", dispute_id)
        return (await self._hydrate(conn, rows))[0] if rows else None

    async def _visible(
        self, conn, user_id: str, dispute_id: str, *,
        reason: DisputeReason | None = None, code: str = "NOT_FOUND", lock: bool = False,
    ) -> Dispute:
        dispute = await self._load(conn, _uuid(dispute_id, code), lock=lock)
        if (
            dispute is None or user_id not in (dispute.buyer_id, dispute.seller_id)
            or (reason is not None and dispute.reason is not reason)
        ):
            if code == "NOT_FOUND":
                raise not_found("Disputa")
            raise ProblemError(404, code, "Registro não encontrado.")
        return dispute

    async def get(self, user_id: str, dispute_id: str) -> Dispute:
        async with self.pool.acquire() as conn:
            return await self._visible(conn, user_id, dispute_id)

    async def get_as(self, user_id: str, dispute_id: str, reason: DisputeReason) -> Dispute:
        code = "RETURN_NOT_FOUND" if reason is DisputeReason.DEVOLUCAO else "DISPUTE_NOT_FOUND"
        async with self.pool.acquire() as conn:
            return await self._visible(conn, user_id, dispute_id, reason=reason, code=code)

    async def list_for(
        self, user_id: str, status: DisputeStatus | None, *,
        reason: DisputeReason | None = None, order_id: str | None = None,
    ) -> list[Dispute]:
        try:
            user = uuid.UUID(user_id)
            order = uuid.UUID(order_id) if order_id else None
        except ValueError:
            return []
        async with self.pool.acquire() as conn:
            rows = await conn.fetch(
                f"{_DISPUTES} WHERE (o.buyer_id = $1 OR o.seller_id = $1)"
                " AND ($2::text IS NULL OR d.status::text = $2)"
                " AND ($3::text IS NULL OR d.dispute_type::text = $3)"
                " AND ($4::uuid IS NULL OR d.order_id = $4) ORDER BY d.created_at DESC",
                user, status.value if status else None, reason.value if reason else None, order,
            )
            return await self._hydrate(conn, rows)

    async def fila_arbitragem(self) -> list[Dispute]:
        async with self.pool.acquire() as conn:
            rows = await conn.fetch(
                f"{_DISPUTES} WHERE d.status::text = ANY($1::text[]) ORDER BY d.created_at",
                list(_OPEN),
            )
            return await self._hydrate(conn, rows)

    async def laudos(self, user_id: str, dispute_id: str) -> list[TechnicalReport]:
        async with self.pool.acquire() as conn:
            dispute = await self._visible(conn, user_id, dispute_id)
            rows = await conn.fetch(
                f"SELECT {_REPORT_COLUMNS} FROM escrow.technical_reports"
                " WHERE dispute_id = $1 ORDER BY created_at, id",
                uuid.UUID(dispute.id),
            )
            return [_report(r) for r in rows]

    async def decisao(self, dispute_id: str) -> ArbitrationDecision | None:
        try:
            key = uuid.UUID(dispute_id)
        except ValueError:
            return None
        row = await self.pool.fetchrow(
            "SELECT * FROM escrow.arbitration_decisions WHERE dispute_id = $1"
            " ORDER BY escalation_level DESC LIMIT 1",
            key,
        )
        return _decision(row) if row else None

    # ---------- abertura ----------

    @staticmethod
    async def _event(conn, dispute_id: uuid.UUID, code: str, label: str) -> None:
        await conn.execute(
            "INSERT INTO escrow.dispute_events (dispute_id, code, label, created_at)"
            " VALUES ($1, $2, $3, clock_timestamp())",
            dispute_id, code, label,
        )

    @staticmethod
    async def _order_event(conn, order_id: uuid.UUID, code: str, label: str) -> None:
        await conn.execute(
            "INSERT INTO escrow.order_events (order_id, code, label, created_at)"
            " VALUES ($1, $2, $3, clock_timestamp())",
            order_id, code, label,
        )

    async def _open(
        self, buyer_id: str, order_id: str, reason: DisputeReason, description: str, *,
        contract: bool, field: str, extras: dict, serial: str | None = None,
    ) -> Dispute:
        async with self._transaction() as conn:
            order = await conn.fetchrow(
                "SELECT o.id, o.buyer_id, o.seller_id, o.status::text AS status, o.delivered_at,"
                "       o.order_number, e.id AS escrow_id, e.status::text AS escrow_status,"
                "       f.serial_number"
                "  FROM escrow.orders o JOIN escrow.escrow_accounts e ON e.order_id = o.id"
                "  JOIN public.offers f ON f.id = o.offer_id"
                " WHERE o.id = $1 FOR UPDATE OF o",
                _uuid(order_id, what="Pedido"),
            )
            buyer = _uuid(buyer_id, what="Pedido")
            if order is None or buyer not in (order["buyer_id"], order["seller_id"]):
                raise not_found("Pedido")
            if order["buyer_id"] != buyer:
                raise ProblemError(
                    403, "FORBIDDEN", "Só o comprador pode abrir garantia ou disputa."
                )
            if order["delivered_at"] is None:
                if contract:
                    raise ProblemError(
                        422, "ORDER_NOT_DELIVERED",
                        "A garantia só começa depois da entrega confirmada.",
                    )
                raise ProblemError(
                    409, "CONFLICT", "A garantia só começa a contar depois da entrega confirmada."
                )
            open_types = [
                r["dispute_type"] for r in await conn.fetch(
                    "SELECT dispute_type::text FROM escrow.disputes"
                    " WHERE order_id = $1 AND status::text = ANY($2::text[])",
                    order["id"], list(_OPEN),
                )
            ]
            if open_types:
                if "RECLAMACAO" in open_types or not contract:
                    raise ProblemError(
                        409, "DISPUTE_ALREADY_OPEN", "Já existe uma disputa em aberto."
                    )
                if reason is DisputeReason.DEVOLUCAO:
                    raise ProblemError(
                        409, "RETURN_ALREADY_OPEN", "Já existe uma devolução em aberto."
                    )
                raise ProblemError(
                    409, "RETURN_PENDING",
                    "A devolução em aberto precisa ser decidida antes da disputa.",
                )
            settings = self.ctx.settings
            now = self.ctx.now()
            if now > order["delivered_at"] + timedelta(days=settings.custody_days):
                raise ProblemError(
                    422, "WARRANTY_EXPIRED" if contract else "DISPUTE_WINDOW_EXPIRED",
                    f"A garantia de {settings.custody_days} dias já terminou.",
                )
            if order["status"] != "IN_CUSTODY" or order["escrow_status"] != "RETIDO":
                raise ProblemError(
                    409, "CONFLICT",
                    "A garantia só pode ser pedida enquanto o valor está em custódia.",
                )
            ensure_clean(description, field, buyer_id)

            dispute_id = await conn.fetchval(
                "INSERT INTO escrow.disputes (order_id, escrow_account_id, opened_by,"
                " respondent_id, reason, evidence_paths, dispute_type, response_deadline)"
                " VALUES ($1, $2, $3, $4, $5, $6::text[], $7::text::escrow.dispute_type, $8)"
                " RETURNING id",
                order["id"], order["escrow_id"], buyer, order["seller_id"], description,
                list(extras.get("evidence_ids", ())), reason.value,
                now + timedelta(days=settings.dispute_response_days),
            )
            label = (
                "Garantia solicitada" if reason is DisputeReason.DEVOLUCAO else "Reclamação aberta"
            )
            await self._event(conn, dispute_id, "OPENED", label)
            for key, code in (
                ("return_reason", "META_RETURN_REASON"), ("claim_type", "META_CLAIM_TYPE"),
                ("desired_solution", "META_DESIRED_SOLUTION"),
            ):
                if extras.get(key):
                    await self._event(conn, dispute_id, code, extras[key])
            if extras.get("request_technician"):
                await self._event(conn, dispute_id, "META_TECHNICIAN", "true")
            if serial is not None:
                await self._insert_report(
                    conn, dispute_id, buyer, order["serial_number"],
                    relato=description, serial=serial,
                )
            await self._order_event(conn, order["id"], "DISPUTE_OPENED", label)
            for user in (str(order["buyer_id"]), str(order["seller_id"])):
                self.notifications.notify(
                    user, "DISPUTE_OPENED", "Disputa aberta",
                    f"Pedido {order['order_number']}: a liberação do valor está pausada"
                    " até a decisão.",
                    reference=("ORDER", str(order["id"])),
                )
            dispute = await self._load(conn, dispute_id)
        await self.notifications.flush()
        return dispute

    async def abrir(self, buyer_id, order_id, reason, description):
        return await self._open(
            buyer_id, order_id, reason, description, contract=False, field="body.descricao",
            extras={},
        )

    async def abrir_devolucao(
        self, buyer_id, order_id, *, reason, description, serial_number, evidence_ids
    ):
        errors = []
        if len(description.strip()) < 10:
            errors.append(
                {"field": "description", "message": "Descreva o problema (mín. 10 letras)."}
            )
        if not serial_number.strip():
            errors.append({"field": "serialNumber", "message": "Informe o número de série."})
        if not evidence_ids:
            errors.append({"field": "evidenceIds", "message": "Envie o vídeo da evidência."})
        if errors:
            raise ProblemError(
                422, "EVIDENCE_REQUIRED",
                "Relato, número de série e vídeo são obrigatórios (STY031-RN03).", errors=errors,
            )
        return await self._open(
            buyer_id, order_id, DisputeReason.DEVOLUCAO, description, contract=True,
            field="body.description",
            extras={"return_reason": reason, "evidence_ids": evidence_ids},
            serial=serial_number.strip(),
        )

    async def abrir_reclamacao(
        self, buyer_id, order_id, *, claim_type, desired_solution, description,
        evidence_ids, request_technician,
    ):
        return await self._open(
            buyer_id, order_id, DisputeReason.RECLAMACAO, description, contract=True,
            field="body.description",
            extras={
                "claim_type": claim_type, "desired_solution": desired_solution,
                "evidence_ids": evidence_ids, "request_technician": request_technician,
            },
        )

    # ---------- laudos e evidências ----------

    @staticmethod
    async def _insert_report(
        conn, dispute_id: uuid.UUID, user: uuid.UUID, declared_serial: str | None, *,
        relato: str = "", video: str = "", serial: str = "", photos: tuple[str, ...] = (),
    ) -> asyncpg.Record:
        matches = (
            None if not (serial and declared_serial)
            else serial.strip() == declared_serial.strip()
        )
        return await conn.fetchrow(
            "INSERT INTO escrow.technical_reports (dispute_id, submitted_by, relato, video_path,"
            " serial_number_informed, serial_number_matches, photo_paths)"
            f" VALUES ($1, $2, $3, $4, $5, $6, $7::text[]) RETURNING {_REPORT_COLUMNS}",
            dispute_id, user, relato, video or None, serial or None, matches, list(photos),
        )

    async def _attach(
        self, conn, dispute: Dispute, user_id: str, *, code: str, label: str, **fields
    ) -> TechnicalReport:
        key = uuid.UUID(dispute.id)
        declared = await conn.fetchval(
            "SELECT f.serial_number FROM escrow.orders o JOIN public.offers f ON f.id = o.offer_id"
            " WHERE o.id = $1",
            uuid.UUID(dispute.order_id),
        )
        row = await self._insert_report(conn, key, uuid.UUID(user_id), declared, **fields)
        await conn.execute(
            "UPDATE escrow.disputes SET status = 'EM_ANALISE_TECNICA', updated_at = now()"
            " WHERE id = $1",
            key,
        )
        await self._event(conn, key, code, label)
        if code == "REPORT_SUBMITTED":
            await self._order_event(
                conn, uuid.UUID(dispute.order_id), "TECHNICAL_REPORT_SUBMITTED",
                "Laudo técnico enviado",
            )
        return _report(row)

    async def submeter_laudo(
        self, user_id, dispute_id, *, relato, video_url, serial_number_informed, photo_urls=()
    ):
        async with self._transaction() as conn:
            dispute = await self._visible(conn, user_id, dispute_id, lock=True)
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
            return await self._attach(
                conn, dispute, user_id, code="REPORT_SUBMITTED", label="Laudo técnico enviado",
                relato=relato, video=video_url, serial=serial_number_informed,
                photos=tuple(photo_urls),
            )

    async def responder_devolucao(self, user_id, return_id, *, message):
        async with self._transaction() as conn:
            dispute = await self._visible(
                conn, user_id, return_id, reason=DisputeReason.DEVOLUCAO,
                code="RETURN_NOT_FOUND", lock=True,
            )
            if user_id != dispute.seller_id:
                raise ProblemError(403, "NOT_ORDER_SELLER", "Só o vendedor responde à devolução.")
            if dispute.status in (*_RESOLVED, DisputeStatus.ENCERRADA):
                raise ProblemError(409, "RETURN_CLOSED", "Esta devolução já foi decidida.")
            if dispute.seller_responded_at is not None:
                raise ProblemError(
                    409, "RETURN_ALREADY_ANSWERED", "Você já respondeu a esta devolução."
                )
            ensure_clean(message, "body.message", user_id)
            await self._attach(
                conn, dispute, user_id, code="SELLER_RESPONDED",
                label="Vendedor respondeu à devolução", relato=message,
            )
            await self._order_event(
                conn, uuid.UUID(dispute.order_id), "RETURN_REFUSED", "Vendedor recusou a devolução"
            )
            return await self._load(conn, uuid.UUID(dispute.id))

    async def add_evidence(self, user_id, dispute_id, *, kind, tag, text, url):
        async with self._transaction() as conn:
            dispute = await self._visible(
                conn, user_id, dispute_id, reason=DisputeReason.RECLAMACAO,
                code="DISPUTE_NOT_FOUND", lock=True,
            )
            if dispute.status in (*_RESOLVED, DisputeStatus.ENCERRADA):
                raise ProblemError(409, "DISPUTE_CLOSED", "Esta disputa já foi decidida.")
            if kind == "TEXT" and tag != "SERIAL":
                ensure_clean(text, "body.text", user_id)
            fields: dict = (
                {"video": url or ""} if kind == "VIDEO"
                else {"photos": (url or "",)} if kind == "PHOTO"
                else {"serial": text or ""} if tag == "SERIAL"
                else {"relato": text or ""}
            )
            return await self._attach(
                conn, dispute, user_id, code="EVIDENCE_ADDED", label="Evidência enviada", **fields
            )

    # ---------- decisão ----------

    async def decidir(self, moderator_id, dispute_id, outcome, reason, rubric=None):
        return await self._decide(moderator_id, dispute_id, outcome, reason, rubric)

    async def _decide(
        self, moderator_id: str | None, dispute_id: str, outcome: ArbitrationOutcome,
        reason: str, rubric: dict | None, *, revelia: bool = False,
    ) -> ArbitrationDecision:
        key = _uuid(dispute_id)
        finalized = False
        async with self._transaction() as conn:
            dispute = await self._load(conn, key, lock=True)
            if dispute is None:
                raise not_found("Disputa")
            if dispute.status in _RESOLVED:
                raise ProblemError(
                    409, "DECISION_ALREADY_FINALIZED", "Esta disputa já foi decidida."
                )
            if not revelia and moderator_id is None:
                raise ProblemError(422, "MODERATOR_ID_REQUIRED", "Informe o moderador responsável.")
            order = await conn.fetchrow(
                "SELECT o.id, o.buyer_id, o.seller_id, o.order_number, o.offer_id,"
                "       o.coins_discount_used, o.cashback_coins, e.status::text AS escrow_status"
                "  FROM escrow.orders o JOIN escrow.escrow_accounts e ON e.order_id = o.id"
                " WHERE o.id = $1",
                uuid.UUID(dispute.order_id),
            )
            try:
                result = json.loads(await conn.fetchval(
                    "SELECT private.register_arbitration_approval($1, $2, $3, $4, $5::jsonb, $6,"
                    " $7::smallint)::text",
                    key, uuid.UUID(moderator_id) if moderator_id else None, outcome.value,
                    reason, json.dumps(rubric or {}), revelia, dispute.escalation_level,
                ))
            except asyncpg.RaiseError as exc:
                raise _db_problem(exc) from exc
            except asyncpg.ForeignKeyViolationError as exc:
                raise ProblemError(422, "MODERATOR_ID_REQUIRED", "Moderador desconhecido.") from exc
            if result.get("status") == "ALREADY_FINALIZED":
                raise ProblemError(409, "DECISION_ALREADY_FINALIZED", "Decisão já finalizada.")
            row = await conn.fetchrow(
                "SELECT * FROM escrow.arbitration_decisions WHERE id = $1",
                uuid.UUID(result["decision_id"]),
            )
            decision = _decision(row)
            finalized = decision.finalized
            if finalized:
                await self._after_decision(conn, dispute, order, decision)
            else:
                await self._event(
                    conn, key, "DECISION_PENDING", "Aguardando a segunda aprovação da mesa"
                )
        if finalized:
            await self.notifications.flush()
        return decision

    async def _after_decision(
        self, conn, dispute: Dispute, order: asyncpg.Record, decision: ArbitrationDecision
    ) -> None:
        """O que as funções do banco não fazem: moedas, cashback, anúncio e avisos."""
        key = uuid.UUID(dispute.id)
        refund = decision.outcome is ArbitrationOutcome.REFUND_BUYER
        await conn.execute(
            "UPDATE escrow.disputes SET escalation_request_deadline = $2 WHERE id = $1",
            key,
            self.ctx.now() + timedelta(days=self.ctx.settings.dispute_escalation_request_days),
        )
        by_revelia = decision.decision_type is ArbitrationDecisionType.REVELIA
        await self._event(
            conn, key, "DECIDED",
            "Decidida por revelia do vendedor" if by_revelia else "Decisão da mesa de arbitragem",
        )
        order_id = order["id"]
        if order["escrow_status"] == "RETIDO":
            if refund:
                await wallet.return_discount_coins(
                    conn, self.ctx, order["buyer_id"], order_id, order["coins_discount_used"] or 0
                )
                await wallet.cancel_cashback(
                    conn, order["buyer_id"], order_id, order["cashback_coins"] or 0
                )
                await conn.execute(
                    "UPDATE public.offers SET status = 'FINALIZADA', updated_at = now()"
                    " WHERE id = $1 AND status = 'VENDIDA'",
                    order["offer_id"],
                )
                await self._order_event(
                    conn, order_id, "ESCROW_REFUNDED",
                    "Valor estornado ao comprador por decisão de disputa",
                )
            else:
                await self._order_event(
                    conn, order_id, "ESCROW_RELEASED_EARLY",
                    "Valor liberado por decisão da mesa de arbitragem",
                )
        number = order["order_number"]
        user, body = (
            (order["buyer_id"], f"O valor do pedido {number} foi estornado para o seu saldo.")
            if refund
            else (order["seller_id"], f"O valor do pedido {number} já está no seu saldo.")
        )
        self.notifications.notify(
            str(user), "DISPUTE_RESOLVED", "Disputa decidida a seu favor", body,
            reference=("ORDER", str(order_id)),
        )

    async def escalonar(self, user_id: str, dispute_id: str) -> Dispute:
        async with self._transaction() as conn:
            dispute = await self._visible(conn, user_id, dispute_id, lock=True)
            if dispute.status not in _RESOLVED:
                raise ProblemError(
                    409, "ESCALATION_NOT_ALLOWED", "Só dá para escalar após uma decisão."
                )
            if dispute.escalation_level >= 2:
                raise ProblemError(
                    409, "ESCALATION_NOT_ALLOWED", "Já está no segundo nível de atendimento."
                )
            deadline = dispute.escalation_request_deadline
            if deadline is None or self.ctx.now() > deadline:
                raise ProblemError(
                    409, "ESCALATION_WINDOW_CLOSED", "O prazo para pedir escalamento acabou."
                )
            key = uuid.UUID(dispute.id)
            await conn.execute(
                "UPDATE escrow.disputes SET escalation_level = 2, status = 'EM_ANALISE_TECNICA',"
                " resolved_at = NULL, escalation_request_deadline = NULL, updated_at = now()"
                " WHERE id = $1",
                key,
            )
            await self._event(conn, key, "ESCALATED", "Escalada ao segundo nível")
            await self._order_event(
                conn, uuid.UUID(dispute.order_id), "DISPUTE_ESCALATED",
                "Escalado para o segundo nível de atendimento",
            )
            return await self._load(conn, key)

    async def sweep_revelia(self) -> None:
        """Vendedor sem resposta no prazo (PRM-30): defere ao comprador, sem moderador."""
        due = await self.pool.fetch(
            "SELECT d.id FROM escrow.disputes d"
            " WHERE d.status IN ('ABERTA', 'EM_MEDIACAO', 'EM_ANALISE_TECNICA')"
            "   AND d.escalation_level = 1 AND d.response_deadline <= $1"
            "   AND NOT EXISTS (SELECT 1 FROM escrow.technical_reports t"
            "                    WHERE t.dispute_id = d.id AND t.submitted_by = d.respondent_id)"
            "   AND NOT EXISTS (SELECT 1 FROM escrow.arbitration_decisions a"
            "                    WHERE a.dispute_id = d.id)",
            self.ctx.now(),
        )
        for row in due:
            try:
                await self._decide(
                    None, str(row["id"]), ArbitrationOutcome.REFUND_BUYER,
                    "Revelia: o vendedor não respondeu no prazo (PRM-30).", None, revelia=True,
                )
            except (ProblemError, asyncpg.PostgresError):
                logger.exception("Falha ao decidir a revelia de uma disputa.")
