"""Repositório de anúncios: contrato e versão em memória (sem `DATABASE_URL`)."""

import math
import uuid
from collections.abc import Callable
from dataclasses import dataclass, field, replace
from datetime import UTC, datetime, timedelta
from typing import Protocol

from app.core.errors import ProblemError
from app.schemas.anuncio import AnuncioPhotoItem


def utc_now() -> datetime:
    return datetime.now(UTC)


@dataclass
class Listing:
    id: str
    seller_id: str
    titulo: str
    descricao: str | None
    categoria: str
    marca: str | None
    modelo_ou_sku: str | None
    condicao: str
    preco_centavos: int
    status: str
    bairro_aproximado: str | None
    cidade: str
    estado: str
    # Sempre a localização aproximada: a coordenada exata nunca é guardada aqui (RB-06).
    latitude: float
    longitude: float
    created_at: datetime
    updated_at: datetime
    specs: dict[str, str] = field(default_factory=dict)
    fotos: list[AnuncioPhotoItem] = field(default_factory=list)
    boost_active_until: datetime | None = None
    views_count: int = 0
    favorites_count: int = 0
    distancia_km: float | None = None
    # Comprador com reserva (proposta aceita). Não sai nas respostas de anúncio.
    reserved_for: str | None = None
    # Um dos 5 estados de funcionamento do app (`offers.operational_state`); anúncios antigos
    # não têm e usam o que a condição permite deduzir.
    operational_state: str | None = None


# Limite de anúncios ativos por pessoa (STY016).
MAX_ACTIVE_OFFERS = 20
MAX_PENDING_MEDIA = 40


@dataclass(frozen=True)
class SellerAddress:
    """Endereço aproximado por bairro do vendedor (`user_addresses`, RB-06)."""

    neighborhood: str | None
    city: str
    state: str
    latitude: float
    longitude: float


@dataclass
class OfferDraft:
    """O que o app manda ao publicar, já validado e com a categoria em código."""

    categoria: str
    titulo: str
    descricao: str | None
    operational_state: str
    condicao: str
    preco_centavos: int
    offer_type: str = "PECA"
    modelo_ou_sku: str | None = None
    serial_number: str | None = None
    min_price_cents: int | None = None
    allows_proposals: bool = True
    specs: dict[str, str] = field(default_factory=dict)
    media_ids: list[str] = field(default_factory=list)
    defect_media_ids: list[str] = field(default_factory=list)
    delivery_method: str | None = None  # ENCONTRO ou RETIRADA; sem valor, vale o padrão do banco
    field_origin: dict[str, str] = field(default_factory=dict)  # de onde veio cada campo (IA ou manual)
    used_scanner: bool = False


@dataclass(frozen=True)
class OfferActivity:
    """O que acontece em volta de um anúncio, para o vendedor e para as travas de pausa."""

    chats: int = 0
    open_proposals: int = 0
    has_negotiation: bool = False  # pedido em andamento (encontro agendado ou em custódia)
    auction_id: str | None = None  # leilão agendado ou aberto


@dataclass
class NewListing:
    titulo: str
    descricao: str | None
    categoria: str
    marca: str | None
    modelo_ou_sku: str | None
    condicao: str
    preco_centavos: int
    bairro_aproximado: str | None
    cidade: str
    estado: str
    latitude: float
    longitude: float
    specs: dict[str, str]


@dataclass
class SearchFilters:
    q: str | None = None
    categoria: str | None = None
    condicao: str | None = None
    preco_min_centavos: int | None = None
    preco_max_centavos: int | None = None
    lat: float | None = None
    lon: float | None = None
    raio_km: float = 25.0
    limit: int = 50
    offset: int = 0


@dataclass
class PhotoUpload:
    item: AnuncioPhotoItem
    data: bytes


