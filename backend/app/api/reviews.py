"""`GET` e `POST /orders/{id}/review`: avaliar a outra parte depois da entrega (tela 037, STY012)."""

from dataclasses import replace
from datetime import datetime

from fastapi import APIRouter, Request
from pydantic import Field, field_validator

from app.api.deps import Svc, User
from app.core.errors import ProblemError
from app.core.schemas import CamelModel, RequestModel
from app.repositories.reviews import Review, ReviewRepository
from app.services.content_moderation import ensure_clean

router = APIRouter(tags=["avaliacoes"])

MAX_TAGS = 6
MAX_TAG_LENGTH = 40


class ReviewIn(RequestModel):
    rating: int = Field(ge=1, le=5)
    tags: list[str] = Field(default_factory=list, max_length=MAX_TAGS)
    comment: str = Field("", max_length=500)

    @field_validator("tags")
    @classmethod
    def _tags(cls, value: list[str]) -> list[str]:
        cleaned = list(dict.fromkeys(t.strip() for t in value if t.strip()))
        if any(len(t) > MAX_TAG_LENGTH for t in cleaned):
            raise ValueError(f"Cada ponto forte tem até {MAX_TAG_LENGTH} caracteres.")
        return cleaned


class ReviewOut(CamelModel):
    id: str
    order_id: str
    reviewer_id: str
    reviewed_id: str
    rating: int
    tags: list[str]
    comment: str
    created_at: datetime


def _repository(request: Request) -> ReviewRepository:
    return request.app.state.services.reviews


def _out(review: Review) -> ReviewOut:
    return ReviewOut(**review.__dict__)


async def _order(services, user_id: str, order_id: str):
    try:
        return (await services.sales.get(user_id, order_id)).order
    except ProblemError as exc:
        if exc.code == "NOT_FOUND":
            raise ProblemError(404, "NOT_FOUND", "Pedido não encontrado.") from exc
        raise


@router.get(
    "/orders/{order_id}/review", response_model=ReviewOut | None,
    summary="Minha avaliação deste pedido", description="`null` se ainda não avaliei.",
)
async def my_review(order_id: str, request: Request, user: User, services: Svc):
    order = await _order(services, user.id, order_id)
    found = await _repository(request).mine(order.id, user.id)
    return _out(found) if found else None


@router.post(
    "/orders/{order_id}/review", status_code=201, response_model=ReviewOut,
    summary="Avaliar a outra parte do pedido",
    description="Comprador e vendedor, uma vez cada, depois da entrega confirmada. 409 "
    "`REVIEW_NOT_ALLOWED` antes da entrega, 409 `REVIEW_ALREADY_EXISTS` na repetição.",
)
async def review_order(
    order_id: str, body: ReviewIn, request: Request, user: User, services: Svc
):
    order = await _order(services, user.id, order_id)
    if order.delivered_at is None:
        raise ProblemError(
            409, "REVIEW_NOT_ALLOWED", "A avaliação abre depois da entrega confirmada."
        )
    repo = _repository(request)
    if await repo.mine(order.id, user.id):
        raise ProblemError(409, "REVIEW_ALREADY_EXISTS", "Você já avaliou este pedido.")
    ensure_clean(body.comment, "comment", user.id)
    reviewed = order.seller_id if user.id == order.buyer_id else order.buyer_id
    review, reputation = await repo.add(
        order_id=order.id, offer_id=order.offer_id, reviewer_id=user.id, reviewed_id=reviewed,
        rating=body.rating, tags=body.tags, comment=body.comment, now=services.ctx.now(),
    )
    # Sem banco, o diretório de perfis em memória é quem mostra a nova nota.
    profiles = getattr(services.profiles, "profiles", None)
    if profiles is not None and reviewed in profiles:
        profiles[reviewed] = replace(
            profiles[reviewed], average=reputation.average, reviews=reputation.reviews
        )
    return _out(review)
