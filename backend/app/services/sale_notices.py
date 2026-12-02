"""Avisos de pedido e encontro, iguais em memória e com banco."""

from app.core.config import Settings
from app.domain.models import Meetup, Order
from app.services.notifications import NotificationService


def _order(order: Order) -> tuple[str, str]:
    return ("ORDER", order.id)


def order_created(notifications: NotificationService, order: Order) -> None:
    for user_id, title in (
        (order.buyer_id, "Pagamento em custódia"),
        (order.seller_id, "Você vendeu!"),
    ):
        notifications.notify(
            user_id, "ORDER_CREATED", title,
            f"Pedido {order.number} · “{order.offer_title}”. Agendem a entrega.",
            reference=_order(order),
        )


def delivery_confirmed(
    notifications: NotificationService, settings: Settings, order: Order
) -> None:
    for user_id in (order.buyer_id, order.seller_id):
        notifications.notify(
            user_id, "DELIVERY_CONFIRMED", "Entrega confirmada",
            f"Pedido {order.number}: garantia de {settings.custody_days} dias em andamento.",
            reference=_order(order),
        )


def escrow_released(notifications: NotificationService, order: Order) -> None:
    notifications.notify(
        order.seller_id, "ESCROW_RELEASED", "Valor liberado",
        f"O valor do pedido {order.number} já está no seu saldo.",
        reference=_order(order),
    )
    notifications.notify(
        order.buyer_id, "ORDER_COMPLETED", "Pedido concluído",
        f"A garantia do pedido {order.number} terminou.",
        reference=_order(order),
    )


def order_cancelled(
    notifications: NotificationService, order: Order, cancelled_by: str
) -> None:
    other = order.seller_id if cancelled_by == order.buyer_id else order.buyer_id
    notifications.notify(
        other, "ORDER_CANCELLED", "Pedido cancelado",
        f"O pedido {order.number} foi cancelado antes da entrega. O pagamento é devolvido "
        "ao comprador.",
        reference=_order(order),
    )


def meetup_requested(
    notifications: NotificationService, settings: Settings, order: Order, meetup: Meetup
) -> None:
    notifications.notify(
        order.seller_id, "MEETUP_REQUESTED", "Confirme o encontro",
        f"Pedido {order.number} · {meetup.place_name}. Responda em até "
        f"{settings.meetup_confirmation_hours} h.",
        reference=("MEETUP", meetup.id),
    )


def meetup_confirmed(notifications: NotificationService, order: Order) -> None:
    notifications.notify(
        order.buyer_id, "MEETUP_CONFIRMED", "Encontro confirmado",
        f"Pedido {order.number}: o QR Code da entrega já está disponível.",
        reference=_order(order),
    )


def meetup_cancelled(
    notifications: NotificationService, order: Order, cancelled_by: str
) -> None:
    other = order.seller_id if cancelled_by == order.buyer_id else order.buyer_id
    notifications.notify(
        other, "MEETUP_CANCELLED", "Encontro cancelado",
        f"Pedido {order.number}: combinem um novo horário.",
        reference=_order(order),
    )


def meetup_checked_in(notifications: NotificationService, order: Order, user_id: str) -> None:
    other = order.seller_id if user_id == order.buyer_id else order.buyer_id
    notifications.notify(
        other, "MEETUP_CHECKED_IN", "A outra pessoa chegou",
        f"Pedido {order.number}: a outra parte já está no local do encontro.",
        reference=_order(order),
    )


def meetup_expired(notifications: NotificationService, order: Order) -> None:
    notifications.notify(
        order.buyer_id, "MEETUP_EXPIRED", "Agendamento expirado",
        f"Pedido {order.number}: o vendedor não respondeu no prazo.",
        reference=_order(order),
    )
