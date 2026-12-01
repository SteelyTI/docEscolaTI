"""Impacto ESG (tela 050) e pedidos de ONG (tela 051).

ESG e ecopontos leem `repositories/esg.py`; pedidos e doações de ONG, `repositories/ong.py`
(memória sem `DATABASE_URL`, Postgres com ele). Doação só conta no ESG quando a entrega for
confirmada, e o descarte em ecoponto não tem registro: por isso essas origens ficam zeradas.
"""

from datetime import UTC, date, datetime
from typing import Any

from app.core.errors import ProblemError
from app.repositories.esg import (
    CATEGORY_LABELS,
    Ecoponto,
    EsgRepository,
    InMemoryEsgRepository,
    slug_of_title,
)
from app.repositories.ong import (
    DONATABLE,
    InMemoryOngRepository,
    OfferRef,
    OngDonation,
    OngRepository,
    OngRequest,
    canonical_category,
)
from app.services.base import Context
from app.services.content_moderation import ensure_clean

PERIODS = ("MONTH", "QUARTER", "YEAR", "ALL")
_MONTHS = {"MONTH": 1, "QUARTER": 3, "YEAR": 12}

METHODOLOGY_SUMMARY = (
    "Cada peça reaproveitada evita o descarte da massa média da categoria. CO₂ e minerais "
    "vêm de fatores de ciclo de vida (LCA) por categoria. Descarte em ecoponto usa a média "
    "da categoria quando o peso não é informado."
)


def category_of(title: str) -> str | None:
    """Nome da categoria (em português) pelo título do anúncio; `None` se não reconhece."""
    slug = slug_of_title(title)
    return CATEGORY_LABELS[slug] if slug else None


def _month(d: date | datetime) -> str:
    return f"{d.year:04d}-{d.month:02d}"


def _shift(month: str, delta: int) -> str:
    year, mon = int(month[:4]), int(month[5:])
    index = year * 12 + (mon - 1) + delta
    return f"{index // 12:04d}-{index % 12 + 1:02d}"


class EsgService:
    def __init__(self, ctx: Context, repository: EsgRepository | None = None) -> None:
        self.ctx = ctx
        self.repository: EsgRepository = repository or InMemoryEsgRepository(ctx.store)

    async def methodology(self) -> dict[str, Any]:
        factors = await self.repository.factors()
        version = max((f.version for f in factors), default="")
        updated = max((f.effective_from for f in factors), default=None)
        return {
            "version": version,
            "updated_at": updated.date().isoformat() if updated else "",
            "summary": METHODOLOGY_SUMMARY,
            "factors": factors,
        }

    async def ecopontos(self, city: str | None, state: str | None) -> list[Ecoponto]:
        return await self.repository.ecopontos(city, state)

    async def me(self, user_id: str, period: str) -> dict[str, Any]:
        if period not in PERIODS:
            raise ProblemError(400, "INVALID_PERIOD", "Use MONTH, QUARTER, YEAR ou ALL.")
        factors = {f.slug: f for f in await self.repository.factors()}
        all_sales = [
            (_month(s.at.astimezone(UTC)), factors[s.slug])
            for s in await self.repository.sales_of(user_id)
            if s.slug in factors  # categoria sem fator não entra na conta
        ]
        current = _month(self.ctx.now().astimezone(UTC))
        if period in _MONTHS:
            first = _shift(current, 1 - _MONTHS[period])
            sales = [s for s in all_sales if first <= s[0] <= current]
        else:
            sales = all_sales
            first = min((m for m, _ in sales), default=current)

        per_month: dict[str, float] = {}
        for month, factor in sales:
            per_month[month] = per_month.get(month, 0.0) + factor.avg_mass_kg
        months: list[str] = []
        cursor = first
        while sales and cursor <= current:
            months.append(cursor)
            cursor = _shift(cursor, 1)

        total = round(sum(f.avg_mass_kg for _, f in sales), 3)
        this = sum(f.avg_mass_kg for m, f in all_sales if m == current)
        prev = sum(f.avg_mass_kg for m, f in all_sales if m == _shift(current, -1))
        return {
            "period": period,
            "total_kg": total,
            "delta_kg": round(this - prev, 3),
            "current_month": current,
            "region_percentile": None,  # sem base regional ainda (k-anonimato, ADR-04)
            "co2_kg": round(sum(f.co2_kg for _, f in sales), 2),
            "minerals_g": round(sum(f.minerals_g for _, f in sales), 2),
            "items": len(sales),
            "transactions": len(sales),
            "monthly": [{"month": m, "kg": round(per_month.get(m, 0.0), 3)} for m in months],
            "sources": {
                "sales": {"kg": total, "count": len(sales)},
                "donations": {"kg": 0, "count": 0},
                "ecopoint": {"kg": 0, "count": 0, "estimated": True},
            },
            "methodology_version": max((f.version for f in factors.values()), default=""),
        }


