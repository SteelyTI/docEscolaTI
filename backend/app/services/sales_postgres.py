"""Pedidos, custódia, encontro e QR Code no banco (schema `escrow`).

Cada ação roda numa transação que trava primeiro o pedido (ou o anúncio, no checkout). O
dinheiro anda pelas funções `private` das migrations 0013 a 0018 (ADR-09); a API confere as
regras antes de chamá-las. Pix e cartão são cobrados no gateway sandbox, sem tocar no saldo
da carteira (`reter_escrow` com `GATEWAY`).
"""

import json
import logging
import secrets
import uuid
from contextlib import asynccontextmanager
from datetime import datetime

import asyncpg

from app.core.errors import ProblemError
from app.domain.models import (
    CustodyReleaseStatus,
    Escrow,
    EscrowFinalType,
    EscrowStatus,
    Meetup,
    MeetupStatus,
    Order,
    OrderStatus,
    OrderView,
    Party,
    PaymentMethod,
    QrCode,
    TimelineEvent,
)
from app.domain.safe_points import from_database_id, to_database_id
from app.services import delivery_rules as rules
from app.services import sale_notices as notices
from app.services import wallet_postgres as wallet
from app.services.base import Context, not_found
from app.services.commerce import CheckoutQuote
from app.services.gateway import SandboxGateway
from app.services.meetups import MeetupService
from app.services.notifications import NotificationService
from app.services.orders import (
    coin_discount_limit,
    ensure_payment,
    ensure_within_limit,
    insufficient_coins,
    not_cancellable,
    offer_unavailable,
    own_offer,
)
from app.services.proposals import ProposalService
from app.services.wallet import frozen_wallet

logger = logging.getLogger("steely.sales")

_PAYMENT_TO_DB = {PaymentMethod.PIX_SANDBOX: "PIX", PaymentMethod.CARTAO_SANDBOX: "CARTAO"}
_PAYMENT_FROM_DB = {value: key for key, value in _PAYMENT_TO_DB.items()}

# Situações antigas do enum do banco, anteriores à migration 0013.
_MEETUP_FROM_DB = {"AGENDADO": "PENDENTE", "NAO_COMPARECEU": "CANCELADO"}

# Eventos gravados pelas funções do banco, com o código e o texto que a API já usava.
_EVENTS = {
    "PAYMENT_HELD": ("PAYMENT_HELD", "Pagamento confirmado e retido em custódia"),
    "DELIVERED_QR": ("DELIVERED", "Entrega confirmada por QR Code"),
    "ESCROW_RELEASED": ("ESCROW_RELEASED", "Valor liberado ao vendedor"),
}

_OPEN_DISPUTES = (
    "('ABERTA', 'EM_MEDIACAO', 'EM_ANALISE_TECNICA', 'AGUARDANDO_DUPLA_APROVACAO')"
)

# Todo pedido pago tem conta de custódia; um pedido sem ela não aparece.
_ORDERS = f"""
SELECT o.id, o.order_number, o.offer_id, f.title AS offer_title, o.buyer_id, o.seller_id,
       o.amount_cents, o.coins_discount_used, o.payment_method::text AS payment_method,
       o.status::text AS status, o.proposal_id, o.delivered_at, o.created_at, o.completed_at,
       o.cashback_coins, e.id AS escrow_id, e.amount_cents AS escrow_amount, e.held_at,
       e.gateway_provider, e.gateway_transaction_id,
       e.custody_release_status::text AS release_status, e.status::text AS escrow_status,
       e.custody_releases_at, e.finalized_at, e.final_type::text AS final_type,
       EXISTS (SELECT 1 FROM escrow.disputes d WHERE d.order_id = o.id
                AND d.status IN {_OPEN_DISPUTES}) AS has_open_dispute
  FROM escrow.orders o
  JOIN public.offers f ON f.id = o.offer_id
  JOIN escrow.escrow_accounts e ON e.order_id = o.id
"""

_MEETUP_COLUMNS = (
    "id, order_id, safe_point_id, safe_point_name, safe_point_address, scheduled_at,"
    " status::text AS status, confirm_by, notes, created_at,"
    " buyer_checked_in_at, seller_checked_in_at"
)

