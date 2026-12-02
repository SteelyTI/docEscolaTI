"""Rotas de DaaS (Data as a Service) e sincronização segregada (ADR-04, ADR-08, ADR-16)."""

import secrets
from datetime import datetime

from fastapi import APIRouter, Header, Query, Request
from pydantic import Field

from app.core.errors import ProblemError
from app.core.schemas import CamelModel, RequestModel
from app.repositories.daas import MIN_K, MIN_SELLERS, DaasIndicator, DaasRepository
from app.services.base import utc_now

router = APIRouter(tags=["daas"])


class DaasIndicatorOut(CamelModel):
    category_slug: str
    aggregation_level: str
    subject_key: str
    macro_region: str
    reference_month: str
    sample_k: int
    distinct_sellers: int
    avg_price_cents: int
    median_price_cents: int
    reuse_rate_pct: float
    is_synthetic_demo: bool
    synced_at: datetime


class DaasMetaOut(CamelModel):
    min_k: int
    min_sellers: int
    segregated_project: bool
    total: int
    notice: str | None = None


class DaasReportsOut(CamelModel):
    data: list[DaasIndicatorOut]
    meta: DaasMetaOut


class SyncDaasIn(RequestModel):
    reference_month: str | None = Field(default=None, pattern=r"^\d{4}-\d{2}$")


class SyncDaasOut(CamelModel):
    status: str
    reference_month: str
    synced_slices: int
    suppressed_slices: int
    segregated_project: bool
    executed_at: datetime


def _repo(request: Request) -> DaasRepository:
    return request.app.state.daas


def _out(item: DaasIndicator) -> DaasIndicatorOut:
    return DaasIndicatorOut(
        category_slug=item.category_slug,
        aggregation_level=item.aggregation_level,
        subject_key=item.subject_key,
        macro_region=item.macro_region,
        reference_month=item.reference_month,
        sample_k=item.sample_k,
        distinct_sellers=item.distinct_sellers,
        avg_price_cents=item.avg_price_cents,
        median_price_cents=item.median_price_cents,
        reuse_rate_pct=item.reuse_rate_pct,
        is_synthetic_demo=item.is_synthetic_demo,
        synced_at=item.synced_at,
    )


async def _list_reports(
    request: Request,
    category: str | None,
    macro_region: str | None,
    reference_month: str | None,
    min_k: int,
) -> DaasReportsOut:
    repo = _repo(request)
    items = await repo.list_indicators(
        category=category,
        macro_region=macro_region,
        reference_month=reference_month,
        min_k=min_k,
    )
    notice = (
        "Volume insuficiente para o recorte (exige k >= 30 transações e >= 3 vendedores distintos)."
        if not items
        else None
    )
    return DaasReportsOut(
        data=[_out(i) for i in items],
        meta=DaasMetaOut(
            min_k=min_k,
            min_sellers=MIN_SELLERS,
            segregated_project=repo.is_segregated,
            total=len(items),
            notice=notice,
        ),
    )


@router.get(
    "/daas/reports",
    response_model=DaasReportsOut,
    summary="Relatórios de inteligência de mercado com k-anonimato (ADR-04)",
)
async def list_daas_reports(
    request: Request,
    category: str | None = Query(default=None),
    macro_region: str | None = Query(default=None, alias="macroRegion"),
    reference_month: str | None = Query(default=None, alias="referenceMonth"),
    min_k: int = Query(default=MIN_K, ge=MIN_K, alias="minK"),
) -> DaasReportsOut:
    return await _list_reports(request, category, macro_region, reference_month, min_k)


@router.get(
    "/daas/relatorios",
    response_model=DaasReportsOut,
    summary="Alias em português dos relatórios DaaS (ADR-04)",
)
async def list_daas_reports_pt(
    request: Request,
    category: str | None = Query(default=None),
    macro_region: str | None = Query(default=None, alias="macroRegion"),
    reference_month: str | None = Query(default=None, alias="referenceMonth"),
    min_k: int = Query(default=MIN_K, ge=MIN_K, alias="minK"),
) -> DaasReportsOut:
    return await _list_reports(request, category, macro_region, reference_month, min_k)


@router.post(
    "/internal/jobs/sync-daas",
    response_model=SyncDaasOut,
    summary="Job de sincronização do DaaS com k >= 30 e >= 3 vendedores (ADR-04 / ADR-16)",
)
async def sync_daas_job(
    request: Request,
    body: SyncDaasIn | None = None,
    x_internal_token: str | None = Header(default=None, alias="X-Internal-Token"),
) -> SyncDaasOut:
    expected = request.app.state.settings.internal_job_token.strip()
    if not expected:
        raise ProblemError(
            503,
            "SERVICE_UNAVAILABLE",
            "Token interno de sincronização DaaS (INTERNAL_JOB_TOKEN) não configurado.",
        )
    if not x_internal_token or not secrets.compare_digest(x_internal_token, expected):
        raise ProblemError(401, "UNAUTHORIZED", "Token interno inválido.")

    month = (body.reference_month if body and body.reference_month else None) or utc_now().strftime(
        "%Y-%m"
    )
    summary = await _repo(request).sync_month(month)
    return SyncDaasOut(
        status="SUCCESS",
        reference_month=summary.reference_month,
        synced_slices=summary.synced_slices,
        suppressed_slices=summary.suppressed_slices,
        segregated_project=summary.segregated_project,
        executed_at=summary.executed_at,
    )
