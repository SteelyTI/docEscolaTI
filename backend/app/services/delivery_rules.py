"""Regras do encontro e do QR Code usadas pelas versões em memória e com banco.

STY025 a STY028, ADR-23 e ADR-24. O **comprador** é o titular do QR Code (STY027-RN03) e o
**vendedor** faz a leitura (ADR-23).
"""

import secrets
from datetime import datetime, timedelta

from app.core.config import Settings
from app.core.errors import ProblemError
from app.domain.models import Meetup, MeetupStatus, Order, OrderStatus, QrCode
from app.domain.safe_points import SAFE_POINTS
from app.security.qr_signature import QrSigner
from app.services.base import not_found

ACTIVE_MEETUP = (MeetupStatus.PENDENTE, MeetupStatus.CONFIRMADO)


def forbidden(message: str) -> ProblemError:
    return ProblemError(403, "FORBIDDEN", message)


def already_delivered() -> ProblemError:
    return ProblemError(409, "CONFLICT", "A entrega deste pedido já foi confirmada.")


def ensure_status(meetup: Meetup, allowed: tuple[MeetupStatus, ...]) -> None:
    if meetup.status not in allowed:
        raise ProblemError(409, "CONFLICT", f"O agendamento está {meetup.status.value.lower()}.")


def ensure_unsafe_accepted(safe_point_id: str | None, accepted: bool) -> None:
    if safe_point_id is None and not accepted:
        raise ProblemError(
            422, "UNSAFE_PLACE_NOT_ACCEPTED",
            "Local fora dos pontos seguros: confirme que aceita o risco (STY025-RN06).",
        )


def ensure_can_schedule(
    user_id: str, order: Order, scheduled_at: datetime, now: datetime
) -> None:
    if user_id != order.buyer_id:
        raise forbidden("O agendamento é solicitado pelo comprador.")
    if order.status is not OrderStatus.AWAITING_MEETUP:
        raise already_delivered()
    if scheduled_at <= now:
        raise ProblemError(422, "VALIDATION_ERROR", "Escolha um horário no futuro.")


def resolve_place(
    safe_point_id: str | None,
    place_name: str | None,
    place_address: str | None,
    accept_unsafe_place: bool,
) -> tuple[str, str]:
    if safe_point_id:
        point = next((p for p in SAFE_POINTS if p.id == safe_point_id), None)
        if point is None:
            raise not_found("Ponto seguro")
        return point.name, point.address
    if not (place_name and place_address):
        raise ProblemError(
            422, "VALIDATION_ERROR", "Informe um ponto seguro ou o nome e o endereço do local."
        )
    ensure_unsafe_accepted(None, accept_unsafe_place)
    return place_name, place_address


def meetup_already_active() -> ProblemError:
    return ProblemError(
        409, "MEETUP_ALREADY_ACTIVE", "Cancele o agendamento atual antes de criar outro."
    )


def confirm_deadline(settings: Settings, scheduled_at: datetime, now: datetime) -> datetime:
    return min(scheduled_at, now + timedelta(hours=settings.meetup_confirmation_hours))


def ensure_buyer_may_cancel(
    settings: Settings, code: QrCode | None, user_id: str, buyer_id: str, now: datetime
) -> None:
    """Com a janela aberta, o comprador não desfaz o que o vendedor pode já ter lido sem rede."""
    if code is None or user_id != buyer_id:
        return
    sync_limit = code.valid_until + timedelta(hours=settings.offline_sync_hours)
    if code.valid_from <= now <= sync_limit:
        raise ProblemError(
            409, "MEETUP_IN_PROGRESS",
            "A janela do encontro começou: só o vendedor pode cancelar enquanto uma "
            "leitura do QR Code ainda pode ser sincronizada.",
        )


# ---------- QR Code ----------


def ensure_can_generate(user_id: str, order: Order) -> None:
    if user_id != order.buyer_id:
        raise forbidden("Só o comprador gera o QR Code da entrega.")