_CODE_COLUMNS = (
    "jti, order_id, meetup_id, manual_code, signature, valid_from, valid_until, revoked_at,"
    " used_at, device_scanned_at, failed_attempts"
)


def _seq(moment: datetime) -> int:
    return int(moment.timestamp() * 1_000_000)


def _key(value: str, what: str) -> uuid.UUID:
    try:
        return uuid.UUID(value)
    except ValueError as exc:
        raise not_found(what) from exc


def _text(value: uuid.UUID | None) -> str | None:
    return str(value) if value else None


def _meetup(row: asyncpg.Record) -> Meetup:
    return Meetup(
        id=str(row["id"]), seq=_seq(row["created_at"]), order_id=str(row["order_id"]),
        safe_point_id=from_database_id(row["safe_point_id"]),
        place_name=row["safe_point_name"], place_address=row["safe_point_address"],
        scheduled_at=row["scheduled_at"],
        status=MeetupStatus(_MEETUP_FROM_DB.get(row["status"], row["status"])),
        confirm_by=row["confirm_by"] or row["scheduled_at"], notes=row["notes"],
        created_at=row["created_at"],
        buyer_checked_in_at=row["buyer_checked_in_at"],
        seller_checked_in_at=row["seller_checked_in_at"],
    )


def _code(row: asyncpg.Record) -> QrCode:
    return QrCode(
        jti=str(row["jti"]), order_id=str(row["order_id"]), meetup_id=str(row["meetup_id"]),
        manual_code=row["manual_code"] or "", payload=row["signature"],
        valid_from=row["valid_from"], valid_until=row["valid_until"],
        revoked=row["revoked_at"] is not None, used_at=row["used_at"],
        device_scanned_at=row["device_scanned_at"], failed_attempts=row["failed_attempts"],
    )


def _view(row: asyncpg.Record, events: list[TimelineEvent], meetup: Meetup | None) -> OrderView:
    order_id = str(row["id"])
    order = Order(
        id=order_id, seq=_seq(row["created_at"]), number=row["order_number"],
        offer_id=str(row["offer_id"]), offer_title=row["offer_title"],
        buyer_id=str(row["buyer_id"]), seller_id=str(row["seller_id"]),
        amount_cents=row["amount_cents"],
        paid_cents=max(row["amount_cents"] - row["coins_discount_used"], 0),
        payment_method=_PAYMENT_FROM_DB[row["payment_method"]], created_at=row["created_at"],
        proposal_id=_text(row["proposal_id"]),
        coins_discount_used=row["coins_discount_used"], status=OrderStatus(row["status"]),
        delivered_at=row["delivered_at"], completed_at=row["completed_at"],
        cashback_coins=row["cashback_coins"], has_open_dispute=row["has_open_dispute"],
        timeline=events,
    )
    final_type = row["final_type"]
    escrow = Escrow(
        id=str(row["escrow_id"]), order_id=order_id, amount_cents=row["escrow_amount"],
        held_at=row["held_at"], gateway_provider=row["gateway_provider"],
        gateway_transaction_id=row["gateway_transaction_id"] or "",
        custody_release_status=CustodyReleaseStatus(row["release_status"]),
        status=EscrowStatus(row["escrow_status"]),
        custody_releases_at=row["custody_releases_at"], finalized_at=row["finalized_at"],
        final_type=EscrowFinalType(final_type) if final_type else None,
    )
    return OrderView(order, escrow, meetup)


