"""Agendamento, QR Code assinado (Ed25519) e leitura na entrega (telas 020, 025 e 026)."""

from datetime import datetime
from typing import Literal

from fastapi import APIRouter, Request
from pydantic import AwareDatetime, Field, model_validator

from app.api.deps import Idempotent, Svc, User
from app.core.errors import ProblemError
from app.core.schemas import CamelModel, RequestModel
from app.domain.models import MeetupStatus, OrderStatus
from app.domain.safe_points import SAFE_POINTS
from app.services.delivery_rules import ACTIVE_MEETUP

router = APIRouter(tags=["entrega"])


class SafePointOut(CamelModel):
    id: str
    name: str
    address: str


class SafePoints(CamelModel):
    data: list[SafePointOut]


class CustomPlaceIn(RequestModel):
    name: str = Field(min_length=3, max_length=200)
    address: str = Field(min_length=5, max_length=300)


class MeetupIn(RequestModel):
    scheduled_at: AwareDatetime
    safe_point_id: str | None = None
    custom_place: CustomPlaceIn | None = None
    accept_unsafe_place: bool = False
    notes: str | None = Field(None, max_length=300)

    @model_validator(mode="after")
    def _one_place(self):
        if bool(self.safe_point_id) == bool(self.custom_place):
            raise ValueError("Informe safePointId ou customPlace (um dos dois).")
        return self


class MeetupConfirmIn(RequestModel):
    accept_unsafe_place: bool = False


class CheckInsOut(CamelModel):
    buyer: datetime | None = None
    seller: datetime | None = None


class CheckInIn(RequestModel):
    checked_in_at: AwareDatetime | None = Field(
        None, description="Hora do aparelho; só informativa, o servidor registra a própria hora"
    )


class MeetupOut(CamelModel):
    id: str
    order_id: str
    safe_point_id: str | None = None
    place_name: str
    place_address: str
    scheduled_at: datetime
    status: MeetupStatus
    confirm_by: datetime
    notes: str | None = None
    check_ins: CheckInsOut = Field(default_factory=CheckInsOut)


def meetup_out(meetup) -> "MeetupOut":
    out = MeetupOut.model_validate(meetup)
    out.check_ins = CheckInsOut(
        buyer=meetup.buyer_checked_in_at, seller=meetup.seller_checked_in_at
    )
    return out


class RouteIn(RequestModel):
    origin_lat: float = Field(ge=-90, le=90)
    origin_lng: float = Field(ge=-180, le=180)
    mode: Literal["DRIVE", "WALK", "TRANSIT"] = "DRIVE"


class PointOut(CamelModel):
    lat: float
    lng: float


class RouteStepOut(CamelModel):
    instruction: str
    distance_meters: int


class RouteOut(CamelModel):
    distance_meters: int
    duration_seconds: int
    mode: str
    polyline: list[PointOut]
    steps: list[RouteStepOut]


class QrCodeOut(CamelModel):
    payload: str = Field(description="Conteúdo do QR Code: JWS EdDSA (Ed25519)")
    manual_code: str = Field(description="Alternativa de 6 dígitos quando a câmera falha")
    key_id: str
    jti: str
    valid_from: datetime
    valid_until: datetime


class PublicKeyOut(CamelModel):
    key_id: str
    algorithm: str = "Ed25519"
    public_key: str = Field(description="32 bytes em base64")


class DeliveryIn(RequestModel):
    qr_payload: str | None = Field(None, max_length=2048)
    manual_code: str | None = Field(None, pattern=r"^[0-9]{6}$")
    scanned_at: AwareDatetime | None = Field(
        None, description="Hora do aparelho na leitura offline; não conta para a garantia"
    )

    @model_validator(mode="after")
    def _one_source(self):
        if bool(self.qr_payload) == bool(self.manual_code):
            raise ValueError("Envie qrPayload ou manualCode (um dos dois).")
        return self


class DeliveryOut(CamelModel):
    order_id: str
    status: OrderStatus
    delivered_at: datetime
    custody_releases_at: datetime
    cashback_coins: int


@router.get("/safe-points", response_model=SafePoints, summary="Pontos de encontro seguros")
async def safe_points(user: User) -> SafePoints:
    return SafePoints(data=[SafePointOut.model_validate(p) for p in SAFE_POINTS])


@router.post(
    "/orders/{order_id}/meetups", status_code=201, response_model=MeetupOut,
    summary="Solicitar encontro (comprador)",
)
async def create_meetup(order_id: str, body: MeetupIn, user: User, services: Svc):
    place = body.custom_place
    meetup = await services.sales.create_meetup(
        user.id, order_id, scheduled_at=body.scheduled_at, safe_point_id=body.safe_point_id,
        place_name=place.name if place else None,
        place_address=place.address if place else None,
        accept_unsafe_place=body.accept_unsafe_place, notes=body.notes,
    )
    return meetup_out(meetup)


