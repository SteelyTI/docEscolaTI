"""Central de Notificações (tela 002)."""

from datetime import datetime

from fastapi import APIRouter

from app.api.deps import Cursor, Limit, Svc, User
from app.core.schemas import CamelModel, Page, PageMeta, paginate
from app.domain.models import NotificationCategory

router = APIRouter(prefix="/notifications", tags=["notificações"])


class NotificationOut(CamelModel):
    id: str
    category: NotificationCategory
    type: str
    title: str
    body: str
    reference_type: str | None = None
    reference_id: str | None = None
    created_at: datetime
    read_at: datetime | None = None


class NotificationPage(Page[NotificationOut]):
    meta: PageMeta
    unread_count: int


class ReadAll(CamelModel):
    updated: int


@router.get("", response_model=NotificationPage, summary="Minhas notificações")
async def list_notifications(
    user: User,
    services: Svc,
    category: NotificationCategory | None = None,
    cursor: Cursor = None,
    limit: Limit = 20,
):
    service = services.notifications
    page, meta = paginate(await service.list_for(user.id, category), cursor, limit)
    return NotificationPage(
        data=[NotificationOut.model_validate(n) for n in page], meta=meta,
        unread_count=await service.unread_count(user.id),
    )


@router.post("/read-all", response_model=ReadAll, summary="Marcar todas como lidas")
async def read_all(user: User, services: Svc):
    return ReadAll(updated=await services.notifications.mark_all_read(user.id))


@router.post(
    "/{notification_id}/read", response_model=NotificationOut, summary="Marcar como lida"
)
async def read_one(notification_id: str, user: User, services: Svc):
    return NotificationOut.model_validate(
        await services.notifications.mark_read(user.id, notification_id)
    )
