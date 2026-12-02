"""Fatores LCA, vendas para o ESG e ecopontos: em memória ou no Postgres.

Tabelas: `public.esg_lca_factors`, `public.ecopontos` (migration 0005), `escrow.orders`,
`public.offers` e `public.hardware_categories`. Só leitura.
"""

import re
import uuid
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Protocol

import asyncpg

from app.domain.models import OrderStatus
from app.domain.store import MemoryStore

# Nome em português de cada `category_slug` da tabela de fatores (a tabela só guarda o slug).
CATEGORY_LABELS = {
    "gpu": "Placa de vídeo",
    "motherboard": "Placa-mãe",
    "ram": "Memória RAM",
    "cpu": "Processador",
    "psu": "Fonte",
    "cpu_cooler": "Cooler de CPU",
    "storage": "Armazenamento",
    "case_chassis": "Gabinete",
}
LABEL_TO_SLUG = {v: k for k, v in CATEGORY_LABELS.items()}

# Sem banco não há categoria no anúncio: ela vem de palavras do título.
_TITLE_PATTERNS = {
    "gpu": r"placa de v[ií]deo|\bgpu\b|\brtx\b|\bgtx\b|\bradeon\b",
    "motherboard": r"placa[- ]m[aã]e|motherboard",
    "ram": r"mem[oó]ria|\bram\b|\bddr[345]\b",
    "cpu": r"processador|\bcpu\b|\bryzen\b|\bcore i[3579]\b",
    "psu": r"\bfonte\b|\bpsu\b",
    "cpu_cooler": r"cooler|water ?cooler",
    "storage": r"armazenamento|\bssd\b|\bhd\b|\bnvme\b",
    "case_chassis": r"gabinete",
}
_TITLE_RES = {slug: re.compile(p, re.IGNORECASE) for slug, p in _TITLE_PATTERNS.items()}


def slug_of_title(title: str) -> str | None:
    return next((s for s, rx in _TITLE_RES.items() if rx.search(title)), None)


@dataclass(frozen=True)
class LcaFactor:
    slug: str
    avg_mass_kg: float
    co2_kg: float
    minerals_g: float
    version: str
    effective_from: datetime

    @property
    def category(self) -> str:
        return CATEGORY_LABELS.get(self.slug, self.slug)


@dataclass(frozen=True)
class Sale:
    at: datetime
    slug: str


@dataclass(frozen=True)
class Ecoponto:
    id: str
    name: str
    responsible_entity: str
    accepted_materials: list[str]
    address: str
    city: str
    state: str
    latitude: float
    longitude: float
    opening_hours: str | None
    contact_info: str | None
    ecoponto_type: str = "ECOPONTO"
    mail_in: bool = False
    preparation: list[str] = field(default_factory=list)


class EsgRepository(Protocol):
    async def factors(self) -> list[LcaFactor]: ...

    async def sales_of(self, user_id: str) -> list[Sale]:
        """Vendas entregues (em custódia ou concluídas) em que a pessoa é a vendedora."""

    async def ecopontos(self, city: str | None, state: str | None) -> list[Ecoponto]: ...


_SEED_AT = datetime(2026, 1, 1, tzinfo=UTC)
# Mesmos valores do seed da migration 0005.
_SEED = (
    ("gpu", 1.250, 42.50, 185.00), ("motherboard", 0.950, 31.20, 310.00),
    ("ram", 0.045, 4.80, 22.50), ("cpu", 0.035, 18.40, 48.00),
    ("psu", 1.850, 24.60, 45.00), ("cpu_cooler", 0.720, 8.50, 12.00),
    ("storage", 0.080, 9.60, 34.00), ("case_chassis", 6.200, 16.80, 5.00),
)
_SEED_ECOPONTOS = (
    Ecoponto("eco-mga-01", "Ecoponto Central Maringá - ReciclaTech",
             "Associação Maringaense de Reciclagem Eletrônica",
             ["PLACA_MAE", "GPU", "FONTE", "GABINETE", "CABOS"], "Av. Colombo, 5790 - Zona 7",
             "Maringá", "PR", -23.4075, -51.9389, "Seg a Sex: 08h às 18h | Sáb: 08h às 12h",
             "(44) 3011-4000"),
    Ecoponto("eco-mga-02", "Ponto Verde UniCesumar - Bloco de Engenharias",
             "Projeto Steely Circular / UniCesumar",
             ["HARDWARE_COMPLETO", "PERIFERICOS", "MEMORIA_RAM", "PROCESSADORES"],
             "Av. Guedner, 1610 - Jardim Aclimação", "Maringá", "PR", -23.4419, -51.9167,
             "Seg a Sex: 07h às 22h", "esg@steely.com.br"),
    Ecoponto("eco-cwb-01", "Recicla Curitiba - Polo Tecnológico",
             "Instituto Paranaense de Reciclagem Sustentável", ["TODOS_COMPONENTES"],
             "Rua Marechal Deodoro, 630 - Centro", "Curitiba", "PR", -25.4284, -49.2733,
             "Seg a Sex: 09h às 17h", "(41) 3221-5000"),
)


