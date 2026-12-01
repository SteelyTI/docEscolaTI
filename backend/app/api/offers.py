"""Anúncios no formato do app: `/offers` (feed, busca, detalhe, meus anúncios, pausar,
reativar e cancelar) e `GET /users/{id}/offers`.

É o mesmo `ListingRepository` de `/anuncios`, só que em camelCase, com `{data, meta}` e os
nomes que o app usa (`mobile/DECISOES-EDTS-415.md`, `DECISOES-EDTS-381.md`). Nada daqui grava
direto: as mudanças passam pelo repositório.
"""

import unicodedata
from datetime import datetime
from typing import Annotated, Literal

from fastapi import APIRouter, Query, Request
from pydantic import Field

from app.api.deps import Svc, User
from app.core.errors import ProblemError
from app.core.schemas import CamelModel, Page, PageMeta, RequestModel
from app.repositories.listings import (
    Listing,
    ListingRepository,
    OfferActivity,
    SearchFilters,
)
from app.repositories.profiles import FALLBACK_NAME

router = APIRouter(tags=["anuncios-app"])

# Categorias: o banco guarda o código (`gpu`), o app mostra e manda o nome.
CATEGORY_LABELS = {
    "gpu": "Placa de vídeo",
    "cpu": "Processador",
    "motherboard": "Placa-mãe",
    "ram": "Memória RAM",
    "psu": "Fonte",
    "cpu_cooler": "Cooler",
    "case_fan": "Ventoinha",
    "case_chassis": "Gabinete",
    "storage": "Armazenamento",
    "other": "Outros",
}

# O banco só distingue 4 condições; o app tem 5 estados de funcionamento e a coluna certa ainda
# não existe. Daqui sai o melhor palpite, e o filtro faz o caminho inverso.
STATE_OF_CONDITION = {
    "NOVO": "FUNCIONA",
    "SEMINOVO": "FUNCIONA",
    "USADO": "FUNCIONA",
    "DEFEITO_SUCATA": "NAO_FUNCIONA_CONHECIDO",
}
CONDITIONS_OF_STATE = {
    "FUNCIONA": {"NOVO", "SEMINOVO", "USADO"},
    "FUNCIONA_COM_DEFEITO": {"DEFEITO_SUCATA"},
    "FUNCIONA_EM_PARTES": {"DEFEITO_SUCATA"},
    "NAO_FUNCIONA_CONHECIDO": {"DEFEITO_SUCATA"},
    "NAO_FUNCIONA_DESCONHECIDO": {"DEFEITO_SUCATA"},
}


def _plain(text: str) -> str:
    return unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode().lower().strip()


_SLUG_OF_LABEL = {_plain(label): slug for slug, label in CATEGORY_LABELS.items()}


def category_slug(value: str | None) -> str | None:
    """Aceita o nome do app (`Placa de vídeo`) ou o código (`gpu`)."""
    if not value:
        return None
    return _SLUG_OF_LABEL.get(_plain(value), value.lower().strip())


class SellerOut(CamelModel):
    id: str
    display_name: str
    verified: bool = False
    trust_score: int | None = Field(None, description="Ainda não vem do banco")
    average: float | None = Field(None, description="Média das avaliações; ainda não vem do banco")
    reviews: int = 0


class OfferCardOut(CamelModel):
    id: str
    title: str
    price_cents: int
    category: str
    operational_state: str
    status: str
    neighborhood: str | None = None
    distance_km: float | None = Field(
        None, description="Só vem quando a consulta manda `lat` e `lon`"
    )
    boosted_until: datetime | None = None
    in_auction: bool = False
    seller_id: str


class MyOfferOut(OfferCardOut):
    description: str | None = None
    views: int = 0
    chats: int = 0
    open_proposals: int = 0
    has_schedule: bool = Field(False, description="Há pedido em andamento para o anúncio")
    auction_id: str | None = None
    version: int = Field(description="Muda a cada edição (milissegundos de `updatedAt`)")
    created_at: datetime
    updated_at: datetime


class OfferDetailOut(OfferCardOut):
    description: str | None = None
    specs: list[str]
    photos: list[str]
    auction_id: str | None = None
    views: int
    created_at: datetime
    seller: SellerOut


class PauseIn(RequestModel):
    reason: str = Field(min_length=1, max_length=200)


def _repository(request: Request) -> ListingRepository:
    return request.app.state.listings


def card(item: Listing, activity: OfferActivity | None = None) -> OfferCardOut:
    boosted = item.boost_active_until
    return OfferCardOut(
        id=item.id, title=item.titulo, price_cents=item.preco_centavos,
        category=CATEGORY_LABELS.get(item.categoria, item.categoria),
        operational_state=STATE_OF_CONDITION.get(item.condicao, "FUNCIONA"),
        status=item.status, neighborhood=item.bairro_aproximado,
        distance_km=None if item.distancia_km is None else round(item.distancia_km, 1),
        boosted_until=boosted, in_auction=bool(activity and activity.auction_id),
        seller_id=item.seller_id,
    )


