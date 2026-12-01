"""Pedidos de ONG e doação de itens (tela 051). ADR-13, ADR-22."""

from datetime import date, datetime
from typing import Annotated, Any

from fastapi import APIRouter, Header, Query, status
from pydantic import Field

from app.api.deps import Cursor, Idempotent, Limit, Svc, User
from app.core.schemas import CamelModel, Page, RequestModel, paginate
from app.repositories.ong import COINS_ON_DELIVERY, OngRequest, canonical_category

router = APIRouter(prefix="/ong", tags=["ong"])


class OngOut(CamelModel):
    id: str
    name: str
    verified: bool
    distance_km: float | None = Field(
        None, description="Sem a localização de quem consulta o servidor não calcula: vem nulo"
    )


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
    protocol_code: str
    status: str
    coins_earned: int = Field(description="Moedas já creditadas: 0 até a entrega ser confirmada")
    coins_on_delivery: int = Field(description="Moedas que entram quando a entrega for confirmada")
    created_at: datetime


class DeliveryConfirmedOut(CamelModel):
    donation_id: str
    status: str = "ENTREGUE"
    coins_awarded: int = Field(description="Moedas creditadas ao doador agora; 0 se já estava entregue")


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
    ecoponto_type: str
    mail_in: bool
    preparation: list[str]


@router.post(
    "/donations/{donation_id}/confirm-delivery", response_model=DeliveryConfirmedOut,
    summary="Confirma a entrega da doação e credita as moedas ao doador",
    description="Só a ONG destinatária verificada ou um moderador/admin. O doador não confirma "
    "a própria entrega e o ecoponto não confirma (não tem conta). Confirmar de novo não paga "
    "de novo.",
    dependencies=[Idempotent],
)
async def confirm_delivery(
    donation_id: str,
    user: User,
    services: Svc,
    idempotency_key: Annotated[str, Header(alias="Idempotency-Key")],
):
    coins = await services.ong.confirm_delivery(donation_id, user.id, idempotency_key)
    return DeliveryConfirmedOut(donation_id=donation_id, coins_awarded=coins)


@router.get("/ecopontos", response_model=list[EcopontoOut], summary="Ecopontos credenciados")
async def list_ecopontos(
    user: User,
    services: Svc,
    cidade: Annotated[str | None, Query(description="Ex.: Maringá")] = None,
    estado: Annotated[str | None, Query(description="UF, ex.: PR")] = None,
):
    items = await services.esg.ecopontos(cidade, estado)
    return [EcopontoOut.model_validate(e) for e in items]


def _request_out(r: OngRequest, today: date) -> OngRequestOut:
    return OngRequestOut(
        id=r.id, ong=OngOut(id=r.ong_id, name=r.ong_name, verified=r.verified, distance_km=None),
        title=r.title, categories=[canonical_category(c) for c in r.categories],
        requirement=r.requirement, received=r.received, goal=r.goal,
        open_until=r.open_until.isoformat(),
        days_on_board=max(0, (today - r.created_at.date()).days), status=r.status,
    )


@router.get("/requests", response_model=Page[OngRequestOut], summary="Mural de pedidos abertos")
async def list_requests(user: User, services: Svc, cursor: Cursor = None, limit: Limit = 20):
    page, meta = paginate(await services.ong.list_open(), cursor, limit)
    return Page[OngRequestOut](data=[_request_out(r, services.ong.today()) for r in page], meta=meta)


@router.get(
    "/requests/{request_id}", response_model=OngRequestDetail,
    summary="Pedido com os meus itens compatíveis",
)
async def get_request(request_id: str, user: User, services: Svc):
    request = await services.ong.get(request_id)
    items = [
        CompatibleItemOut(offer_id=o.id, title=o.title, status=o.status)
        for o in await services.ong.compatible_items(request, user.id)
    ]
    base: dict[str, Any] = _request_out(request, services.ong.today()).model_dump()
    return OngRequestDetail(**base, compatible_items=items)


@router.post(
    "/requests/{request_id}/donations", response_model=DonationOut,
    status_code=status.HTTP_201_CREATED, summary="Doar um anúncio meu para o pedido",
    dependencies=[Idempotent],
)
async def donate(
    request_id: str,
    body: DonationIn,
    user: User,
    services: Svc,
    idempotency_key: Annotated[str, Header(alias="Idempotency-Key")],
):
    d = await services.ong.donate(request_id, user.id, body.offer_id, body.message, idempotency_key)
    return DonationOut(
        id=d.id, request_id=d.request_id, offer_id=d.offer_id, protocol_code=d.protocol_code,
        status=d.status, coins_earned=d.coins_earned, coins_on_delivery=COINS_ON_DELIVERY,
        created_at=d.created_at,
    )
