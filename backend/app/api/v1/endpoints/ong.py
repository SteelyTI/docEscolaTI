"""Pedidos de ONG e doação de itens (tela 051). ADR-13, ADR-22."""

from datetime import datetime
from typing import Annotated, Any

from fastapi import APIRouter, Query, status
from pydantic import Field

from app.api.deps import Cursor, Idempotent, Limit, Svc, User
from app.core.schemas import CamelModel, Page, RequestModel, paginate

router = APIRouter(prefix="/ong", tags=["ong"])


class OngOut(CamelModel):
    id: str
    name: str
    verified: bool
    distance_km: float


class OngRequestOut(CamelModel):
    id: str
    ong: OngOut
    title: str
    categories: list[str]
    requirement: str
    received: int
    goal: int
    open_until: str
    days_on_board: int
    status: str


class CompatibleItemOut(CamelModel):
    offer_id: str
    title: str
    status: str


class OngRequestDetail(OngRequestOut):
    compatible_items: list[CompatibleItemOut]


class DonationIn(RequestModel):
    offer_id: str = Field(min_length=1, max_length=64)
    message: str | None = Field(None, max_length=500)


class DonationOut(CamelModel):
    id: str
    request_id: str
    offer_id: str
    status: str
    coins_earned: int
    created_at: datetime


class EcopontoOut(CamelModel):
    id: str
    name: str
    responsible_entity: str
    accepted_materials: list[str]
    address: str
    city: str
    state: str
    latitude: float
    longitude: float
    opening_hours: str | None = None
    contact_info: str | None = None


@router.get("/ecopontos", response_model=list[EcopontoOut], summary="Ecopontos credenciados")
async def list_ecopontos(
    user: User,
    services: Svc,
    cidade: Annotated[str | None, Query(description="Ex.: Maringá")] = None,
    estado: Annotated[str | None, Query(description="UF, ex.: PR")] = None,
):
    items = await services.esg.ecopontos(cidade, estado)
    return [EcopontoOut.model_validate(e) for e in items]


@router.get("/requests", response_model=Page[OngRequestOut], summary="Mural de pedidos abertos")
async def list_requests(user: User, services: Svc, cursor: Cursor = None, limit: Limit = 20):
    page, meta = paginate(services.ong.list_open(), cursor, limit)
    return Page[OngRequestOut](data=[OngRequestOut.model_validate(r) for r in page], meta=meta)


@router.get(
    "/requests/{request_id}", response_model=OngRequestDetail,
    summary="Pedido com os meus itens compatíveis",
)
async def get_request(request_id: str, user: User, services: Svc):
    request = services.ong.get(request_id)
    items = [
        CompatibleItemOut(offer_id=o.id, title=o.title, status=o.status)
        for o in services.ong.compatible_items(request, user.id)
    ]
    base: dict[str, Any] = OngRequestOut.model_validate(request).model_dump()
    return OngRequestDetail(**base, compatible_items=items)


@router.post(
    "/requests/{request_id}/donations", response_model=DonationOut,
    status_code=status.HTTP_201_CREATED, summary="Doar um anúncio meu para o pedido",
    dependencies=[Idempotent],
)
async def donate(request_id: str, body: DonationIn, user: User, services: Svc):
    donation = services.ong.donate(request_id, user.id, body.offer_id, body.message)
    return DonationOut.model_validate(donation)