class OngService:
    def __init__(self, ctx: Context, repository: OngRepository | None = None) -> None:
        self.ctx = ctx
        self.repository: OngRepository = repository or InMemoryOngRepository(
            ctx.store, ctx.now().date()
        )

    def today(self) -> date:
        return self.ctx.now().astimezone(UTC).date()

    async def list_open(self) -> list[OngRequest]:
        return await self.repository.list_open(self.today())

    async def get(self, request_id: str) -> OngRequest:
        found = await self.repository.get(request_id)
        if found is None:
            raise ProblemError(404, "REQUEST_NOT_FOUND", "Esse pedido saiu do mural.")
        return found

    async def compatible_items(self, request: OngRequest, user_id: str) -> list[OfferRef]:
        return [o for o in await self.repository.my_offers(user_id) if request.wants(o.slug)]

    async def confirm_delivery(self, donation_id: str, user_id: str, key: str) -> int:
        """Só a ONG destinatária verificada ou um moderador/admin confirmam; nunca o doador.

        O ecoponto não confirma: não tem conta no Steely. A função do banco confia no
        `p_confirmed_by` que recebe, então a checagem é feita aqui.
        """
        role = await self.repository.who_may_confirm(donation_id, user_id)
        if role == "DONOR":
            raise ProblemError(
                403, "FORBIDDEN", "Quem doou não pode confirmar a própria entrega."
            )
        if role == "NONE":
            raise ProblemError(
                403, "FORBIDDEN",
                "Só a ONG destinatária ou a moderação podem confirmar a entrega.",
            )
        return await self.repository.confirm_delivery(donation_id, user_id, key)

    async def donate(
        self, request_id: str, user_id: str, offer_id: str, message: str | None, key: str
    ) -> OngDonation:
        request = await self.get(request_id)
        if not request.accepts(self.today()):
            raise ProblemError(
                409, "REQUEST_FULFILLED",
                "Essa ONG já recebeu tudo o que pediu. Veja outros pedidos no mural.",
            )
        offer = await self.repository.get_offer(offer_id)
        if offer is None or offer.seller_id != user_id:  # não revela anúncio de outra pessoa
            raise ProblemError(404, "OFFER_NOT_FOUND", "Anúncio não encontrado.")
        if offer.status not in DONATABLE or offer.taken:
            raise ProblemError(
                409, "ITEM_NOT_AVAILABLE", "Esse item já foi doado, vendido ou removido."
            )
        if not request.wants(offer.slug):
            raise ProblemError(
                422, "ITEM_NOT_COMPATIBLE",
                "Essa ONG pediu " + ", ".join(canonical_category(c) for c in request.categories)
                + ".",
            )
        ensure_clean(message, "message", user_id)
        now = self.ctx.now()
        return await self.repository.create_donation(
            request, offer, user_id, message or None, key, now, self.today()
        )
