"""Endereço aproximado do vendedor (`user_addresses`, RB-06): de onde sai a localização dos
anúncios e a distância na busca.

Só o bairro e uma posição arredondada (cerca de 1 km) ficam guardados; rua, número e
coordenada exata nunca entram aqui.
"""

from typing import Annotated

from fastapi import APIRouter, Request
from pydantic import Field

from app.api.deps import User
from app.core.errors import ProblemError
from app.core.schemas import CamelModel, RequestModel
from app.repositories.listings import ListingRepository, SellerAddress
from app.services.content_moderation import ensure_clean

router = APIRouter(prefix="/me/address", tags=["endereco"])

# Caixa do Brasil: pega coordenada invertida ou digitada errada antes de gravar.
LAT_RANGE = (-34.0, 6.0)
LON_RANGE = (-74.5, -28.0)
PRECISION = 2  # duas casas: cerca de 1 km (RB-06)


class AddressIn(RequestModel):
    neighborhood: str = Field(min_length=2, max_length=120)
    city: str = Field(min_length=2, max_length=100)
    state: Annotated[str, Field(pattern=r"^[A-Za-z]{2}$", description="UF, ex.: PR")]
    latitude: float = Field(ge=-90, le=90)
    longitude: float = Field(ge=-180, le=180)


class AddressOut(CamelModel):
    neighborhood: str | None
    city: str
    state: str
    latitude: float = Field(description="Arredondada para cerca de 1 km")
    longitude: float = Field(description="Arredondada para cerca de 1 km")


def _out(address: SellerAddress) -> AddressOut:
    return AddressOut(
        neighborhood=address.neighborhood, city=address.city, state=address.state,
        latitude=round(address.latitude, PRECISION), longitude=round(address.longitude, PRECISION),
    )


def _repository(request: Request) -> ListingRepository:
    return request.app.state.listings


@router.get("", response_model=AddressOut, summary="Meu endereço aproximado")
async def get_address(request: Request, user: User):
    address = await _repository(request).address_of(user.id)
    if address is None:
        raise ProblemError(
            404, "NOT_FOUND", "Você ainda não cadastrou o bairro onde faz a retirada."
        )
    return _out(address)


@router.put(
    "", response_model=AddressOut, summary="Cadastra ou troca o meu endereço aproximado",
    description="Só o bairro, a cidade, a UF e uma posição aproximada (duas casas decimais, "
    "cerca de 1 km). É daqui que vem a localização dos seus anúncios; sem ele, "
    "`POST /offers` responde `422 ADDRESS_REQUIRED`.",
)
async def put_address(body: AddressIn, request: Request, user: User):
    if not (LAT_RANGE[0] <= body.latitude <= LAT_RANGE[1]
            and LON_RANGE[0] <= body.longitude <= LON_RANGE[1]):
        raise ProblemError(
            422, "VALIDATION_ERROR", "A posição não está no Brasil.",
            errors=[{"field": "latitude", "message": "Posição fora do Brasil"}],
        )
    ensure_clean(body.neighborhood, "neighborhood", user.id)
    ensure_clean(body.city, "city", user.id)
    address = SellerAddress(
        neighborhood=body.neighborhood, city=body.city, state=body.state.upper(),
        latitude=round(body.latitude, PRECISION), longitude=round(body.longitude, PRECISION),
    )
    saved = await _repository(request).set_address(user.id, user.email, address)
    return _out(saved)