class PostgresSales:
    def __init__(
        self,
        pool: asyncpg.Pool,
        ctx: Context,
        notifications: NotificationService,
        proposals: ProposalService,
        gateway: SandboxGateway,
        meetups: MeetupService,
    ) -> None:
        self.pool = pool
        self.ctx = ctx
        self.notifications = notifications
        self.proposals = proposals
        self.gateway = gateway
        self._meetups = meetups  # guarda a chave de assinatura do QR

    @asynccontextmanager
    async def _transaction(self):
        async with self.pool.acquire() as conn, conn.transaction():
            yield conn

    # ---------- leitura ----------

    async def _views(self, conn, rows: list[asyncpg.Record]) -> list[OrderView]:
        ids = [r["id"] for r in rows]
        events: dict[uuid.UUID, list[TimelineEvent]] = {}
        for e in await conn.fetch(
            "SELECT order_id, code, label, created_at FROM escrow.order_events"
            " WHERE order_id = ANY($1::uuid[]) ORDER BY created_at, id",
            ids,
        ):
            code, label = _EVENTS.get(e["code"], (e["code"], e["label"]))
            events.setdefault(e["order_id"], []).append(
                TimelineEvent(code, label, e["created_at"])
            )
        meetups = {
            m["order_id"]: _meetup(m)
            for m in await conn.fetch(
                f"SELECT DISTINCT ON (order_id) {_MEETUP_COLUMNS} FROM escrow.meetups"
                " WHERE order_id = ANY($1::uuid[]) ORDER BY order_id, created_at DESC",
                ids,
            )
        }
        return [_view(r, events.get(r["id"], []), meetups.get(r["id"])) for r in rows]

    async def _load(self, conn, order_id: uuid.UUID) -> OrderView:
        rows = await conn.fetch(f"{_ORDERS} WHERE o.id = $1", order_id)
        if not rows:
            raise not_found("Pedido")
        return (await self._views(conn, rows))[0]

    async def _locked(self, conn, user_id: str, order_id: str) -> OrderView:
        """Trava o pedido até o fim da transação; quem não é parte recebe 404."""
        key = _key(order_id, "Pedido")
        await conn.execute("SELECT 1 FROM escrow.orders WHERE id = $1 FOR UPDATE", key)
        view = await self._load(conn, key)
        if user_id not in (view.order.buyer_id, view.order.seller_id):
            raise not_found("Pedido")
        return view

    async def get(self, user_id: str, order_id: str) -> OrderView:
        async with self.pool.acquire() as conn:
            view = await self._load(conn, _key(order_id, "Pedido"))
        if user_id not in (view.order.buyer_id, view.order.seller_id):
            raise not_found("Pedido")
        return view

    async def list_for(
        self, user_id: str, role: Party, status: OrderStatus | None
    ) -> list[OrderView]:
        user = _key(user_id, "Pedido")
        column = "o.seller_id" if role is Party.VENDEDOR else "o.buyer_id"
        async with self.pool.acquire() as conn:
            rows = await conn.fetch(
                f"{_ORDERS} WHERE {column} = $1 AND ($2::text IS NULL OR o.status::text = $2)",
                user,
                status.value if status else None,
            )
            return await self._views(conn, rows)

    async def has_order(self, offer_id: str, buyer_id: str) -> bool:
        return await self.pool.fetchval(
            "SELECT EXISTS (SELECT 1 FROM escrow.orders WHERE offer_id = $1 AND buyer_id = $2"
            "                AND status <> 'CANCELLED')",
            _key(offer_id, "Anúncio"),
            _key(buyer_id, "Pedido"),
        )

    # ---------- checkout ----------

    async def _offer_quote(
        self, conn, buyer_id: str, offer_id: str, *, lock: bool
    ) -> tuple[asyncpg.Record, int, str | None]:
        """Anúncio, valor que este comprador paga agora e a proposta que o define."""
        row = await conn.fetchrow(
            "SELECT id, seller_id, title, price_cents, status::text AS status, reserved_for,"
            "       reserved_amount_cents, reserved_proposal_id, reserved_until"
            "  FROM public.offers WHERE id = $1" + (" FOR UPDATE" if lock else ""),
            _key(offer_id, "Anúncio"),
        )
        if row is None:
            raise not_found("Anúncio")
        if str(row["seller_id"]) == buyer_id:
            raise own_offer()
        taken = await conn.fetchval(
            "SELECT EXISTS (SELECT 1 FROM escrow.orders WHERE offer_id = $1"
            "                AND status NOT IN ('CANCELLED', 'REFUNDED'))",
            row["id"],
        )
        if not taken:
            if row["status"] == "ATIVA":
                return row, row["price_cents"], None
            until = row["reserved_until"]
            if (
                row["status"] == "RESERVADA"
                and str(row["reserved_for"]) == buyer_id
                and (until is None or until > self.ctx.now())
            ):
                return row, row["reserved_amount_cents"], _text(row["reserved_proposal_id"])
        raise offer_unavailable()

    async def quote(self, user_id: str, offer_id: str) -> CheckoutQuote:
        await self.proposals.expire_due()
        async with self.pool.acquire() as conn:
            row, amount, proposal_id = await self._offer_quote(
                conn, user_id, offer_id, lock=False
            )
            available, spendable, frozen = await wallet.coin_state(
                conn, _key(user_id, "Pedido"), self.ctx.now(), lock=False
            )
        limit = 0 if frozen else min(coin_discount_limit(self.ctx.settings, amount), spendable)
        return CheckoutQuote(str(row["id"]), row["title"], proposal_id, amount, available, limit)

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
        await self.proposals.expire_due()
        buyer = _key(user_id, "Pedido")
        async with self._transaction() as conn:
            await wallet.ensure_wallets(conn, buyer, email)
            offer, amount, accepted = await self._offer_quote(
                conn, user_id, offer_id, lock=True
            )
            if coins_discount:
                ensure_within_limit(self.ctx.settings, amount, coins_discount)
                _, spendable, frozen = await wallet.coin_state(
                    conn, buyer, self.ctx.now(), lock=True
                )
                if frozen:
                    raise frozen_wallet()
                if coins_discount > spendable:
                    raise insufficient_coins()
            payable = ensure_payment(
                amount, accepted, proposal_id, coins_discount, expected_amount_cents
            )
            created = await conn.fetchrow(
                "INSERT INTO escrow.orders (offer_id, buyer_id, seller_id, amount_cents,"
                " coins_discount_used, payment_method, gateway_provider, proposal_id)"
                " VALUES ($1, $2, $3, $4, $5, $6::text::escrow.payment_method_type, $7, $8)"
                " RETURNING id, order_number",
                offer["id"],
                buyer,
                offer["seller_id"],
                amount,
                coins_discount,
                _PAYMENT_TO_DB[payment_method],
                self.gateway.provider,
                uuid.UUID(accepted) if accepted else None,
            )
            order_id = created["id"]
            # Cobra antes de gastar moedas: se o gateway falhar, a transação é desfeita.
            transaction_id = self.gateway.charge(
                created["order_number"], payable, payment_method
            )
            if coins_discount:
                await wallet.debit_discount(conn, buyer, coins_discount, order_id)
            await conn.execute(
                "SELECT private.reter_escrow($1, $2, 'GATEWAY')", order_id, f"checkout:{order_id}"
            )
            for table, column in (("orders", "id"), ("escrow_accounts", "order_id")):
                await conn.execute(
                    f"UPDATE escrow.{table} SET gateway_provider = $2,"
                    f" gateway_transaction_id = $3 WHERE {column} = $1",
                    order_id,
                    self.gateway.provider,
                    transaction_id,
                )
            # Pago: a reserva não expira mais.
            await conn.execute(
                "UPDATE public.offers SET status = 'RESERVADA', reserved_for = $2,"
                " reserved_amount_cents = $3, reserved_proposal_id = $4, reserved_until = NULL,"
                " updated_at = now() WHERE id = $1",
                offer["id"],
                buyer,
                amount,
                uuid.UUID(accepted) if accepted else None,
            )
            cancelled = await conn.fetch(
                "UPDATE public.proposals SET status = 'CANCELADA', updated_at = now()"
                " WHERE offer_id = $1 AND status = 'PENDENTE' RETURNING id, buyer_id",
                offer["id"],
            )
            view = await self._load(conn, order_id)
        notices.order_created(self.notifications, view.order)
        for proposal in cancelled:
            self.notifications.notify(
                str(proposal["buyer_id"]), "PROPOSAL_CANCELLED", "Proposta cancelada",
                "O anúncio foi vendido.", reference=("PROPOSAL", str(proposal["id"])),
            )
        await self.notifications.flush()
        return view

    # ---------- cancelamento ----------

    async def cancel(self, user_id: str, order_id: str, reason: str | None) -> OrderView:
        async with self._transaction() as conn:
            view = await self._locked(conn, user_id, order_id)
            order = view.order
            if order.status is OrderStatus.CANCELLED:
                return view
            if (
                order.status not in (OrderStatus.CREATED, OrderStatus.AWAITING_MEETUP)
                or order.delivered_at is not None
            ):
                raise not_cancellable()
            key = uuid.UUID(order.id)
            rules.ensure_buyer_may_cancel(
                self.ctx.settings, await self._active_code(conn, key), user_id,
                order.buyer_id, self.ctx.now(),
            )
            await conn.execute(
                "SELECT private.cancelar_pedido_antes_entrega($1, $2, $3, $4)",
                key,
                uuid.UUID(user_id),
                reason or "Pedido cancelado antes da entrega",
                f"order:{key}",
            )
            if order.proposal_id:
                await conn.execute(
                    "UPDATE public.proposals SET status = 'CANCELADA', updated_at = now()"
                    " WHERE id = $1 AND status = 'ACEITA'",
                    uuid.UUID(order.proposal_id),
                )
            view = await self._load(conn, key)
        notices.order_cancelled(self.notifications, view.order, user_id)
        await self.notifications.flush()
        return view

    # ---------- encontro ----------

    @staticmethod
    async def _event(conn, order_id: uuid.UUID, code: str, label: str) -> None:
        await conn.execute(
            "INSERT INTO escrow.order_events (order_id, code, label, created_at)"
            " VALUES ($1, $2, $3, clock_timestamp())",
            order_id,
            code,
            label,
        )

    @staticmethod
    async def _revoke_codes(conn, order_id: uuid.UUID) -> None:
        await conn.execute(
            "UPDATE escrow.qr_tokens SET revoked_at = clock_timestamp()"
            " WHERE order_id = $1 AND revoked_at IS NULL AND NOT used",
            order_id,
        )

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
        await self.expire_meetups()
        async with self._transaction() as conn:
            view = await self._locked(conn, user_id, order_id)
            order = view.order
            rules.ensure_can_schedule(user_id, order, scheduled_at, self.ctx.now())
            place_name, place_address = rules.resolve_place(
                safe_point_id, place_name, place_address, accept_unsafe_place
            )
            if view.meetup and view.meetup.status in rules.ACTIVE_MEETUP:
                raise rules.meetup_already_active()
            key = uuid.UUID(order.id)
            row = await conn.fetchrow(
                "INSERT INTO escrow.meetups (order_id, buyer_id, seller_id, safe_point_name,"
                " safe_point_address, scheduled_at, tolerance_minutes, status, safe_point_id,"
                " notes, confirm_by, created_at)"
                " VALUES ($1, $2, $3, $4, $5, $6, $7, 'PENDENTE', $8, $9, $10,"
                f"         clock_timestamp()) RETURNING {_MEETUP_COLUMNS}",
                key,
                uuid.UUID(order.buyer_id),
                uuid.UUID(order.seller_id),
                place_name,
                place_address,
                scheduled_at,
                self.ctx.settings.meetup_tolerance_minutes,
                to_database_id(safe_point_id),
                notes,
                rules.confirm_deadline(self.ctx.settings, scheduled_at, self.ctx.now()),
            )
            await self._event(conn, key, "MEETUP_REQUESTED", f"Encontro proposto: {place_name}")
        meetup = _meetup(row)
        notices.meetup_requested(self.notifications, self.ctx.settings, order, meetup)
        await self.notifications.flush()
        return meetup

    async def _meetup_for_update(
        self, conn, user_id: str, meetup_id: str
    ) -> tuple[Meetup, Order]:
        key = _key(meetup_id, "Agendamento")
        order_id = await conn.fetchval(
            "SELECT order_id FROM escrow.meetups WHERE id = $1", key
        )
        if order_id is None:
            raise not_found("Agendamento")
        try:
            view = await self._locked(conn, user_id, str(order_id))
        except ProblemError as exc:
            raise not_found("Agendamento") from exc
        row = await conn.fetchrow(
            f"SELECT {_MEETUP_COLUMNS} FROM escrow.meetups WHERE id = $1 FOR UPDATE", key
        )
        return _meetup(row), view.order

    async def _set_meetup(self, conn, meetup: Meetup, status: MeetupStatus) -> None:
        await conn.execute(
            "UPDATE escrow.meetups SET status = $2::text::escrow.meetup_status,"
            " updated_at = now() WHERE id = $1",
            uuid.UUID(meetup.id),
            status.value,
        )
        meetup.status = status

    async def get_meetup(self, user_id: str, meetup_id: str) -> Meetup:
        key = _key(meetup_id, "Agendamento")
        async with self.pool.acquire() as conn:
            row = await conn.fetchrow(
                f"SELECT {_MEETUP_COLUMNS} FROM escrow.meetups WHERE id = $1", key
            )
            if row is None:
                raise not_found("Agendamento")
            order = await conn.fetchrow(
                "SELECT buyer_id, seller_id FROM escrow.orders WHERE id = $1", row["order_id"]
            )
        if order is None or user_id not in (str(order["buyer_id"]), str(order["seller_id"])):
            raise not_found("Agendamento")
        return _meetup(row)

    async def confirm_meetup(
        self, user_id: str, meetup_id: str, *, accept_unsafe_place: bool
    ) -> Meetup:
        await self.expire_meetups()
        async with self._transaction() as conn:
            meetup, order = await self._meetup_for_update(conn, user_id, meetup_id)
            if user_id != order.seller_id:
                raise rules.forbidden("A confirmação é feita pelo vendedor.")
            rules.ensure_status(meetup, (MeetupStatus.PENDENTE,))
            rules.ensure_unsafe_accepted(meetup.safe_point_id, accept_unsafe_place)
            await self._set_meetup(conn, meetup, MeetupStatus.CONFIRMADO)
            await self._event(
                conn, uuid.UUID(order.id), "MEETUP_CONFIRMED",
                f"Encontro confirmado: {meetup.place_name}",
            )
        notices.meetup_confirmed(self.notifications, order)
        await self.notifications.flush()
        return meetup

    async def cancel_meetup(self, user_id: str, meetup_id: str) -> Meetup:
        await self.expire_meetups()
        async with self._transaction() as conn:
            meetup, order = await self._meetup_for_update(conn, user_id, meetup_id)
            rules.ensure_status(meetup, rules.ACTIVE_MEETUP)
            key = uuid.UUID(order.id)
            rules.ensure_buyer_may_cancel(
                self.ctx.settings, await self._active_code(conn, key), user_id,
                order.buyer_id, self.ctx.now(),
            )
            await self._set_meetup(conn, meetup, MeetupStatus.CANCELADO)
            await self._revoke_codes(conn, key)  # STY027-RN02
            await self._event(conn, key, "MEETUP_CANCELLED", "Encontro cancelado")
        notices.meetup_cancelled(self.notifications, order, user_id)
        await self.notifications.flush()
        return meetup

    async def check_in(
        self, user_id: str, meetup_id: str, *, checked_in_at: datetime | None
    ) -> Meetup:
        await self.expire_meetups()
        async with self._transaction() as conn:
            meetup, order = await self._meetup_for_update(conn, user_id, meetup_id)
            rules.ensure_can_check_in(self.ctx.settings, meetup, self.ctx.now())
            is_buyer = user_id == order.buyer_id
            column = "buyer_checked_in_at" if is_buyer else "seller_checked_in_at"
            if getattr(meetup, column) is None:  # repetir não muda a hora registrada
                now = self.ctx.now()
                await conn.execute(
                    f"UPDATE escrow.meetups SET {column} = $2, updated_at = now() WHERE id = $1",
                    uuid.UUID(meetup.id), now,
                )
                setattr(meetup, column, now)
                await self._event(
                    conn, uuid.UUID(order.id), "MEETUP_CHECKED_IN", "Chegada registrada"
                )
                notices.meetup_checked_in(self.notifications, order, user_id)
        await self.notifications.flush()
        return meetup

    # ---------- QR Code e entrega ----------

    async def _active_code(self, conn, order_id: uuid.UUID) -> QrCode | None:
        row = await conn.fetchrow(
            f"SELECT {_CODE_COLUMNS} FROM escrow.qr_tokens"
            " WHERE order_id = $1 AND revoked_at IS NULL AND NOT used"
            " ORDER BY created_at DESC LIMIT 1",
            order_id,
        )
        return _code(row) if row else None

    async def generate_qr(self, user_id: str, order_id: str) -> QrCode:
        await self.expire_meetups()
        async with self._transaction() as conn:
            view = await self._locked(conn, user_id, order_id)
            order, meetup = view.order, view.meetup
            rules.ensure_can_generate(user_id, order)
            signer = self._meetups.signer
            now = self.ctx.now()
            valid_from, valid_until = rules.qr_window(self.ctx.settings, order, meetup, now)
            key = uuid.UUID(order.id)
            active = await self._active_code(conn, key)
            if active and now >= active.valid_from:
                return active
            await self._revoke_codes(conn, key)
            code, claims = rules.sign_code(
                signer, order, meetup.id, str(uuid.uuid4()), now, valid_from, valid_until
            )
            await conn.execute(
                "INSERT INTO escrow.qr_tokens (jti, meetup_id, order_id, signature,"
                " valid_until, manual_code, payload, valid_from, created_at)"
                " VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, clock_timestamp())",
                uuid.UUID(code.jti),
                uuid.UUID(meetup.id),
                key,
                code.payload,
                valid_until,
                code.manual_code,
                json.dumps(claims),
                valid_from,
            )
        return code

    async def _manual_code(self, conn, order_id: uuid.UUID, manual: str) -> QrCode | None:
        """`None` se o código está errado: a tentativa é contada e precisa ser gravada."""
        row = await conn.fetchrow(
            f"SELECT {_CODE_COLUMNS} FROM escrow.qr_tokens"
            " WHERE order_id = $1 AND revoked_at IS NULL"
            " ORDER BY created_at DESC LIMIT 1 FOR UPDATE",
            order_id,
        )
        if row is None:
            raise rules.no_valid_code()
        code = _code(row)
        if secrets.compare_digest(code.manual_code, manual):
            return code
        await conn.execute(
            "UPDATE escrow.qr_tokens SET failed_attempts = failed_attempts + 1,"
            " revoked_at = CASE WHEN failed_attempts + 1 >= $2 THEN clock_timestamp() END"
            " WHERE jti = $1",
            row["jti"],
            self.ctx.settings.qr_manual_max_attempts,
        )
        return None

    async def confirm_delivery(
        self,
        user_id: str,
        order_id: str,
        *,
        qr_payload: str | None,
        manual_code: str | None,
        scanned_at: datetime | None,
    ) -> OrderView:
        view = None
        async with self._transaction() as conn:
            order = (await self._locked(conn, user_id, order_id)).order
            rules.ensure_can_scan(user_id, order)
            key = uuid.UUID(order.id)
            if qr_payload:
                jti = rules.jti_from_payload(self._meetups.signer, order, qr_payload)
                row = await conn.fetchrow(
                    f"SELECT {_CODE_COLUMNS} FROM escrow.qr_tokens"
                    " WHERE jti = $1 AND order_id = $2 FOR UPDATE",
                    _key(jti, "QR Code"),
                    key,
                )
                if row is None:
                    raise rules.unknown_code()
                code = _code(row)
            else:
                code = await self._manual_code(conn, key, manual_code or "")
            if code is not None:
                view = await self._deliver(conn, order, code, scanned_at)
        if view is None:
            # Fora da transação: a contagem de tentativas já está gravada.
            raise rules.wrong_code()
        notices.delivery_confirmed(self.notifications, self.ctx.settings, view.order)
        await self.notifications.flush()
        return view

    async def _deliver(
        self, conn, order: Order, code: QrCode, scanned_at: datetime | None
    ) -> OrderView:
        meetup = _meetup(
            await conn.fetchrow(
                f"SELECT {_MEETUP_COLUMNS} FROM escrow.meetups WHERE id = $1 FOR UPDATE",
                uuid.UUID(code.meetup_id),
            )
        )
        rules.ensure_not_revoked(code, meetup)
        now = self.ctx.now()
        rules.ensure_scan_time(self.ctx.settings, code, now, scanned_at)
        key, buyer = uuid.UUID(order.id), uuid.UUID(order.buyer_id)
        await conn.execute(
            "UPDATE escrow.qr_tokens SET used = true, used_at = $2, device_scanned_at = $3"
            " WHERE jti = $1",
            uuid.UUID(code.jti),
            now,
            scanned_at,
        )
        await self._set_meetup(conn, meetup, MeetupStatus.CONCLUIDO)
        # A função grava a entrega, o prazo de 7 dias e o evento no pedido.
        await conn.execute("SELECT private.iniciar_custodia_entrega($1, $2)", key, str(key))
        await conn.execute(
            "UPDATE public.offers SET status = 'VENDIDA', updated_at = now() WHERE id = $1",
            uuid.UUID(order.offer_id),
        )
        cashback = await wallet.hold_cashback(conn, self.ctx, buyer, key)
        await conn.execute(
            "UPDATE escrow.orders SET cashback_coins = $2 WHERE id = $1", key, cashback
        )
        return await self._load(conn, key)

    # ---------- varreduras (ADR-16) ----------

    async def expire_meetups(self) -> None:
        """Sem resposta do vendedor no prazo, a solicitação expira (STY025-RN05)."""
        async with self._transaction() as conn:
            expired = await conn.fetch(
                "UPDATE escrow.meetups SET status = 'EXPIRADO', updated_at = now()"
                " WHERE status = 'PENDENTE' AND confirm_by <= $1 RETURNING order_id",
                self.ctx.now(),
            )
            views = []
            for row in expired:
                await self._event(
                    conn, row["order_id"], "MEETUP_EXPIRED", "Solicitação de encontro expirada"
                )
                views.append(await self._load(conn, row["order_id"]))
        for view in views:
            notices.meetup_expired(self.notifications, view.order)
        if views:
            await self.notifications.flush()

    async def release_due(self) -> None:
        """Libera a custódia vencida sem disputa. O `pg_cron` do banco chama a mesma função."""
        due = await self.pool.fetch(
            "SELECT e.order_id FROM escrow.escrow_accounts e"
            " WHERE e.status = 'RETIDO' AND e.custody_releases_at <= $1"
            "   AND NOT EXISTS (SELECT 1 FROM escrow.disputes d WHERE d.escrow_account_id = e.id"
            f"                   AND d.status IN {_OPEN_DISPUTES})",
            self.ctx.now(),
        )
        for row in due:
            try:
                await self.pool.execute("SELECT private.release_escrow($1)", row["order_id"])
            except asyncpg.PostgresError:
                logger.exception("Falha ao liberar a custódia de um pedido.")

    async def close_completed(self) -> None:
        """Completa o que a função do banco não faz depois de liberar a custódia (por esta
        varredura ou pelo `pg_cron`): encerra o anúncio, libera o cashback e avisa as partes."""
        async with self._transaction() as conn:
            closed = await conn.fetch(
                "UPDATE public.offers f SET status = 'FINALIZADA', updated_at = now()"
                "  FROM escrow.orders o WHERE o.offer_id = f.id AND o.status = 'COMPLETED'"
                "   AND f.status = 'VENDIDA' RETURNING o.id, o.buyer_id, o.cashback_coins"
            )
            views = []
            for row in closed:
                await wallet.release_cashback(
                    conn, self.ctx, row["buyer_id"], row["id"], row["cashback_coins"]
                )
                views.extend(
                    await self._views(
                        conn, await conn.fetch(f"{_ORDERS} WHERE o.id = $1", row["id"])
                    )
                )
        for view in views:
            notices.escrow_released(self.notifications, view.order)
        if views:
            await self.notifications.flush()

    async def run_jobs(self) -> None:
        await self.expire_meetups()
        await self.release_due()
        await self.close_completed()
