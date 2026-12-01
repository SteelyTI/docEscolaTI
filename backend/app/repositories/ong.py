"""Mural de pedidos de ONG (tela 051) e doações de itens: em memória ou no Postgres.

Tabelas (migration 0020): `public.ong_requests` e `public.ong_donations`. A doação nasce
`AGUARDANDO_ENTREGA`; as moedas só entram quando `private.confirmar_doacao_ong` roda.
"""

import json
import secrets
import unicodedata
import uuid
from dataclasses import dataclass
from datetime import date, datetime
from typing import Protocol

import asyncpg

from app.core.errors import ProblemError
from app.domain.models import OfferStatus
from app.domain.store import MemoryStore
from app.repositories.esg import CATEGORY_LABELS, slug_of_title

# Moedas que `confirmar_doacao_ong` credita por padrão na entrega (ECOPONTO_REWARD).
COINS_ON_DELIVERY = 15
DONATABLE = ("ATIVA", "PAUSADA")
_ERRORS = {
    "404 DONATION_NOT_FOUND": (404, "NOT_FOUND", "Doação não encontrada."),
    "409 DONATION_CANCELLED": (409, "CONFLICT", "Essa doação foi cancelada."),
}


def normalize(text: str) -> str:
    """Sem acento e em minúsculas: o banco guarda 'Placa de video', o app mostra 'vídeo'."""
    plain = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode()
    return plain.lower().strip()


_CANONICAL = {normalize(v): v for v in CATEGORY_LABELS.values()}


def canonical_category(name: str) -> str:
    return _CANONICAL.get(normalize(name), name)


def label_of_slug(slug: str) -> str | None:
    return CATEGORY_LABELS.get(slug)


@dataclass
class OngRequest:
    id: str
    seq: int
    ong_id: str
    ong_name: str
    verified: bool
    title: str
    categories: list[str]
    requirement: str
    received: int
    goal: int
    open_until: date
    created_at: datetime
    status: str = "ABERTO"
    pending: int = 0  # doações aguardando entrega, ainda fora de `received`

    def accepts(self, today: date) -> bool:
        return (
            self.status == "ABERTO"
            and self.open_until >= today
            and self.received + self.pending < self.goal
        )

    def wants(self, slug: str) -> bool:
        label = label_of_slug(slug)
        return label is not None and normalize(label) in {
            normalize(c) for c in self.categories
        }


@dataclass
class OfferRef:
    id: str
    seller_id: str
    title: str
    slug: str
    status: str
    taken: bool = False  # já está numa doação que não foi cancelada


@dataclass
class OngDonation:
    id: str
    request_id: str
    offer_id: str
    donor_id: str
    created_at: datetime
    protocol_code: str
    status: str = "AGUARDANDO_ENTREGA"
    coins_earned: int = 0  # o que já foi creditado de verdade


def new_protocol(now: datetime) -> str:
    return f"DON-{now:%Y%m%d}-{secrets.token_hex(3).upper()}"


class OngRepository(Protocol):
    async def list_open(self, today: date) -> list[OngRequest]: ...

    async def get(self, request_id: str) -> OngRequest | None: ...

    async def my_offers(self, user_id: str) -> list[OfferRef]:
        """Anúncios da pessoa que podem ser doados: ativos ou pausados e ainda não doados."""

    async def get_offer(self, offer_id: str) -> OfferRef | None: ...

    async def create_donation(
        self, request: OngRequest, offer: OfferRef, donor_id: str, message: str | None,
        idempotency_key: str, now: datetime, today: date,
    ) -> OngDonation:
        """Grava `AGUARDANDO_ENTREGA`. A mesma chave devolve a doação já gravada."""

    async def who_may_confirm(self, donation_id: str, user_id: str) -> str:
        """Papel de quem quer confirmar a entrega: `DONOR`, `ONG`, `STAFF` ou `NONE`.

        `ONG` é a ONG verificada dona da doação ou do pedido; `STAFF` é moderador ou admin ativo.
        O doador é sempre `DONOR`, mesmo que também seja moderador. 404 se a doação não existe.
        """

    async def confirm_delivery(
        self, donation_id: str, confirmed_by: str, idempotency_key: str
    ) -> int:
        """Confirma a entrega e devolve as moedas creditadas (0 se já estava entregue)."""