def _mine(item: Listing, activity: OfferActivity | None) -> MyOfferOut:
    a = activity or OfferActivity()
    return MyOfferOut(
        **card(item, a).model_dump(), description=item.descricao, views=item.views_count,
        chats=a.chats, open_proposals=a.open_proposals, has_schedule=a.has_negotiation,
        auction_id=a.auction_id, version=int(item.updated_at.timestamp() * 1000),
        created_at=item.created_at, updated_at=item.updated_at,
    )


async def _cards(repo: ListingRepository, items: list[Listing]) -> list[OfferCardOut]:
    found = await repo.activity([i.id for i in items])
    return [card(i, found.get(i.id)) for i in items]


def _offset(cursor: str | None) -> int:
    try:
        offset = int(cursor) if cursor else 0
        if offset < 0:
            raise ValueError
        return offset
    except ValueError as exc:
        raise ProblemError(422, "VALIDATION_ERROR", "Cursor de paginação inválido.") from exc


# As rotas fixas vêm antes de `/offers/{offer_id}`.

@router.get("/offers/feed", response_model=Page[OfferCardOut], summary="Feed: impulsionados primeiro")
async def feed(
    request: Request, user: User,
    limit: Annotated[int, Query(ge=1, le=50)] = 20,
    category: str | None = None,
    cursor: Annotated[str | None, Query(description="`meta.nextCursor` da página anterior")] = None,
):
    repo = _repository(request)
    items, has_more = await repo.feed(cursor, limit, category_slug(category))
    return Page[OfferCardOut](
        data=await _cards(repo, items),
        meta=PageMeta(
            next_cursor=items[-1].id if has_more and items else None, limit=limit, has_more=has_more
        ),
    )


@router.get("/offers/search", response_model=Page[OfferCardOut], summary="Busca com filtros")
async def search(
    request: Request, user: User,
    q: str | None = None,
    category: str | None = None,
    condition: Annotated[str | None, Query(description="Estado de funcionamento")] = None,
    min_price_cents: Annotated[int | None, Query(alias="minPriceCents", ge=0)] = None,
    max_price_cents: Annotated[int | None, Query(alias="maxPriceCents", ge=0)] = None,
    radius_km: Annotated[float, Query(alias="radiusKm", ge=1, le=100)] = 25,
    sort: Literal["distance", "price_asc", "price_desc"] = "distance",
    lat: Annotated[float | None, Query(ge=-90, le=90)] = None,
    lon: Annotated[float | None, Query(ge=-180, le=180)] = None,
    cursor: str | None = None,
    limit: Annotated[int, Query(ge=1, le=50)] = 20,
):
    if min_price_cents is not None and max_price_cents is not None and (
        min_price_cents > max_price_cents
    ):
        raise ProblemError(422, "VALIDATION_ERROR", "O preço mínimo é maior que o máximo.")
    allowed = CONDITIONS_OF_STATE.get(condition) if condition else None
    if condition and allowed is None:
        raise ProblemError(422, "VALIDATION_ERROR", "Estado de funcionamento inválido.")
    repo = _repository(request)
    found = await repo.search(
        SearchFilters(
            q=q.strip() if q else None, categoria=category_slug(category),
            preco_min_centavos=min_price_cents, preco_max_centavos=max_price_cents,
            lat=lat, lon=lon, raio_km=radius_km,
        )
    )
    if allowed is not None:
        found = [i for i in found if i.condicao in allowed]
    if sort == "price_asc":
        found.sort(key=lambda i: i.preco_centavos)
    elif sort == "price_desc":
        found.sort(key=lambda i: -i.preco_centavos)
    elif lat is not None and lon is not None:
        found.sort(key=lambda i: (i.distancia_km is None, i.distancia_km or 0.0))
    offset = _offset(cursor)
    window = found[offset: offset + limit]
    cards = await _cards(repo, window)
    has_more = offset + limit < len(found)
    return Page[OfferCardOut](
        data=cards,
        meta=PageMeta(
            next_cursor=str(offset + limit) if has_more else None, limit=limit, has_more=has_more
        ),
    )


@router.get("/offers/me", response_model=Page[MyOfferOut], summary="Meus anúncios")
async def my_offers(request: Request, user: User):
    repo = _repository(request)
    items = await repo.by_seller(user.id, only_active=False)
    found = await repo.activity([i.id for i in items])
    data = [_mine(i, found.get(i.id)) for i in items]
    return Page[MyOfferOut](data=data, meta=PageMeta(next_cursor=None, limit=len(data) or 20, has_more=False))