@router.get(
    "/meetups/{meetup_id}", response_model=MeetupOut, summary="Detalhe do encontro",
    description="Só o comprador e o vendedor do pedido. Serve a quem abre o encontro pelo chat, "
    "sem ter o pedido em mãos.",
)
async def get_meetup(meetup_id: str, user: User, services: Svc):
    return meetup_out(await services.sales.get_meetup(user.id, meetup_id))


@router.post(
    "/meetups/{meetup_id}/confirm", response_model=MeetupOut,
    summary="Confirmar encontro (vendedor)",
)
async def confirm_meetup(
    meetup_id: str, user: User, services: Svc, body: MeetupConfirmIn | None = None
):
    meetup = await services.sales.confirm_meetup(
        user.id, meetup_id,
        accept_unsafe_place=body.accept_unsafe_place if body else False,
    )
    return meetup_out(meetup)


@router.post(
    "/meetups/{meetup_id}/cancel", response_model=MeetupOut,
    summary="Cancelar ou recusar encontro",
)
async def cancel_meetup(meetup_id: str, user: User, services: Svc):
    return meetup_out(await services.sales.cancel_meetup(user.id, meetup_id))


@router.post(
    "/meetups/{meetup_id}/check-in", response_model=MeetupOut, dependencies=[Idempotent],
    summary="Registrar chegada no encontro (\"Cheguei\")",
    description="Comprador ou vendedor, com o encontro confirmado e dentro da janela de "
    "tolerância. A hora gravada é a do servidor; repetir não a altera.",
)
async def check_in(
    meetup_id: str, user: User, services: Svc, body: CheckInIn | None = None
):
    meetup = await services.sales.check_in(
        user.id, meetup_id, checked_in_at=body.checked_in_at if body else None
    )
    return meetup_out(meetup)


@router.post(
    "/meetups/{meetup_id}/route", response_model=RouteOut,
    summary="Rota até o local do encontro",
    description="Google Routes API chamada só pelo servidor (ADR-26): a chave não vai ao app. "
    "Só com o encontro pendente ou confirmado (409 `MEETUP_NOT_ACTIVE`); só comprador e "
    "vendedor. 503 `ROUTES_UNAVAILABLE` sem chave ou com o Google fora do ar.",
)
async def meetup_route(meetup_id: str, body: RouteIn, request: Request, user: User, services: Svc):
    meetup = await services.sales.get_meetup(user.id, meetup_id)
    if meetup.status not in ACTIVE_MEETUP:
        raise ProblemError(409, "MEETUP_NOT_ACTIVE", "O encontro não está mais ativo.")
    point = next((p for p in SAFE_POINTS if p.id == meetup.safe_point_id), None)
    destination = (point.route_destination if point else "") or meetup.place_address
    route = await request.app.state.routes.compute(
        body.origin_lat, body.origin_lng, destination, body.mode
    )
    return RouteOut(
        distance_meters=route.distance_meters, duration_seconds=route.duration_seconds,
        mode=route.mode, polyline=[PointOut(**p) for p in route.polyline],
        steps=[RouteStepOut(instruction=s.instruction, distance_meters=s.distance_meters)
               for s in route.steps],
    )


@router.post(
    "/orders/{order_id}/qr-code", status_code=201, response_model=QrCodeOut,
    summary="Gerar QR Code da entrega (comprador)",
    description="Antes da janela do encontro, cada chamada revoga o código anterior; com a "
    "janela aberta, devolve o mesmo código.",
)
async def generate_qr(order_id: str, user: User, services: Svc) -> QrCodeOut:
    code = await services.sales.generate_qr(user.id, order_id)
    return QrCodeOut(
        payload=code.payload, manual_code=code.manual_code, key_id=services.meetups.signer.key_id,
        jti=code.jti, valid_from=code.valid_from, valid_until=code.valid_until,
    )


@router.get(
    "/qr/public-key", response_model=PublicKeyOut,
    summary="Chave pública para validar o QR offline",
)
async def qr_public_key(request: Request) -> PublicKeyOut:
    signer = request.app.state.services.meetups.signer
    return PublicKeyOut(key_id=signer.key_id, public_key=signer.public_key_base64)


@router.post(
    "/orders/{order_id}/delivery-confirmation", response_model=DeliveryOut,
    summary="Confirmar entrega pela leitura do QR (vendedor)", dependencies=[Idempotent],
    description="Inicia os 7 dias de custódia com o relógio do servidor (ADR-03, ADR-23).",
)
async def confirm_delivery(order_id: str, body: DeliveryIn, user: User, services: Svc):
    view = await services.sales.confirm_delivery(
        user.id, order_id, qr_payload=body.qr_payload, manual_code=body.manual_code,
        scanned_at=body.scanned_at,
    )
    order = view.order
    return DeliveryOut(
        order_id=order.id, status=order.status, delivered_at=order.delivered_at,
        custody_releases_at=view.escrow.custody_releases_at,
        cashback_coins=order.cashback_coins,
    )