class ListingRepository(Protocol):
    async def create(self, seller_id: str, email: str | None, data: NewListing) -> Listing: ...

    async def get(self, listing_id: str) -> Listing | None: ...

    async def add_view(self, listing_id: str) -> Listing | None:
        """Soma uma visualização. `None` se não existe ou foi removido."""

    async def feed(
        self, cursor: str | None, limit: int, categoria: str | None
    ) -> tuple[list[Listing], bool]: ...

    async def search(self, filters: SearchFilters) -> list[Listing]: ...

    async def update(
        self, listing_id: str, changes: dict, *, allowed_status: tuple[str, ...] | None = None
    ) -> Listing:
        """`changes`: titulo, descricao, condicao, preco_centavos, specs e/ou status.

        Com `allowed_status`, só altera se o anúncio ainda está numa dessas situações; senão
        levanta `409 OFFER_NOT_AVAILABLE` (outra operação mudou o anúncio no meio).
        """

    async def boost(
        self,
        listing_id: str,
        user_id: str,
        email: str | None,
        hours: int,
        coins: int,
        idempotency_key: str,
    ) -> datetime:
        """Cobra as moedas, soma as horas ao destaque e devolve o novo fim."""

    async def add_photos(
        self, listing_id: str, uploads: list[PhotoUpload]
    ) -> list[AnuncioPhotoItem]: ...

    async def toggle_favorite(
        self, listing_id: str, user_id: str, email: str | None
    ) -> tuple[bool, int]: ...

    async def favorites_of(self, user_id: str) -> list[Listing]: ...

    async def by_seller(self, seller_id: str, *, only_active: bool) -> list[Listing]:
        """Do mais novo para o mais antigo. `only_active` deixa só os ativos; sem ele vêm todos
        menos os cancelados pela própria pessoa."""

    async def activity(self, listing_ids: list[str]) -> dict[str, OfferActivity]:
        """Só entram os que têm alguma atividade; os outros ficam de fora."""

    async def address_of(self, user_id: str) -> SellerAddress | None:
        """Endereço padrão do vendedor; `None` se ele ainda não cadastrou."""

    async def set_address(
        self, user_id: str, email: str | None, address: SellerAddress
    ) -> SellerAddress:
        """Troca o endereço padrão (um só por pessoa)."""

    async def publish(
        self, seller_id: str, email: str | None, draft: OfferDraft, address: SellerAddress
    ) -> Listing:
        """Cria o anúncio ativo, com a localização do endereço e as fotos já enviadas."""

    async def stage_media(self, user_id: str, upload: PhotoUpload) -> AnuncioPhotoItem:
        """Guarda a foto antes de o anúncio existir; `publish` a liga ao anúncio."""

    async def media_urls_for(self, user_id: str, media_ids: list[str]) -> list[str]:
        """Devolve URLs públicas das fotos pré-enviadas pertencentes ao usuário."""


def _haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return round(2 * 6371.0 * math.asin(math.sqrt(a)), 2)


