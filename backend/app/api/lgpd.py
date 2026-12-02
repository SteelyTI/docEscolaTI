"""Exclusão de conta com carência de 30 dias (LGPD Art. 18, VI; ADR-07; STY010)."""

from datetime import datetime

from fastapi import APIRouter
from pydantic import Field

from app.api.deps import Idempotent, Svc, User
from app.core.schemas import CamelModel
from app.repositories.deletions import GRACE_DAYS, DeletionRequest
from app.services.base import not_found

router = APIRouter(prefix="/lgpd", tags=["lgpd"])


class DeletionOut(CamelModel):
    id: str
    status: str = Field(description="EM_CARENCIA, CANCELADA_POR_LOGIN ou ANONIMIZADA")
    grace_days: int = GRACE_DAYS
    requested_at: datetime
    effective_at: datetime = Field(description="Quando os dados são anonimizados em definitivo")


def _out(request: DeletionRequest) -> DeletionOut:
    return DeletionOut(
        id=request.id, status=request.status,
        requested_at=request.requested_at, effective_at=request.effective_at,
    )


@router.post(
    "/solicitar-exclusao", response_model=DeletionOut, status_code=201, dependencies=[Idempotent],
    summary="Solicita a exclusão da conta (carência de 30 dias)",
    description="Bloqueia com `409` se houver pedido em andamento, leilão aberto ou saldo de "
    "moedas. Pedir de novo durante a carência devolve o mesmo pedido, sem reiniciar o prazo. "
    "Entrar na conta de novo dentro da carência cancela o pedido (`POST /auth/reactivate`).",
)
async def request_deletion(user: User, services: Svc) -> DeletionOut:
    return _out(await services.deletions.request(user.id))


@router.get(
    "/exclusao", response_model=DeletionOut, summary="Situação do pedido de exclusão da conta",
)
async def get_deletion(user: User, services: Svc) -> DeletionOut:
    request = await services.deletions.current(user.id)
    if request is None:
        raise not_found("Pedido de exclusão")
    return _out(request)
