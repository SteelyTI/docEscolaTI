"""Agendamento do encontro, QR Code assinado e confirmação de entrega.

STY025 a STY028, ADR-23 e ADR-24. O **comprador** é o titular do QR Code (STY027-RN03) e o
**vendedor** faz a leitura (ADR-23).
"""

import secrets
from datetime import datetime, timedelta

from app.core.errors import ProblemError
from app.domain.models import (
    Meetup,
    MeetupStatus,
    Order,
    OrderStatus,
    QrCode,
    SafePoint,
)
from app.security.qr_signature import QrSigner
from app.services.base import Context, not_found
from app.services.notifications import NotificationService
from app.services.orders import OrderService

# Pontos exibidos na tela 025. O cadastro definitivo virá com o módulo de mapas (ADR-26).
SAFE_POINTS = (
    SafePoint(
        "catuai-maringa", "Ponto Seguro · Shopping Catuaí Maringá",
        "Piso L2 · Bancada monitorada com tomada 110V/220V",
    ),
    SafePoint(
        "ecoponto-unicesumar", "Ecoponto Homologado · UniCesumar",
        "Av. Guedner, 1610 · Bloco 7 · Vistoria técnica assistida",
    ),
)

_ACTIVE = (MeetupStatus.PENDENTE, MeetupStatus.CONFIRMADO)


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
        if user_id != order.buyer_id:
            raise ProblemError(403, "FORBIDDEN", "O agendamento é solicitado pelo comprador.")
        if order.status is not OrderStatus.AWAITING_MEETUP:
            raise ProblemError(409, "CONFLICT", "A entrega deste pedido já foi confirmada.")
        if scheduled_at <= self.ctx.now():
            raise ProblemError(422, "VALIDATION_ERROR", "Escolha um horário no futuro.")
        if safe_point_id:
            point = next((p for p in SAFE_POINTS if p.id == safe_point_id), None)
            if point is None:
                raise not_found("Ponto seguro")
            place_name, place_address = point.name, point.address
        else:
            if not (place_name and place_address):
                raise ProblemError(
                    422, "VALIDATION_ERROR",
                    "Informe um ponto seguro ou o nome e o endereço do local.",
                )
            if not accept_unsafe_place:
                raise ProblemError(
                    422, "UNSAFE_PLACE_NOT_ACCEPTED",
                    "Local fora dos pontos seguros: confirme que aceita o risco (STY025-RN06).",
                )
        current = self.for_order(order_id)
        if current and current.status in _ACTIVE:
            raise ProblemError(
                409, "MEETUP_ALREADY_ACTIVE", "Cancele o agendamento atual antes de criar outro."
            )
        store = self.ctx.store
        now = self.ctx.now()
        meetup = Meetup(
            id=store.new_id(), seq=store.next_seq(), order_id=order_id,
            safe_point_id=safe_point_id, place_name=place_name, place_address=place_address,
            scheduled_at=scheduled_at, notes=notes, created_at=now,
            confirm_by=min(
                scheduled_at,
                now + timedelta(hours=self.ctx.settings.meetup_confirmation_hours),
            ),
        )
        store.meetups[meetup.id] = meetup
        self.orders.add_event(order, "MEETUP_REQUESTED", f"Encontro proposto: {place_name}")
        self.notifications.notify(
            order.seller_id, "MEETUP_REQUESTED", "Confirme o encontro",
            f"Pedido {order.number} · {place_name}. Responda em até "
            f"{self.ctx.settings.meetup_confirmation_hours} h.",
            reference=("MEETUP", meetup.id),
        )
        return meetup

    def confirm(self, user_id: str, meetup_id: str, *, accept_unsafe_place: bool) -> Meetup:
        meetup, order = self._get(user_id, meetup_id)
        if user_id != order.seller_id:
            raise ProblemError(403, "FORBIDDEN", "A confirmação é feita pelo vendedor.")
        if meetup.status is not MeetupStatus.PENDENTE:
            raise ProblemError(
                409, "CONFLICT", f"O agendamento está {meetup.status.value.lower()}."
            )
        if meetup.safe_point_id is None and not accept_unsafe_place:
            raise ProblemError(
                422, "UNSAFE_PLACE_NOT_ACCEPTED",
                "Local fora dos pontos seguros: confirme que aceita o risco (STY025-RN06).",
            )
        meetup.status = MeetupStatus.CONFIRMADO
        self.orders.add_event(order, "MEETUP_CONFIRMED", f"Encontro confirmado: {meetup.place_name}")
        self.notifications.notify(
            order.buyer_id, "MEETUP_CONFIRMED", "Encontro confirmado",
            f"Pedido {order.number}: o QR Code da entrega já está disponível.",
            reference=("ORDER", order.id),
        )
        return meetup

    def cancel(self, user_id: str, meetup_id: str) -> Meetup:
        meetup, order = self._get(user_id, meetup_id)
        if meetup.status not in _ACTIVE:
            raise ProblemError(
                409, "CONFLICT", f"O agendamento está {meetup.status.value.lower()}."
            )
        code = self._active_code(order.id)
        if code and user_id == order.buyer_id:
            sync_limit = code.valid_until + timedelta(hours=self.ctx.settings.offline_sync_hours)
            if code.valid_from <= self.ctx.now() <= sync_limit:
                raise ProblemError(
                    409, "MEETUP_IN_PROGRESS",
                    "A janela do encontro começou: só o vendedor pode cancelar enquanto uma "
                    "leitura do QR Code ainda pode ser sincronizada.",
                )
        meetup.status = MeetupStatus.CANCELADO
        self._revoke_codes(order.id)  # STY027-RN02
        self.orders.add_event(order, "MEETUP_CANCELLED", "Encontro cancelado")
        other = order.seller_id if user_id == order.buyer_id else order.buyer_id
        self.notifications.notify(
            other, "MEETUP_CANCELLED", "Encontro cancelado",
            f"Pedido {order.number}: combinem um novo horário.",
            reference=("ORDER", order.id),
        )
        return meetup

    def expire_due(self) -> None:
        """Sem resposta do vendedor no prazo, a solicitação expira (STY025-RN05)."""
        now = self.ctx.now()
        for meetup in self.ctx.store.meetups.values():
            if meetup.status is MeetupStatus.PENDENTE and meetup.confirm_by <= now:
                meetup.status = MeetupStatus.EXPIRADO
                order = self.ctx.store.orders[meetup.order_id]
                self.orders.add_event(order, "MEETUP_EXPIRED", "Solicitação de encontro expirada")
                self.notifications.notify(
                    order.buyer_id, "MEETUP_EXPIRED", "Agendamento expirado",
                    f"Pedido {order.number}: o vendedor não respondeu no prazo.",
                    reference=("ORDER", order.id),
                )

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
        if user_id != order.buyer_id:
            raise ProblemError(403, "FORBIDDEN", "Só o comprador gera o QR Code da entrega.")
        signer = self.signer
        meetup = self.for_order(order_id)
        if order.status is not OrderStatus.AWAITING_MEETUP:
            raise ProblemError(409, "CONFLICT", "A entrega deste pedido já foi confirmada.")
        if meetup is None or meetup.status is not MeetupStatus.CONFIRMADO:
            raise ProblemError(
                409, "MEETUP_NOT_CONFIRMED", "O QR Code exige um encontro confirmado."
            )
        tolerance = timedelta(minutes=self.ctx.settings.meetup_tolerance_minutes)
        valid_from = (meetup.scheduled_at - tolerance).replace(microsecond=0)
        valid_until = (meetup.scheduled_at + tolerance).replace(microsecond=0)
        now = self.ctx.now()
        if now > valid_until:
            raise ProblemError(
                409, "MEETUP_WINDOW_CLOSED", "A janela do encontro terminou. Reagende."
            )
        active = self._active_code(order_id)
        if active and now >= active.valid_from:
            return active
        self._revoke_codes(order_id)
        jti = self.ctx.store.new_id()
        # Sem nome, endereço ou outro dado pessoal no QR (RB-06).
        payload = signer.sign(
            {
                "v": 1, "jti": jti, "orderId": order.id, "meetupId": meetup.id,
                "buyerId": order.buyer_id, "sellerId": order.seller_id,
                "amountCents": order.amount_cents, "iat": int(now.timestamp()),
                "nbf": int(valid_from.timestamp()), "exp": int(valid_until.timestamp()),
            }
        )
        code = QrCode(
            jti=jti, order_id=order_id, meetup_id=meetup.id, payload=payload,
            manual_code=f"{secrets.randbelow(1_000_000):06d}",
            valid_from=valid_from, valid_until=valid_until,
        )
        self.ctx.store.qr_codes[jti] = code
        return code

    def _code_from_payload(self, order: Order, payload: str) -> QrCode:
        claims = self.signer.verify(payload)
        if claims is None:
            raise ProblemError(422, "QR_SIGNATURE_INVALID", "Assinatura do QR Code inválida.")
        if claims.get("orderId") != order.id:
            raise ProblemError(422, "QR_ORDER_MISMATCH", "O QR Code é de outro pedido.")
        code = self.ctx.store.qr_codes.get(claims["jti"])
        if code is None:
            raise ProblemError(409, "QR_REVOKED", "QR Code desconhecido. Gere um novo.")
        return code

    def _code_from_manual(self, order: Order, manual_code: str) -> QrCode:
        """Alternativa quando a câmera falha (STY028): poucas tentativas por código."""
        codes = [c for c in self._codes(order.id) if not c.revoked]
        if not codes:
            raise ProblemError(
                422, "QR_CODE_INVALID", "Não há código válido. Peça um novo ao comprador."
            )
        code = codes[-1]
        if secrets.compare_digest(code.manual_code, manual_code):
            return code
        code.failed_attempts += 1
        if code.failed_attempts >= self.ctx.settings.qr_manual_max_attempts:
            code.revoked = True
        raise ProblemError(422, "QR_CODE_INVALID", "Código incorreto.")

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
        if user_id != order.seller_id:
            raise ProblemError(403, "FORBIDDEN", "A leitura do QR Code é feita pelo vendedor.")
        if order.status is not OrderStatus.AWAITING_MEETUP:
            raise ProblemError(409, "QR_ALREADY_USED", "A entrega deste pedido já foi confirmada.")
        code = (
            self._code_from_payload(order, qr_payload)
            if qr_payload
            else self._code_from_manual(order, manual_code or "")
        )
        meetup = self.ctx.store.meetups[code.meetup_id]
        if code.revoked or meetup.status is not MeetupStatus.CONFIRMADO:
            raise ProblemError(409, "QR_REVOKED", "QR Code revogado. Peça um novo ao comprador.")

        now = self.ctx.now()
        if now < code.valid_from:
            raise ProblemError(422, "QR_NOT_YET_VALID", "O QR Code ainda não está na janela.")
        if now > code.valid_until:
            # Leitura feita sem rede dentro da janela e sincronizada em até 72 h (ADR-23).
            sync_limit = code.valid_until + timedelta(hours=self.ctx.settings.offline_sync_hours)
            offline_ok = (
                scanned_at is not None
                and code.valid_from <= scanned_at <= code.valid_until
                and now <= sync_limit
            )
            if not offline_ok:
                raise ProblemError(422, "QR_EXPIRED", "O QR Code expirou.")

        code.used_at = now
        code.device_scanned_at = scanned_at
        meetup.status = MeetupStatus.CONCLUIDO
        self.orders.mark_delivered(order)
        return order