class InMemoryListingRepository:
    """Para testes e desenvolvimento sem banco: os dados somem ao reiniciar."""

    def __init__(self, clock: Callable[[], datetime] = utc_now) -> None:
        self.clock = clock
        self._items: dict[str, Listing] = {}
        self._favorites: dict[str, set[str]] = {}
        self.addresses: dict[str, SellerAddress] = {}  # os testes preenchem
        self._pending: dict[str, tuple[str, AnuncioPhotoItem]] = {}

    def _view(self, item: Listing, distancia_km: float | None = None) -> Listing:
        return replace(
            item,
            specs=dict(item.specs),
            fotos=list(item.fotos),
            favorites_count=len(self._favorites.get(item.id, ())),
            distancia_km=distancia_km,
        )

    async def create(self, seller_id: str, email: str | None, data: NewListing) -> Listing:
        now = self.clock()
        values = dict(vars(data))
        values["latitude"] = round(data.latitude, 2)
        values["longitude"] = round(data.longitude, 2)
        item = Listing(
            id=str(uuid.uuid4()),
            seller_id=seller_id,
            status="ATIVA",
            created_at=now,
            updated_at=now,
            **values,
        )
        self._items[item.id] = item
        return self._view(item)

    async def get(self, listing_id: str) -> Listing | None:
        item = self._items.get(listing_id)
        return self._view(item) if item else None

    async def add_view(self, listing_id: str) -> Listing | None:
        item = self._items.get(listing_id)
        if item is None or item.status == "REMOVIDA":
            return None
        item.views_count += 1
        return self._view(item)

    async def feed(
        self, cursor: str | None, limit: int, categoria: str | None
    ) -> tuple[list[Listing], bool]:
        now = self.clock()

        def order(item: Listing) -> tuple[bool, datetime, str]:
            boosted = bool(item.boost_active_until and item.boost_active_until > now)
            return (boosted, item.created_at, item.id)

        active = sorted(
            (
                i
                for i in self._items.values()
                if i.status == "ATIVA" and (not categoria or i.categoria == categoria)
            ),
            key=order,
            reverse=True,
        )
        last = self._items.get(cursor) if cursor else None
        if last:
            active = [i for i in active if order(i) < order(last)]
        return [self._view(i) for i in active[:limit]], len(active) > limit

    async def search(self, filters: SearchFilters) -> list[Listing]:
        f = filters
        text = f.q.lower() if f.q else None
        near = f.lat is not None and f.lon is not None
        found: list[Listing] = []
        for item in self._items.values():
            if item.status != "ATIVA":
                continue
            if f.categoria and item.categoria != f.categoria:
                continue
            if f.condicao and item.condicao != f.condicao:
                continue
            if f.preco_min_centavos is not None and item.preco_centavos < f.preco_min_centavos:
                continue
            if f.preco_max_centavos is not None and item.preco_centavos > f.preco_max_centavos:
                continue
            haystack = f"{item.titulo}\n{item.modelo_ou_sku or ''}".lower()
            if text and text not in haystack:
                continue
            distance = None
            if near:
                distance = _haversine_km(f.lat, f.lon, item.latitude, item.longitude)
                if distance > f.raio_km:
                    continue
            found.append(self._view(item, distance))
        if near:
            found.sort(key=lambda i: (i.distancia_km, i.id))
        else:
            found.sort(key=lambda i: (i.created_at, i.id), reverse=True)
        return found[f.offset : f.offset + f.limit]

    async def update(
        self, listing_id: str, changes: dict, *, allowed_status: tuple[str, ...] | None = None
    ) -> Listing:
        item = self._items[listing_id]
        if allowed_status is not None and item.status not in allowed_status:
            raise ProblemError(
                409, "OFFER_NOT_AVAILABLE", "O anúncio mudou de situação. Atualize e tente de novo."
            )
        for key, value in changes.items():
            setattr(item, key, value)
        item.updated_at = self.clock()
        return self._view(item)

    async def boost(
        self,
        listing_id: str,
        user_id: str,
        email: str | None,
        hours: int,
        coins: int,
        idempotency_key: str,
    ) -> datetime:
        # Sem banco não há carteira: nada é cobrado.
        item = self._items[listing_id]
        now = self.clock()
        base = max(item.boost_active_until or now, now)
        item.boost_active_until = base + timedelta(hours=hours)
        item.updated_at = now
        return item.boost_active_until

    async def add_photos(
        self, listing_id: str, uploads: list[PhotoUpload]
    ) -> list[AnuncioPhotoItem]:
        # Sem banco não há onde guardar os arquivos: ficam só os dados das fotos.
        item = self._items[listing_id]
        photos = [upload.item for upload in uploads]
        item.fotos.extend(photos)
        item.updated_at = self.clock()
        return photos

    async def toggle_favorite(
        self, listing_id: str, user_id: str, email: str | None
    ) -> tuple[bool, int]:
        users = self._favorites.setdefault(listing_id, set())
        favorited = user_id not in users
        if favorited:
            users.add(user_id)
        else:
            users.remove(user_id)
        return favorited, len(users)

    async def favorites_of(self, user_id: str) -> list[Listing]:
        return [
            self._view(self._items[listing_id])
            for listing_id, users in self._favorites.items()
            if user_id in users and self._items[listing_id].status != "REMOVIDA"
        ]

    async def by_seller(self, seller_id: str, *, only_active: bool) -> list[Listing]:
        wanted = (
            (lambda i: i.status == "ATIVA") if only_active else (lambda i: i.status != "CANCELADA")
        )
        found = [self._view(i) for i in self._items.values() if i.seller_id == seller_id and wanted(i)]
        return sorted(found, key=lambda i: (i.created_at, i.id), reverse=True)

    async def activity(self, listing_ids: list[str]) -> dict[str, OfferActivity]:
        return {}  # sem banco não há chats, propostas, pedidos nem leilões ligados ao anúncio

    async def address_of(self, user_id: str) -> SellerAddress | None:
        return self.addresses.get(user_id)

    async def set_address(self, user_id, email, address) -> SellerAddress:
        self.addresses[user_id] = address
        return address

    async def publish(self, seller_id, email, draft, address) -> Listing:
        active = sum(
            1 for i in self._items.values() if i.seller_id == seller_id and i.status == "ATIVA"
        )
        if active >= MAX_ACTIVE_OFFERS:
            raise ProblemError(
                422, "OFFER_LIMIT_REACHED", f"Você já tem {MAX_ACTIVE_OFFERS} anúncios ativos."
            )
        wanted = [*draft.media_ids, *draft.defect_media_ids]
        if len(set(wanted)) != len(wanted) or any(
            i not in self._pending or self._pending[i][0] != seller_id for i in wanted
        ):
            raise ProblemError(
                422, "VALIDATION_ERROR", "Uma das fotos não existe ou já foi usada em outro anúncio."
            )
        now = self.clock()
        photos = []
        for index, media_id in enumerate(wanted):
            photo = self._pending.pop(media_id)[1]
            photos.append(photo.model_copy(update={"is_cover": index == 0}))
        item = Listing(
            id=str(uuid.uuid4()), seller_id=seller_id, titulo=draft.titulo,
            descricao=draft.descricao, categoria=draft.categoria, marca=None,
            modelo_ou_sku=draft.modelo_ou_sku, condicao=draft.condicao,
            preco_centavos=draft.preco_centavos, status="ATIVA",
            bairro_aproximado=address.neighborhood, cidade=address.city, estado=address.state,
            latitude=round(address.latitude, 2), longitude=round(address.longitude, 2),
            created_at=now, updated_at=now, specs=dict(draft.specs), fotos=photos,
            operational_state=draft.operational_state,
        )
        self._items[item.id] = item
        return self._view(item)

    async def stage_media(self, user_id: str, upload: PhotoUpload) -> AnuncioPhotoItem:
        if sum(1 for owner, _ in self._pending.values() if owner == user_id) >= MAX_PENDING_MEDIA:
            raise ProblemError(422, "VALIDATION_ERROR", "Muitas fotos enviadas sem anúncio.")
        self._pending[upload.item.id] = (user_id, upload.item)
        return upload.item

    async def media_urls_for(self, user_id: str, media_ids: list[str]) -> list[str]:
        urls: list[str] = []
        for media_id in media_ids:
            entry = self._pending.get(media_id)
            if entry is not None and entry[0] == user_id:
                urls.append(entry[1].url or entry[1].storage_path)
        return urls