def _filter_ecopontos(items, city: str | None, state: str | None) -> list[Ecoponto]:
    return [
        e for e in items
        if (not city or e.city.lower() == city.lower())
        and (not state or e.state.upper() == state.upper())
    ]


class InMemoryEsgRepository:
    def __init__(self, store: MemoryStore) -> None:
        self.store = store

    async def factors(self) -> list[LcaFactor]:
        return [LcaFactor(s, m, c, g, "v1.0-2026", _SEED_AT) for s, m, c, g in _SEED]

    async def sales_of(self, user_id: str) -> list[Sale]:
        out = []
        for order in self.store.orders.values():
            slug = slug_of_title(order.offer_title)
            if (
                order.seller_id == user_id
                and order.status != OrderStatus.AWAITING_MEETUP
                and slug
            ):
                out.append(Sale(order.delivered_at or order.completed_at or order.created_at, slug))
        return out

    async def ecopontos(self, city: str | None, state: str | None) -> list[Ecoponto]:
        return _filter_ecopontos(_SEED_ECOPONTOS, city, state)


class PostgresEsgRepository:
    def __init__(self, pool: asyncpg.Pool) -> None:
        self.pool = pool

    async def factors(self) -> list[LcaFactor]:
        rows = await self.pool.fetch(
            "SELECT category_slug, avg_mass_kg, co2e_avoided_kg, minerals_preserved_g, version,"
            " effective_from FROM public.esg_lca_factors ORDER BY id"
        )
        return [
            LcaFactor(
                r["category_slug"], float(r["avg_mass_kg"]), float(r["co2e_avoided_kg"]),
                float(r["minerals_preserved_g"]), r["version"], r["effective_from"],
            )
            for r in rows
        ]

    async def sales_of(self, user_id: str) -> list[Sale]:
        try:
            user = uuid.UUID(user_id)
        except ValueError:
            return []
        rows = await self.pool.fetch(
            "SELECT COALESCE(o.delivered_at, o.created_at) AS at, c.slug"
            "  FROM escrow.orders o"
            "  JOIN public.offers f ON f.id = o.offer_id"
            "  JOIN public.hardware_categories c ON c.id = f.category_id"
            " WHERE o.seller_id = $1 AND o.status::text IN ('IN_CUSTODY', 'COMPLETED')",
            user,
        )
        return [Sale(r["at"], r["slug"]) for r in rows]

    async def ecopontos(self, city: str | None, state: str | None) -> list[Ecoponto]:
        rows = await self.pool.fetch(
            "SELECT id, name, responsible_entity, accepted_materials, address, city,"
            " state::text AS state, latitude, longitude, opening_hours, contact_info,"
            " ecoponto_type, mail_in, preparation FROM public.ecopontos WHERE is_active"
            "   AND ($1::text IS NULL OR lower(city) = lower($1))"
            "   AND ($2::text IS NULL OR upper(state::text) = upper($2))"
            " ORDER BY city, name",
            city or None,
            state or None,
        )
        return [
            Ecoponto(
                str(r["id"]), r["name"], r["responsible_entity"], list(r["accepted_materials"]),
                r["address"], r["city"], r["state"], float(r["latitude"]),
                float(r["longitude"]), r["opening_hours"], r["contact_info"], r["ecoponto_type"],
                r["mail_in"], list(r["preparation"]),
            )
            for r in rows
        ]