class InMemoryOngRepository:
    def __init__(self, store: MemoryStore, today: date) -> None:
        self.store = store
        self.donations: dict[str, OngDonation] = {}
        self._keys: dict[str, str] = {}
        self._requests = {r.id: r for r in _seed(today)}
        # Sem banco não há contas: os testes dizem quem é moderador e quais ONGs são verificadas.
        self.staff: set[str] = set()
        self.verified_ongs: set[str] = set()

    async def list_open(self, today: date) -> list[OngRequest]:
        return [r for r in self._requests.values() if r.status == "ABERTO" and r.open_until >= today]

    async def get(self, request_id: str) -> OngRequest | None:
        return self._requests.get(request_id)

    def _taken(self, offer_id: str) -> bool:
        return any(d.offer_id == offer_id and d.status != "CANCELADA" for d in self.donations.values())

    def _ref(self, offer) -> OfferRef:
        slug = slug_of_title(offer.title) or "other"
        return OfferRef(
            offer.id, offer.seller_id, offer.title, slug, offer.status.value, self._taken(offer.id)
        )

    async def my_offers(self, user_id: str) -> list[OfferRef]:
        refs = [
            self._ref(o) for o in self.store.offers.values()
            if o.seller_id == user_id and o.status in (OfferStatus.ATIVA, OfferStatus.PAUSADA)
        ]
        return [r for r in refs if not r.taken]

    async def get_offer(self, offer_id: str) -> OfferRef | None:
        offer = self.store.offers.get(offer_id)
        return self._ref(offer) if offer else None

    async def create_donation(
        self, request, offer, donor_id, message, idempotency_key, now, today
    ) -> OngDonation:
        scoped = f"{donor_id}:{idempotency_key}"
        if scoped in self._keys:
            return self.donations[self._keys[scoped]]
        donation = OngDonation(
            self.store.new_id(), request.id, offer.id, donor_id, now, new_protocol(now)
        )
        self.donations[donation.id] = donation
        self._keys[scoped] = donation.id
        request.pending += 1
        return donation

    async def who_may_confirm(self, donation_id: str, user_id: str) -> str:
        donation = self.donations.get(donation_id)
        if donation is None:
            raise ProblemError(404, "NOT_FOUND", "Doação não encontrada.")
        if user_id == donation.donor_id:
            return "DONOR"
        if user_id in self.staff:
            return "STAFF"
        if user_id in self.verified_ongs and user_id == self._requests[donation.request_id].ong_id:
            return "ONG"
        return "NONE"

    async def confirm_delivery(self, donation_id, confirmed_by, idempotency_key) -> int:
        donation = self.donations.get(donation_id)
        if donation is None:
            raise ProblemError(404, "NOT_FOUND", "Doação não encontrada.")
        if donation.status != "AGUARDANDO_ENTREGA":
            return 0
        donation.status, donation.coins_earned = "ENTREGUE", COINS_ON_DELIVERY
        request = self._requests[donation.request_id]
        request.pending -= 1
        request.received += 1
        if request.received >= request.goal:
            request.status = "CONCLUIDO"
        return COINS_ON_DELIVERY


def _seed(today: date) -> list[OngRequest]:
    now = datetime.combine(today, datetime.min.time())
    rows = [
        ("r1", "o1", "Instituto Bits do Bem", "Computadores para o laboratório de robótica",
         ["Placa de vídeo", "Memória RAM"], "Mín. 2 GB", 3, 8, date(2027, 1, 15)),
        ("r2", "o2", "Escola Comunitária Nova Era",
         "Montar 4 computadores para a sala de informática",
         ["Processador", "Placa-mãe", "Fonte"], "Funcionando", 5, 12, date(2027, 2, 10)),
        ("r3", "o3", "Associação Recomeço Digital", "Gabinetes para cursos de manutenção",
         ["Gabinete"], "Pode ter defeito", 1, 5, date(2026, 12, 20)),
    ]
    return [
        OngRequest(i, 3 - n, ong, name, True, title, cats, req, rec, goal, until, now)
        for n, (i, ong, name, title, cats, req, rec, goal, until) in enumerate(rows)
    ]


