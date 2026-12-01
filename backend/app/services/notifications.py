"""Central de notificações (tela 002). Push (ADR-25) fica para outra tarefa."""

from app.domain.models import Notification, NotificationCategory
from app.repositories.notifications import NotificationRepository
from app.services.base import Context, not_found


class NotificationService:
    def __init__(self, ctx: Context, repository: NotificationRepository) -> None:
        self.ctx = ctx
        self.repository = repository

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
        """Enfileira o aviso; `flush` grava (ao fim de cada ação ou requisição)."""
        store = self.ctx.store
        self.repository.enqueue(
            Notification(
                id=store.new_id(), seq=store.next_seq(), user_id=user_id, category=category,
                type=type_, title=title, body=body, created_at=self.ctx.now(),
                reference_type=reference[0] if reference else None,
                reference_id=reference[1] if reference else None,
            )
        )

    async def flush(self) -> None:
        await self.repository.flush()

    async def list_for(
        self, user_id: str, category: NotificationCategory | None
    ) -> list[Notification]:
        await self.flush()
        return await self.repository.list_for(user_id, category)

    async def unread_count(self, user_id: str) -> int:
        return await self.repository.unread_count(user_id)

    async def mark_read(self, user_id: str, notification_id: str) -> Notification:
        await self.flush()
        found = await self.repository.mark_read(user_id, notification_id, self.ctx.now())
        if found is None:
            raise not_found("Notificação")
        return found

    async def mark_all_read(self, user_id: str) -> int:
        await self.flush()
        return await self.repository.mark_all_read(user_id, self.ctx.now())
