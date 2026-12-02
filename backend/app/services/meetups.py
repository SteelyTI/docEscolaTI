"""Agendamento do encontro, QR Code assinado e confirmação de entrega (versão em memória).

As regras ficam em `delivery_rules`, compartilhadas com a versão que grava no banco.
"""

import secrets
from datetime import datetime

from app.core.errors import ProblemError
from app.domain.models import (
    Meetup,
    MeetupStatus,
    Order,
    QrCode,
)
from app.security.qr_signature import QrSigner
from app.services import delivery_rules as rules
from app.services import sale_notices as notices
from app.services.base import Context, not_found
from app.services.notifications import NotificationService
from app.services.orders import OrderService


class MeetupService:
    def __init__(
        self,
        ctx: Context,
        orders: OrderService,
        notifications: NotificationService,
        signer: QrSigner | None,
    ) -> None:
        self.ctx = ctx
        self.orders = orders
        self.notifications = notifications
        self._signer = signer

    @property
    def signer(self) -> QrSigner:
        if self._signer is None:
            raise ProblemError(
                503, "QR_SIGNING_UNAVAILABLE", "A assinatura do QR Code não está configurada."
            )
        return self._signer

    def for_order(self, order_id: str) -> Meetup | None:
        found = [m for m in self.ctx.store.meetups.values() if m.order_id == order_id]
        return max(found, key=lambda m: m.seq, default=None)

    def _get(self, user_id: str, meetup_id: str) -> tuple[Meetup, Order]:
        meetup = self.ctx.store.meetups.get(meetup_id)
        order = self.ctx.store.orders.get(meetup.order_id) if meetup else None
        if order is None or user_id not in (order.buyer_id, order.seller_id):
            raise not_found("Agendamento")
        return meetup, order

    def get(self, user_id: str, meetup_id: str) -> Meetup:
        return self._get(user_id, meetup_id)[0]

    def create(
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
        order = self.orders.get(user_id, order_id)
        rules.ensure_can_schedule(user_id, order, scheduled_at, self.ctx.now())
        place_name, place_address = rules.resolve_place(
            safe_point_id, place_name, place_address, accept_unsafe_place
        )
        current = self.for_order(order_id)
        if current and current.status in rules.ACTIVE_MEETUP:
            raise rules.meetup_already_active()
        store = self.ctx.store
        now = self.ctx.now()
        meetup = Meetup(
            id=store.new_id(), seq=store.next_seq(), order_id=order_id,
            safe_point_id=safe_point_id, place_name=place_name, place_address=place_address,
            scheduled_at=scheduled_at, notes=notes, created_at=now,
            confirm_by=rules.confirm_deadline(self.ctx.settings, scheduled_at, now),
        )
        store.meetups[meetup.id] = meetup
        self.orders.add_event(order, "MEETUP_REQUESTED", f"Encontro proposto: {place_name}")
        notices.meetup_requested(self.notifications, self.ctx.settings, order, meetup)
        return meetup

    def confirm(self, user_id: str, meetup_id: str, *, accept_unsafe_place: bool) -> Meetup:
        meetup, order = self._get(user_id, meetup_id)
        if user_id != order.seller_id:
            raise rules.forbidden("A confirmação é feita pelo vendedor.")
        rules.ensure_status(meetup, (MeetupStatus.PENDENTE,))
        rules.ensure_unsafe_accepted(meetup.safe_point_id, accept_unsafe_place)
        meetup.status = MeetupStatus.CONFIRMADO
        self.orders.add_event(order, "MEETUP_CONFIRMED", f"Encontro confirmado: {meetup.place_name}")
        notices.meetup_confirmed(self.notifications, order)
        return meetup

    def cancel(self, user_id: str, meetup_id: str) -> Meetup:
        meetup, order = self._get(user_id, meetup_id)
        rules.ensure_status(meetup, rules.ACTIVE_MEETUP)
        self.ensure_buyer_may_cancel(user_id, order)
        meetup.status = MeetupStatus.CANCELADO
        self._revoke_codes(order.id)  # STY027-RN02
        self.orders.add_event(order, "MEETUP_CANCELLED", "Encontro cancelado")
        notices.meetup_cancelled(self.notifications, order, user_id)
        return meetup

    def check_in(self, user_id: str, meetup_id: str, *, checked_in_at: datetime | None) -> Meetup:
        """Registra a chegada de quem chama. Repetir não muda a hora já registrada."""
        meetup, order = self._get(user_id, meetup_id)
        rules.ensure_can_check_in(self.ctx.settings, meetup, self.ctx.now())
        mine = "buyer_checked_in_at" if user_id == order.buyer_id else "seller_checked_in_at"
        if getattr(meetup, mine) is None:
            setattr(meetup, mine, self.ctx.now())  # hora do servidor; a do aparelho não vale
            self.orders.add_event(order, "MEETUP_CHECKED_IN", "Chegada registrada")
            notices.meetup_checked_in(self.notifications, order, user_id)
        return meetup

    def ensure_buyer_may_cancel(self, user_id: str, order: Order) -> None:
        rules.ensure_buyer_may_cancel(
            self.ctx.settings, self._active_code(order.id), user_id, order.buyer_id,
            self.ctx.now(),
        )

    def release_order(self, order: Order) -> None:
        """Pedido cancelado: encerra o encontro e revoga o QR Code."""
        current = self.for_order(order.id)
        if current and current.status in rules.ACTIVE_MEETUP:
            current.status = MeetupStatus.CANCELADO
        self._revoke_codes(order.id)

    def expire_due(self) -> None:
        """Sem resposta do vendedor no prazo, a solicitação expira (STY025-RN05)."""
        now = self.ctx.now()
        for meetup in self.ctx.store.meetups.values():
            if meetup.status is MeetupStatus.PENDENTE and meetup.confirm_by <= now:
                meetup.status = MeetupStatus.EXPIRADO
                order = self.ctx.store.orders[meetup.order_id]
                self.orders.add_event(order, "MEETUP_EXPIRED", "Solicitação de encontro expirada")
                notices.meetup_expired(self.notifications, order)

    # ---------- QR Code ----------

    def _codes(self, order_id: str) -> list[QrCode]:
        return [c for c in self.ctx.store.qr_codes.values() if c.order_id == order_id]

    def _revoke_codes(self, order_id: str) -> None:
        for code in self._codes(order_id):
            if code.used_at is None:
                code.revoked = True

    def _active_code(self, order_id: str) -> QrCode | None:
        codes = [c for c in self._codes(order_id) if not c.revoked and c.used_at is None]
        return codes[-1] if codes else None

    def generate_qr(self, user_id: str, order_id: str) -> QrCode:
        """Antes da janela, gera um código novo e revoga o anterior (STY027-RN03).

        Com a janela aberta devolve o mesmo código: o vendedor pode já tê-lo lido sem rede,
        e revogá-lo faria a sincronização falhar depois da entrega (ADR-23).
        """
        order = self.orders.get(user_id, order_id)
        rules.ensure_can_generate(user_id, order)
        signer = self.signer
        meetup = self.for_order(order_id)
        now = self.ctx.now()
        valid_from, valid_until = rules.qr_window(self.ctx.settings, order, meetup, now)
        active = self._active_code(order_id)
        if active and now >= active.valid_from:
            return active
        self._revoke_codes(order_id)
        code, _ = rules.sign_code(
            signer, order, meetup.id, self.ctx.store.new_id(), now, valid_from, valid_until
        )
        self.ctx.store.qr_codes[code.jti] = code
        return code

    def _code_from_payload(self, order: Order, payload: str) -> QrCode:
        code = self.ctx.store.qr_codes.get(rules.jti_from_payload(self.signer, order, payload))
        if code is None:
            raise rules.unknown_code()
        return code

    def _code_from_manual(self, order: Order, manual_code: str) -> QrCode:
        """Alternativa quando a câmera falha (STY028): poucas tentativas por código."""
        codes = [c for c in self._codes(order.id) if not c.revoked]
        if not codes:
            raise rules.no_valid_code()
        code = codes[-1]
        if secrets.compare_digest(code.manual_code, manual_code):
            return code
        code.failed_attempts += 1
        if code.failed_attempts >= self.ctx.settings.qr_manual_max_attempts:
            code.revoked = True
        raise rules.wrong_code()

    def confirm_delivery(
        self,
        user_id: str,
        order_id: str,
        *,
        qr_payload: str | None,
        manual_code: str | None,
        scanned_at: datetime | None,
    ) -> Order:
        order = self.orders.get(user_id, order_id)
        rules.ensure_can_scan(user_id, order)
        code = (
            self._code_from_payload(order, qr_payload)
            if qr_payload
            else self._code_from_manual(order, manual_code or "")
        )
        meetup = self.ctx.store.meetups[code.meetup_id]
        rules.ensure_not_revoked(code, meetup)
        now = self.ctx.now()
        rules.ensure_scan_time(self.ctx.settings, code, now, scanned_at)

        code.used_at = now
        code.device_scanned_at = scanned_at
        meetup.status = MeetupStatus.CONCLUIDO
        self.orders.mark_delivered(order)
        return order
