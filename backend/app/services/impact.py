"""Impacto ESG (tela 050) e pedidos de ONG (tela 051).

ESG e ecopontos leem o repositório (memória ou Postgres, ver `repositories/esg.py`). Os pedidos
de ONG e as doações ainda ficam em memória: o banco não tem tabela de pedidos nem a coluna
`request_id` em `public.ong_donations` (migration 0005). Doação só conta no ESG quando a entrega
for confirmada por QR, o que ainda não existe para ONG, e o descarte em ecoponto não tem
registro: por isso essas origens ficam zeradas.
"""

from dataclasses import dataclass
from datetime import UTC, date, datetime
from typing import Any

from app.core.errors import ProblemError
from app.domain.models import Offer, OfferStatus
from app.repositories.esg import (
    CATEGORY_LABELS,
    Ecoponto,
    EsgRepository,
    InMemoryEsgRepository,
    slug_of_title,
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


@dataclass
class OngRequest:
    id: str
    seq: int
    ong: dict[str, Any]
    title: str
    categories: list[str]
    requirement: str
    received: int
    goal: int
    open_until: str
    days_on_board: int
    status: str = "ABERTO"


@dataclass
class OngDonation:
    id: str
    request_id: str
    offer_id: str
    donor_id: str
    message: str | None
    created_at: datetime
    status: str = "AGUARDANDO_ENTREGA"
    coins_earned: int = 15


def _seed_requests() -> dict[str, OngRequest]:
    def ong(id_: str, name: str, km: float) -> dict[str, Any]:
        return {"id": id_, "name": name, "verified": True, "distance_km": km}

    rows = [
        OngRequest("r1", 3, ong("o1", "Instituto Bits do Bem", 4.2),
                   "Computadores para o laboratório de robótica",
                   ["Placa de vídeo", "Memória RAM"], "Mín. 2 GB", 3, 8, "2027-01-15", 60),
        OngRequest("r2", 2, ong("o2", "Escola Comunitária Nova Era", 6.8),
                   "Montar 4 computadores para a sala de informática",
                   ["Processador", "Placa-mãe", "Fonte"], "Funcionando", 5, 12, "2027-02-10", 60),
        OngRequest("r3", 1, ong("o3", "Associação Recomeço Digital", 9.1),
                   "Gabinetes para cursos de manutenção",
                   ["Gabinete"], "Pode ter defeito", 1, 5, "2026-12-20", 30),
    ]
    return {r.id: r for r in rows}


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
    def __init__(self, ctx: Context) -> None:
        self.ctx = ctx
        self.requests = _seed_requests()
        self.donations: dict[str, OngDonation] = {}
        self._donated: set[str] = set()

    def list_open(self) -> list[OngRequest]:
        return [r for r in self.requests.values() if r.status == "ABERTO"]

    def get(self, request_id: str) -> OngRequest:
        found = self.requests.get(request_id)
        if found is None:
            raise ProblemError(404, "REQUEST_NOT_FOUND", "Esse pedido saiu do mural.")
        return found

    @staticmethod
    def _compatible(request: OngRequest, offer: Offer) -> bool:
        return category_of(offer.title) in request.categories

    def _available(self, offer: Offer) -> bool:
        return offer.status in (OfferStatus.ATIVA, OfferStatus.PAUSADA) and (
            offer.id not in self._donated
        )

    def compatible_items(self, request: OngRequest, user_id: str) -> list[Offer]:
        return [
            o for o in self.ctx.store.offers.values()
            if o.seller_id == user_id and self._available(o) and self._compatible(request, o)
        ]

    def donate(
        self, request_id: str, user_id: str, offer_id: str, message: str | None
    ) -> OngDonation:
        request = self.get(request_id)
        if request.status != "ABERTO" or request.received >= request.goal:
            raise ProblemError(
                409, "REQUEST_FULFILLED",
                "Essa ONG já recebeu tudo o que pediu. Veja outros pedidos no mural.",
            )
        offer = self.ctx.store.offers.get(offer_id)
        if offer is None or offer.seller_id != user_id:  # não revela anúncio de outra pessoa
            raise ProblemError(404, "OFFER_NOT_FOUND", "Anúncio não encontrado.")
        if not self._available(offer):
            raise ProblemError(
                409, "ITEM_NOT_AVAILABLE", "Esse item já foi doado, vendido ou removido."
            )
        if not self._compatible(request, offer):
            raise ProblemError(
                422, "ITEM_NOT_COMPATIBLE",
                "Essa ONG pediu " + ", ".join(request.categories) + ".",
            )
        ensure_clean(message, "message", user_id)

        store = self.ctx.store
        donation = OngDonation(
            id=store.new_id(), request_id=request.id, offer_id=offer.id, donor_id=user_id,
            message=message or None, created_at=self.ctx.now(),
        )
        self.donations[donation.id] = donation
        self._donated.add(offer.id)
        request.received += 1
        return donation