_REQUEST_SQL = """
SELECT r.id, r.ong_user_id, r.ong_name, r.title, r.categories, r.requirement,
       r.goal_quantity, r.received_quantity, r.open_until, r.created_at, r.status,
       COALESCE((SELECT sum(d.quantity) FROM public.ong_donations d
                  WHERE d.request_id = r.id
                    AND d.status IN ('PENDENTE', 'AGUARDANDO_ENTREGA')), 0)::int AS pending,
       EXISTS (SELECT 1 FROM public.verified_organizations v
                WHERE v.user_id = r.ong_user_id AND v.verification_status = 'VERIFIED') AS verified
  FROM public.ong_requests r
"""

_OFFER_SQL = """
SELECT o.id, o.seller_id, o.title, o.status::text AS status, c.slug,
       EXISTS (SELECT 1 FROM public.ong_donations d
                WHERE d.offer_id = o.id AND d.status <> 'CANCELADA') AS taken
  FROM public.offers o JOIN public.hardware_categories c ON c.id = o.category_id
"""


def _uuid_or_none(value: str) -> uuid.UUID | None:
    try:
        return uuid.UUID(value)
    except ValueError:
        return None


def _request(row: asyncpg.Record, seq: int) -> OngRequest:
    return OngRequest(
        id=str(row["id"]), seq=seq,
        ong_id=str(row["ong_user_id"] or row["id"]), ong_name=row["ong_name"],
        verified=row["verified"], title=row["title"], categories=list(row["categories"]),
        requirement=row["requirement"] or "", received=row["received_quantity"],
        goal=row["goal_quantity"], open_until=row["open_until"], created_at=row["created_at"],
        status=row["status"], pending=row["pending"],
    )


def _offer(row: asyncpg.Record) -> OfferRef:
    return OfferRef(
        str(row["id"]), str(row["seller_id"]), row["title"], row["slug"], row["status"],
        row["taken"],
    )


