"""Impacto ESG (tela 050). ADR-13, ADR-22."""

from typing import Annotated

from fastapi import APIRouter, Query

from app.api.deps import Svc, User
from app.core.schemas import CamelModel

router = APIRouter(prefix="/esg", tags=["esg"])


class SourceOut(CamelModel):
    kg: float
    count: int
    estimated: bool | None = None


class SourcesOut(CamelModel):
    sales: SourceOut
    donations: SourceOut
    ecopoint: SourceOut


class MonthOut(CamelModel):
    month: str
    kg: float


class EsgMeOut(CamelModel):
    period: str
    total_kg: float
    delta_kg: float
    current_month: str
    region_percentile: int | None = None
    co2_kg: float
    minerals_g: float
    items: int
    transactions: int
    monthly: list[MonthOut]
    sources: SourcesOut
    methodology_version: str


class FactorOut(CamelModel):
    category: str
    avg_mass_kg: float
    co2_kg: float
    minerals_g: float


class MethodologyOut(CamelModel):
    version: str
    updated_at: str
    summary: str
    factors: list[FactorOut]


@router.get("/me", response_model=EsgMeOut, summary="Meu impacto ESG")
async def esg_me(
    user: User,
    services: Svc,
    period: Annotated[
        str, Query(description="MONTH, QUARTER, YEAR ou ALL; outro valor dá 400 INVALID_PERIOD")
    ] = "YEAR",
):
    return EsgMeOut.model_validate(await services.esg.me(user.id, period))


@router.get("/methodology", response_model=MethodologyOut, summary="Metodologia e fatores LCA")
async def methodology(user: User, services: Svc):
    return MethodologyOut.model_validate(await services.esg.methodology())
