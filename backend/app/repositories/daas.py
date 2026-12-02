"""Repositório do DaaS (ADR-04, ADR-08, ADR-16): agregados com k >= 30 e >= 3 vendedores."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from typing import Protocol

import asyncpg

from app.services.base import utc_now

MIN_K = 30
MIN_SELLERS = 3


@dataclass(frozen=True)
class DaasIndicator:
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


@dataclass(frozen=True)
class DaasSyncSummary:
    reference_month: str
    synced_slices: int
    suppressed_slices: int
    segregated_project: bool
    executed_at: datetime


class DaasRepository(Protocol):
    @property
    def is_segregated(self) -> bool: ...

    async def list_indicators(
        self,
        *,
        category: str | None = None,
        macro_region: str | None = None,
        reference_month: str | None = None,
        min_k: int = MIN_K,
    ) -> list[DaasIndicator]: ...

    async def sync_month(self, reference_month: str) -> DaasSyncSummary: ...


class InMemoryDaasRepository:
    """Para testes e desenvolvimento sem banco: impõe k >= 30 e >= 3 vendedores em memória."""

    def __init__(self, *, segregated: bool = False) -> None:
        self._segregated = segregated
        self._items: dict[tuple[str, str, str, str, str], DaasIndicator] = {}
        self.pending_sync_candidates: list[DaasIndicator] = []

    @property
    def is_segregated(self) -> bool:
        return self._segregated

    def seed(self, item: DaasIndicator) -> bool:
        if item.sample_k < MIN_K or item.distinct_sellers < MIN_SELLERS:
            return False
        key = (
            item.category_slug,
            item.aggregation_level,
            item.subject_key,
            item.macro_region,
            item.reference_month,
        )
        self._items[key] = item
        return True

    async def list_indicators(
        self,
        *,
        category: str | None = None,
        macro_region: str | None = None,
        reference_month: str | None = None,
        min_k: int = MIN_K,
    ) -> list[DaasIndicator]:
        effective_k = max(min_k, MIN_K)
        items = [
            i
            for i in self._items.values()
            if i.sample_k >= effective_k and i.distinct_sellers >= MIN_SELLERS
        ]
        if category:
            cat = category.strip().lower()
            items = [i for i in items if i.category_slug.lower() == cat]
        if macro_region:
            reg = macro_region.strip().upper()
            items = [i for i in items if i.macro_region.upper() == reg]
        if reference_month:
            items = [i for i in items if i.reference_month == reference_month]
        items.sort(key=lambda i: (i.reference_month, i.sample_k), reverse=True)
        return items

    async def sync_month(self, reference_month: str) -> DaasSyncSummary:
        synced = 0
        suppressed = 0
        for item in self.pending_sync_candidates:
            if item.reference_month != reference_month:
                continue
            if item.sample_k >= MIN_K and item.distinct_sellers >= MIN_SELLERS:
                self.seed(item)
                synced += 1
            else:
                suppressed += 1
        return DaasSyncSummary(
            reference_month=reference_month,
            synced_slices=synced,
            suppressed_slices=suppressed,
            segregated_project=self._segregated,
            executed_at=utc_now(),
        )


class PostgresDaasRepository:
    """Agrega no Core (`core_pool`) e grava/consulta no Projeto 2 segregado (`daas_pool`)."""

    def __init__(
        self,
        core_pool: asyncpg.Pool,
        daas_pool: asyncpg.Pool | None = None,
    ) -> None:
        self.core_pool = core_pool
        self.daas_pool = daas_pool

    @property
    def is_segregated(self) -> bool:
        return self.daas_pool is not None

    @property
    def _target(self) -> asyncpg.Pool:
        return self.daas_pool or self.core_pool

    async def list_indicators(
        self,
        *,
        category: str | None = None,
        macro_region: str | None = None,
        reference_month: str | None = None,
        min_k: int = MIN_K,
    ) -> list[DaasIndicator]:
        effective_k = max(min_k, MIN_K)
        clauses = ["sample_k >= $1", "distinct_sellers >= $2"]
        params: list[object] = [effective_k, MIN_SELLERS]

        if category:
            params.append(category.strip().lower())
            clauses.append(f"LOWER(category_slug) = ${len(params)}")
        if macro_region:
            params.append(macro_region.strip().upper())
            clauses.append(f"UPPER(macro_region) = ${len(params)}")
        if reference_month:
            params.append(reference_month.strip())
            clauses.append(f"reference_month = ${len(params)}")

        where = " AND ".join(clauses)
        rows = await self._target.fetch(
            f"""
            SELECT category_slug, aggregation_level, subject_key, macro_region,
                   reference_month, sample_k, distinct_sellers, avg_price_cents,
                   median_price_cents, reuse_rate_pct::float8 AS reuse_rate_pct,
                   is_synthetic_demo, synced_at
              FROM daas.market_indicators
             WHERE {where}
             ORDER BY reference_month DESC, sample_k DESC
             LIMIT 200
            """,
            *params,
        )
        return [
            DaasIndicator(
                category_slug=r["category_slug"],
                aggregation_level=r["aggregation_level"],
                subject_key=r["subject_key"],
                macro_region=r["macro_region"],
                reference_month=r["reference_month"],
                sample_k=int(r["sample_k"]),
                distinct_sellers=int(r["distinct_sellers"]),
                avg_price_cents=int(r["avg_price_cents"]),
                median_price_cents=int(r["median_price_cents"]),
                reuse_rate_pct=float(r["reuse_rate_pct"]),
                is_synthetic_demo=bool(r["is_synthetic_demo"]),
                synced_at=r["synced_at"],
            )
            for r in rows
        ]

    async def sync_month(self, reference_month: str) -> DaasSyncSummary:
        suppressed_row = await self.core_pool.fetchval(
            """
            SELECT COUNT(*) FROM (
                SELECT cat.slug
                  FROM escrow.orders ord
                  JOIN public.offers off ON off.id = ord.offer_id
                  JOIN public.hardware_categories cat ON cat.id = off.category_id
                 WHERE ord.status = 'COMPLETED'
                   AND to_char(ord.created_at, 'YYYY-MM') = $1
                 GROUP BY cat.slug
                HAVING COUNT(DISTINCT ord.id) < $2 OR COUNT(DISTINCT ord.seller_id) < $3
            ) sub
            """,
            reference_month,
            MIN_K,
            MIN_SELLERS,
        )
        valid_rows = await self.core_pool.fetch(
            """
            SELECT cat.slug AS category_slug,
                   COUNT(DISTINCT ord.id)::INT AS sample_k,
                   COUNT(DISTINCT ord.seller_id)::INT AS distinct_sellers,
                   AVG(ord.amount_cents)::BIGINT AS avg_price_cents,
                   PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY ord.amount_cents)::BIGINT
                       AS median_price_cents
              FROM escrow.orders ord
              JOIN public.offers off ON off.id = ord.offer_id
              JOIN public.hardware_categories cat ON cat.id = off.category_id
             WHERE ord.status = 'COMPLETED'
               AND to_char(ord.created_at, 'YYYY-MM') = $1
             GROUP BY cat.slug
            HAVING COUNT(DISTINCT ord.id) >= $2 AND COUNT(DISTINCT ord.seller_id) >= $3
            """,
            reference_month,
            MIN_K,
            MIN_SELLERS,
        )
        for r in valid_rows:
            await self._target.execute(
                """
                INSERT INTO daas.market_indicators (
                    category_slug, aggregation_level, subject_key, macro_region,
                    reference_month, sample_k, distinct_sellers, avg_price_cents,
                    median_price_cents, reuse_rate_pct, is_synthetic_demo, synced_at
                ) VALUES ($1, 'CATEGORY', $2, 'BRASIL_CONSOLIDADO', $3, $4, $5, $6, $7, 100.00, FALSE, NOW())
                ON CONFLICT (category_slug, aggregation_level, subject_key, macro_region, reference_month)
                DO UPDATE SET
                    sample_k = EXCLUDED.sample_k,
                    distinct_sellers = EXCLUDED.distinct_sellers,
                    avg_price_cents = EXCLUDED.avg_price_cents,
                    median_price_cents = EXCLUDED.median_price_cents,
                    synced_at = NOW()
                """,
                r["category_slug"],
                f"CAT-{r['category_slug'].upper()}",
                reference_month,
                int(r["sample_k"]),
                int(r["distinct_sellers"]),
                int(r["avg_price_cents"]),
                int(r["median_price_cents"]),
            )
        return DaasSyncSummary(
            reference_month=reference_month,
            synced_slices=len(valid_rows),
            suppressed_slices=int(suppressed_row or 0),
            segregated_project=self.is_segregated,
            executed_at=utc_now(),
        )