@router.get("/offers/{offer_id}", response_model=OfferDetailOut, summary="Detalhe do anúncio")
async def get_offer(offer_id: str, request: Request, user: User, services: Svc):
    repo = _repository(request)
    probe = await repo.get(offer_id)
    if probe is None or probe.status == "REMOVIDA":
        raise ProblemError(404, "NOT_FOUND", "Anúncio não encontrado.")
    # O dono abrindo o próprio anúncio não conta como visualização.
    item = probe if probe.seller_id == user.id else (await repo.add_view(offer_id) or probe)
    activity = (await repo.activity([item.id])).get(item.id)
    seller = (await services.profiles.get_many([item.seller_id])).get(item.seller_id)
    return OfferDetailOut(
        **card(item, activity).model_dump(), description=item.descricao,
        specs=[f"{k}: {v}" for k, v in item.specs.items()],
        photos=[f.url for f in item.fotos if f.url], views=item.views_count,
        auction_id=activity.auction_id if activity else None, created_at=item.created_at,
        seller=SellerOut(
            id=item.seller_id, display_name=seller.display_name if seller else FALLBACK_NAME,
            verified=seller.verified if seller else False,
        ),
    )


@router.get(
    "/users/{user_id}/offers", response_model=Page[OfferCardOut],
    summary="Anúncios ativos de uma pessoa",
)
async def user_offers(user_id: str, request: Request, user: User):
    repo = _repository(request)
    cards = await _cards(repo, await repo.by_seller(user_id, only_active=True))
    return Page[OfferCardOut](
        data=cards, meta=PageMeta(next_cursor=None, limit=len(cards) or 20, has_more=False)
    )


# ---------- ciclo de vida do anúncio (STY019, STYG) ----------

async def _own(repo: ListingRepository, offer_id: str, user_id: str) -> Listing:
    item = await repo.get(offer_id)
    if item is None or item.status == "REMOVIDA" or item.seller_id != user_id:
        raise ProblemError(404, "NOT_FOUND", "Anúncio não encontrado.")
    return item


async def _ensure_free(repo: ListingRepository, offer_id: str, *, cancelling: bool) -> None:
    activity = (await repo.activity([offer_id])).get(offer_id)
    if activity is None:
        return
    if activity.has_negotiation:
        raise ProblemError(
            409, "OFFER_HAS_ACTIVE_LINKS" if cancelling else "OFFER_HAS_SCHEDULE",
            "Esse anúncio tem um pedido em andamento. Conclua ou cancele antes.",
        )
    if activity.auction_id:
        raise ProblemError(
            409, "OFFER_HAS_ACTIVE_LINKS" if cancelling else "OFFER_IN_AUCTION",
            "Esse anúncio está em um leilão ativo.",
        )


@router.post("/offers/{offer_id}/pause", response_model=MyOfferOut, summary="Pausa o anúncio")
async def pause(offer_id: str, body: PauseIn, request: Request, user: User):
    repo = _repository(request)
    item = await _own(repo, offer_id, user.id)
    if item.status != "ATIVA":
        raise ProblemError(409, "OFFER_INVALID_STATUS", "Só anúncio ativo pode ser pausado.")
    await _ensure_free(repo, offer_id, cancelling=False)
    updated = await repo.update(offer_id, {"status": "PAUSADA"})
    return _mine(updated, (await repo.activity([offer_id])).get(offer_id))


@router.post(
    "/offers/{offer_id}/reactivate", response_model=MyOfferOut, summary="Reabre um anúncio pausado"
)
async def reactivate(offer_id: str, request: Request, user: User):
    repo = _repository(request)
    item = await _own(repo, offer_id, user.id)
    if item.status != "PAUSADA":
        raise ProblemError(409, "OFFER_INVALID_STATUS", "Só anúncio pausado pode ser reaberto.")
    updated = await repo.update(offer_id, {"status": "ATIVA"})
    return _mine(updated, (await repo.activity([offer_id])).get(offer_id))


@router.post("/offers/{offer_id}/cancel", response_model=MyOfferOut, summary="Exclui o anúncio")
async def cancel(offer_id: str, request: Request, user: User):
    repo = _repository(request)
    item = await _own(repo, offer_id, user.id)
    if item.status not in ("ATIVA", "PAUSADA"):
        raise ProblemError(409, "OFFER_INVALID_STATUS", "Esse anúncio não pode mais ser excluído.")
    await _ensure_free(repo, offer_id, cancelling=True)
    updated = await repo.update(offer_id, {"status": "REMOVIDA"})
    return _mine(updated, None)