class PostgresOngRepository:
    def __init__(self, pool: asyncpg.Pool) -> None:
        self.pool = pool

    async def list_open(self, today: date) -> list[OngRequest]:
        rows = await self.pool.fetch(
            f"{_REQUEST_SQL} WHERE r.status = 'ABERTO' AND r.open_until >= $1"
            " ORDER BY r.open_until, r.id",
            today,
        )
        # `paginate` anda do maior `seq` para o menor: o que fecha antes vem primeiro.
        return [_request(r, len(rows) - n) for n, r in enumerate(rows)]

    async def get(self, request_id: str) -> OngRequest | None:
        key = _uuid_or_none(request_id)
        if key is None:
            return None
        row = await self.pool.fetchrow(f"{_REQUEST_SQL} WHERE r.id = $1", key)
        return _request(row, 1) if row else None

    async def my_offers(self, user_id: str) -> list[OfferRef]:
        user = _uuid_or_none(user_id)
        if user is None:
            return []
        rows = await self.pool.fetch(
            f"{_OFFER_SQL} WHERE o.seller_id = $1 AND o.status::text = ANY($2::text[])"
            "   AND NOT EXISTS (SELECT 1 FROM public.ong_donations d"
            "                    WHERE d.offer_id = o.id AND d.status <> 'CANCELADA')"
            " ORDER BY o.created_at DESC",
            user,
            list(DONATABLE),
        )
        return [_offer(r) for r in rows]

    async def get_offer(self, offer_id: str) -> OfferRef | None:
        key = _uuid_or_none(offer_id)
        if key is None:
            return None
        row = await self.pool.fetchrow(f"{_OFFER_SQL} WHERE o.id = $1", key)
        return _offer(row) if row else None

    async def create_donation(
        self, request, offer, donor_id, message, idempotency_key, now, today
    ) -> OngDonation:
        donor = uuid.UUID(donor_id)
        scoped = f"{donor_id}:{idempotency_key}"[:128]
        description = offer.title + (f" | Mensagem: {message}" if message else "")
        async with self.pool.acquire() as conn, conn.transaction():
            again = await conn.fetchrow(
                "SELECT id, request_id, offer_id, donor_id, created_at, protocol_code, status"
                "  FROM public.ong_donations WHERE idempotency_key = $1",
                scoped,
            )
            if again:
                return _donation(again)
            # Trava o anúncio e o pedido: duas doações ao mesmo tempo não passam do limite.
            await conn.fetchrow(
                "SELECT 1 FROM public.offers WHERE id = $1 FOR UPDATE", uuid.UUID(offer.id)
            )
            fresh = await conn.fetchrow(
                f"{_REQUEST_SQL} WHERE r.id = $1 FOR UPDATE OF r", uuid.UUID(request.id)
            )
            if fresh is None or not _request(fresh, 1).accepts(today):
                raise ProblemError(
                    409, "REQUEST_FULFILLED",
                    "Essa ONG já recebeu tudo o que pediu. Veja outros pedidos no mural.",
                )
            if await conn.fetchval(
                "SELECT EXISTS (SELECT 1 FROM public.ong_donations"
                " WHERE offer_id = $1 AND status <> 'CANCELADA')",
                uuid.UUID(offer.id),
            ):
                raise ProblemError(
                    409, "ITEM_NOT_AVAILABLE", "Esse item já foi doado, vendido ou removido."
                )
            row = await conn.fetchrow(
                "INSERT INTO public.ong_donations"
                " (donor_id, ong_user_id, category_id, offer_id, coins_donated,"
                "  hardware_description, quantity, protocol_code, status, esg_points_awarded,"
                "  request_id, idempotency_key, created_at)"
                " SELECT $1, r.ong_user_id, f.category_id, f.id, 0, $4, 1, $5,"
                "        'AGUARDANDO_ENTREGA', 0, r.id, $6, $7"
                "   FROM public.ong_requests r, public.offers f WHERE r.id = $2 AND f.id = $3"
                " RETURNING id, request_id, offer_id, donor_id, created_at, protocol_code, status",
                donor, uuid.UUID(request.id), uuid.UUID(offer.id), description[:2000],
                new_protocol(now), scoped, now,
            )
        return _donation(row)

    async def who_may_confirm(self, donation_id: str, user_id: str) -> str:
        donation = _uuid_or_none(donation_id)
        user = _uuid_or_none(user_id)
        row = None
        if donation and user is None:
            return "NONE"  # id de usuário que não é UUID não é de ninguém
        if donation and user:
            row = await self.pool.fetchrow(
                "SELECT d.donor_id, d.ong_user_id, r.ong_user_id AS request_ong,"
                "       EXISTS (SELECT 1 FROM public.verified_organizations v"
                "                WHERE v.user_id = $2 AND v.verification_status = 'VERIFIED')"
                "         AS verified,"
                "       (EXISTS (SELECT 1 FROM public.moderators m"
                "                 WHERE m.user_id = $2 AND m.is_active)"
                "        OR EXISTS (SELECT 1 FROM public.users u WHERE u.id = $2"
                "                    AND u.role::text IN ('MODERATOR', 'ADMIN')"
                "                    AND u.status::text = 'ACTIVE')) AS staff"
                "  FROM public.ong_donations d"
                "  LEFT JOIN public.ong_requests r ON r.id = d.request_id WHERE d.id = $1",
                donation, user,
            )
        if row is None:
            raise ProblemError(404, "NOT_FOUND", "Doação não encontrada.")
        if row["donor_id"] == user:
            return "DONOR"
        if row["staff"]:
            return "STAFF"
        if row["verified"] and user in (row["ong_user_id"], row["request_ong"]):
            return "ONG"
        return "NONE"

    async def confirm_delivery(
        self, donation_id: str, confirmed_by: str, idempotency_key: str
    ) -> int:
        try:
            raw = await self.pool.fetchval(
                "SELECT private.confirmar_doacao_ong($1, $2, $3, $4)::text",
                uuid.UUID(donation_id), uuid.UUID(confirmed_by), COINS_ON_DELIVERY,
                idempotency_key,
            )
        except asyncpg.RaiseError as exc:
            status, code, detail = _ERRORS.get(
                exc.message, (422, "VALIDATION_ERROR", "Não foi possível confirmar a entrega.")
            )
            raise ProblemError(status, code, detail) from exc
        return int(json.loads(raw)["coins_awarded"])


def _donation(row: asyncpg.Record) -> OngDonation:
    return OngDonation(
        id=str(row["id"]), request_id=str(row["request_id"]), offer_id=str(row["offer_id"]),
        donor_id=str(row["donor_id"]), created_at=row["created_at"],
        protocol_code=row["protocol_code"], status=row["status"],
    )
