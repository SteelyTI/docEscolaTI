"""Central de notificações (tela 002). Push (ADR-25) fica para outra tarefa."""

from app.domain.models import Notification, NotificationCategory
from app.services.base import Context, not_found


class NotificationService:
    def __init__(self, ctx: Context) -> None:
        self.ctx = ctx

    def notify(
        self,
        user_id: str,
        type_: str,
        title: str,
        body: str,
        *,
        reference: tuple[str, str] | None = None,
        category: NotificationCategory = NotificationCategory.NEGOCIACOES,
    ) -> None:
        store = self.ctx.store
        store.notifications.append(
            Notification(
                id=store.new_id(), seq=store.next_seq(), user_id=user_id, category=category,
                type=type_, title=title, body=body, created_at=self.ctx.now(),
                reference_type=reference[0] if reference else None,
                reference_id=reference[1] if reference else None,
            )
        )

    def list_for(self, user_id: str, category: NotificationCategory | None) -> list[Notification]:
        return [
            n for n in self.ctx.store.notifications
            if n.user_id == user_id and (category is None or n.category == category)
        ]

    def unread_count(self, user_id: str) -> int:
        return sum(1 for n in self.list_for(user_id, None) if n.read_at is None)

    def mark_read(self, user_id: str, notification_id: str) -> Notification:
        for n in self.list_for(user_id, None):
            if n.id == notification_id:
                n.read_at = n.read_at or self.ctx.now()
                return n
        raise not_found("Notificação")

    def mark_all_read(self, user_id: str) -> int:
        unread = [n for n in self.list_for(user_id, None) if n.read_at is None]
        for n in unread:
            n.read_at = self.ctx.now()
        return len(unread)