def qr_window(
    settings: Settings, order: Order, meetup: Meetup | None, now: datetime
) -> tuple[datetime, datetime]:
    if order.status is not OrderStatus.AWAITING_MEETUP:
        raise already_delivered()
    if meetup is None or meetup.status is not MeetupStatus.CONFIRMADO:
        raise ProblemError(409, "MEETUP_NOT_CONFIRMED", "O QR Code exige um encontro confirmado.")
    tolerance = timedelta(minutes=settings.meetup_tolerance_minutes)
    valid_from = (meetup.scheduled_at - tolerance).replace(microsecond=0)
    valid_until = (meetup.scheduled_at + tolerance).replace(microsecond=0)
    if now > valid_until:
        raise ProblemError(
            409, "MEETUP_WINDOW_CLOSED", "A janela do encontro terminou. Reagende."
        )
    return valid_from, valid_until


def ensure_can_check_in(settings: Settings, meetup: Meetup, now: datetime) -> None:
    """Check-in ("Cheguei"): só com o encontro confirmado e dentro da janela de tolerância."""
    if meetup.status is not MeetupStatus.CONFIRMADO:
        raise ProblemError(409, "MEETUP_NOT_CONFIRMED", "O check-in exige um encontro confirmado.")
    tolerance = timedelta(minutes=settings.meetup_tolerance_minutes)
    if not meetup.scheduled_at - tolerance <= now <= meetup.scheduled_at + tolerance:
        raise ProblemError(
            409, "MEETUP_WINDOW_CLOSED",
            f"O check-in só vale {settings.meetup_tolerance_minutes} min antes ou depois "
            "do horário.",
        )


def sign_code(
    signer: QrSigner,
    order: Order,
    meetup_id: str,
    jti: str,
    now: datetime,
    valid_from: datetime,
    valid_until: datetime,
) -> tuple[QrCode, dict]:
    # Sem nome, endereço ou outro dado pessoal no QR (RB-06).
    claims = {
        "v": 1, "jti": jti, "orderId": order.id, "meetupId": meetup_id,
        "buyerId": order.buyer_id, "sellerId": order.seller_id,
        "amountCents": order.amount_cents, "iat": int(now.timestamp()),
        "nbf": int(valid_from.timestamp()), "exp": int(valid_until.timestamp()),
    }
    code = QrCode(
        jti=jti, order_id=order.id, meetup_id=meetup_id, payload=signer.sign(claims),
        manual_code=f"{secrets.randbelow(1_000_000):06d}",
        valid_from=valid_from, valid_until=valid_until,
    )
    return code, claims


def ensure_can_scan(user_id: str, order: Order) -> None:
    if user_id != order.seller_id:
        raise forbidden("A leitura do QR Code é feita pelo vendedor.")
    if order.status is not OrderStatus.AWAITING_MEETUP:
        raise ProblemError(409, "QR_ALREADY_USED", "A entrega deste pedido já foi confirmada.")


def jti_from_payload(signer: QrSigner, order: Order, payload: str) -> str:
    claims = signer.verify(payload)
    if claims is None:
        raise ProblemError(422, "QR_SIGNATURE_INVALID", "Assinatura do QR Code inválida.")
    if claims.get("orderId") != order.id:
        raise ProblemError(422, "QR_ORDER_MISMATCH", "O QR Code é de outro pedido.")
    return claims["jti"]


def unknown_code() -> ProblemError:
    return ProblemError(409, "QR_REVOKED", "QR Code desconhecido. Gere um novo.")


def no_valid_code() -> ProblemError:
    return ProblemError(
        422, "QR_CODE_INVALID", "Não há código válido. Peça um novo ao comprador."
    )


def wrong_code() -> ProblemError:
    return ProblemError(422, "QR_CODE_INVALID", "Código incorreto.")


def ensure_not_revoked(code: QrCode, meetup: Meetup) -> None:
    if code.revoked or meetup.status is not MeetupStatus.CONFIRMADO:
        raise ProblemError(409, "QR_REVOKED", "QR Code revogado. Peça um novo ao comprador.")


def ensure_scan_time(
    settings: Settings, code: QrCode, now: datetime, scanned_at: datetime | None
) -> None:
    if now < code.valid_from:
        raise ProblemError(422, "QR_NOT_YET_VALID", "O QR Code ainda não está na janela.")
    if now <= code.valid_until:
        return
    # Leitura feita sem rede dentro da janela e sincronizada em até 72 h (ADR-23).
    sync_limit = code.valid_until + timedelta(hours=settings.offline_sync_hours)
    offline_ok = (
        scanned_at is not None
        and code.valid_from <= scanned_at <= code.valid_until
        and now <= sync_limit
    )
    if not offline_ok:
        raise ProblemError(422, "QR_EXPIRED", "O QR Code expirou.")
