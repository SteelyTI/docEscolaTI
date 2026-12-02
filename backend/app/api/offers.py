"""Anúncios no formato do app: `/offers` (feed, busca, detalhe, meus anúncios, criar, editar,
pausar, reativar e cancelar), `POST /media` (foto antes do anúncio) e `GET /users/{id}/offers`.

É o mesmo `ListingRepository` de `/anuncios`, só que em camelCase, com `{data, meta}` e os
nomes que o app usa (`mobile/DECISOES-EDTS-415.md`, `DECISOES-EDTS-381.md`). Nada daqui grava
direto: as mudanças passam pelo repositório.
"""

import logging
import unicodedata
import uuid
from datetime import datetime
from typing import Annotated, Literal

from fastapi import APIRouter, File, Query, Request, UploadFile, status
from PIL import Image
from pydantic import Field

from app.api.deps import Idempotent, Svc, User
from app.core.errors import ProblemError
from app.core.schemas import CamelModel, Page, PageMeta, RequestModel
from app.repositories.listings import (
    MAX_ACTIVE_OFFERS,
    Listing,
    ListingRepository,
    OfferActivity,
    OfferDraft,
    PhotoUpload,
    SearchFilters,
)
from app.repositories.profiles import FALLBACK_NAME
from app.schemas.anuncio import AnuncioPhotoItem
from app.services.content_moderation import ensure_clean
from app.services.media_sanitizer import MAX_PHOTOS_PER_LISTING, sanitize_to_webp_no_exif
from app.services.storage import OFFERS_BUCKET

logger = logging.getLogger(__name__)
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

# Os 5 estados de funcionamento do app (`offers.operational_state`, migration 0022).
OPERATIONAL_STATES = (
    "FUNCIONA", "FUNCIONA_COM_DEFEITO", "FUNCIONA_EM_PARTES", "NAO_FUNCIONA_CONHECIDO",
    "NAO_FUNCIONA_DESCONHECIDO",
)
# Anúncios de antes da coluna não têm o estado: sai o que a condição permite deduzir.
STATE_OF_CONDITION = {
    "NOVO": "FUNCIONA",
    "SEMINOVO": "FUNCIONA",
    "USADO": "FUNCIONA",
    "DEFEITO_SUCATA": "NAO_FUNCIONA_CONHECIDO",
}
# O banco ainda guarda a condição ao lado do estado; ela acompanha o que a pessoa escolheu.
CONDITION_OF_STATE = {state: "DEFEITO_SUCATA" for state in OPERATIONAL_STATES}
CONDITION_OF_STATE["FUNCIONA"] = "USADO"
HIDDEN_STATUSES = ("REMOVIDA", "CANCELADA")
MAX_UPLOAD_BYTES = 10 * 1024 * 1024


def state_of(item: Listing) -> str:
    return item.operational_state or STATE_OF_CONDITION.get(item.condicao, "FUNCIONA")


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
    trust_score: int | None = Field(None, description="`users.trust_score`, de 0 a 100")
    average: float | None = Field(None, description="Média das avaliações; vazio sem avaliações")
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
    cover_url: str | None = None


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
    reward_coins: int = Field(
        0, description="Moedas do Scanner IA creditadas por este anúncio (`usedScanner`)"
    )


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
    cover = next((p for p in item.fotos if p.is_cover), item.fotos[0] if item.fotos else None)
    cover_url = (cover.url or cover.storage_path) if cover else None
    return OfferCardOut(
        id=item.id, title=item.titulo, price_cents=item.preco_centavos,
        category=CATEGORY_LABELS.get(item.categoria, item.categoria),
        operational_state=state_of(item),
        status=item.status, neighborhood=item.bairro_aproximado,
        distance_km=None if item.distancia_km is None else round(item.distancia_km, 1),
        boosted_until=boosted, in_auction=bool(activity and activity.auction_id),
        seller_id=item.seller_id, cover_url=cover_url,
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
    if condition and condition not in OPERATIONAL_STATES:
        raise ProblemError(422, "VALIDATION_ERROR", "Estado de funcionamento inválido.")
    repo = _repository(request)
    found = await repo.search(
        SearchFilters(
            q=q.strip() if q else None, categoria=category_slug(category),
            preco_min_centavos=min_price_cents, preco_max_centavos=max_price_cents,
            lat=lat, lon=lon, raio_km=radius_km,
        )
    )
    if condition:
        found = [i for i in found if state_of(i) == condition]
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


class PriceReferenceOut(CamelModel):
    min_cents: int
    max_cents: int


MIN_PRICE_SAMPLES = 2  # com menos anúncios parecidos não há "faixa" para mostrar


@router.get(
    "/offers/price-reference", response_model=PriceReferenceOut, summary="Faixa de preço sugerida",
    description="Menor e maior preço dos anúncios ativos da mesma categoria com o mesmo nome "
    "(ou, se faltar amostra, com alguma das palavras do nome). 404 "
    "`PRICE_REFERENCE_NOT_FOUND` sem amostra suficiente.",
)
async def price_reference(
    request: Request, user: User,
    category: Annotated[str, Query(min_length=1, max_length=60)],
    title: Annotated[str, Query(min_length=2, max_length=120)],
):
    slug = category_slug(category)
    if slug not in CATEGORY_LABELS:
        raise ProblemError(422, "VALIDATION_ERROR", "Categoria inválida.")
    repo = _repository(request)
    filters = {"categoria": slug, "limit": 200}
    found = await repo.search(SearchFilters(q=title.strip(), **filters))
    if len(found) < MIN_PRICE_SAMPLES:
        by_id = {i.id: i for i in found}
        for word in {w for w in title.split() if len(w) >= 3}:
            for item in await repo.search(SearchFilters(q=word, **filters)):
                by_id[item.id] = item
        found = list(by_id.values())
    prices = [i.preco_centavos for i in found if i.status == "ATIVA"]
    if len(prices) < MIN_PRICE_SAMPLES:
        raise ProblemError(
            404, "PRICE_REFERENCE_NOT_FOUND", "Sem referência de preço para esse modelo."
        )
    return PriceReferenceOut(min_cents=min(prices), max_cents=max(prices))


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
    if probe is None or probe.status in HIDDEN_STATUSES:
        raise ProblemError(404, "NOT_FOUND", "Anúncio não encontrado.")
    # O dono abrindo o próprio anúncio não conta como visualização.
    item = probe if probe.seller_id == user.id else (await repo.add_view(offer_id) or probe)
    activity = (await repo.activity([item.id])).get(item.id)
    seller = (await services.profiles.get_many([item.seller_id])).get(item.seller_id)
    return OfferDetailOut(
        **card(item, activity).model_dump(), description=item.descricao,
        specs=[f"{k}: {v}" if v else k for k, v in item.specs.items()],
        photos=[f.url for f in item.fotos if f.url], views=item.views_count,
        auction_id=activity.auction_id if activity else None, created_at=item.created_at,
        seller=SellerOut(
            id=item.seller_id, display_name=seller.display_name if seller else FALLBACK_NAME,
            verified=seller.verified if seller else False,
            trust_score=seller.trust_score if seller else None,
            average=seller.average if seller else None, reviews=seller.reviews if seller else 0,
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
    if item is None or item.status in HIDDEN_STATUSES or item.seller_id != user_id:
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
    if item.status not in ("PAUSADA", "EXPIRADA"):
        raise ProblemError(
            409, "OFFER_INVALID_STATUS", "Só anúncio pausado ou expirado pode ser reaberto."
        )
    await _ensure_room(repo, user.id)
    updated = await repo.update(offer_id, {"status": "ATIVA"})
    return _mine(updated, (await repo.activity([offer_id])).get(offer_id))


@router.post("/offers/{offer_id}/cancel", response_model=MyOfferOut, summary="Exclui o anúncio")
async def cancel(offer_id: str, request: Request, user: User):
    repo = _repository(request)
    item = await _own(repo, offer_id, user.id)
    if item.status not in ("ATIVA", "PAUSADA", "EM_TRIAGEM", "EXPIRADA"):
        raise ProblemError(409, "OFFER_INVALID_STATUS", "Esse anúncio não pode mais ser excluído.")
    await _ensure_free(repo, offer_id, cancelling=True)
    updated = await repo.update(offer_id, {"status": "CANCELADA"})
    return _mine(updated, None)


async def _ensure_room(repo: ListingRepository, user_id: str) -> None:
    active = await repo.by_seller(user_id, only_active=True)
    if len(active) >= MAX_ACTIVE_OFFERS:
        raise ProblemError(
            422, "OFFER_LIMIT_REACHED", f"Você já tem {MAX_ACTIVE_OFFERS} anúncios ativos."
        )


# ---------- publicar, editar e enviar foto (STY016, STY019, STYG) ----------

class OfferIn(RequestModel):
    title: str = Field(min_length=3, max_length=150)
    category: str = Field(min_length=1, max_length=80, description="Nome ou código da categoria")
    operational_state: Literal[
        "FUNCIONA", "FUNCIONA_COM_DEFEITO", "FUNCIONA_EM_PARTES", "NAO_FUNCIONA_CONHECIDO",
        "NAO_FUNCIONA_DESCONHECIDO",
    ]
    price_cents: int = Field(strict=True, ge=0)
    media_ids: list[str] = Field(min_length=1, max_length=MAX_PHOTOS_PER_LISTING)
    seller_declaration_accepted: bool
    usage_time: str | None = Field(None, max_length=60)
    specs: list[Annotated[str, Field(min_length=1, max_length=80)]] = Field(
        default_factory=list, max_length=30
    )
    description: str | None = Field(None, max_length=4000)
    offer_type: Literal["PECA", "MAQUINA", "LOTE"] = "PECA"
    model: str | None = Field(None, max_length=120)
    serial_number: str | None = Field(None, max_length=120)
    data_status: str | None = Field(None, max_length=60)
    hazardous_material: bool = False
    allows_proposals: bool = True
    min_price_cents: int | None = Field(None, strict=True, ge=0)
    delivery_method: Literal["ENCONTRO", "RETIRADA", "PONTO_SEGURO"] | None = None
    neighborhood: str | None = Field(
        None, max_length=120, description="Ignorado: vale o endereço cadastrado (RB-06)"
    )
    defect_media_ids: list[str] = Field(default_factory=list, max_length=MAX_PHOTOS_PER_LISTING)
    field_origin: (
        dict[
            Annotated[str, Field(min_length=1, max_length=40)],
            Annotated[str, Field(max_length=20)],
        ]
        | None
    ) = Field(None, max_length=30)
    used_scanner: bool = False


class OfferPatch(RequestModel):
    title: str | None = Field(None, min_length=3, max_length=150)
    description: str | None = Field(None, max_length=4000)
    price_cents: int | None = Field(None, strict=True, ge=0)
    operational_state: (
        Literal[
            "FUNCIONA", "FUNCIONA_COM_DEFEITO", "FUNCIONA_EM_PARTES", "NAO_FUNCIONA_CONHECIDO",
            "NAO_FUNCIONA_DESCONHECIDO",
        ]
        | None
    ) = None
    version: int | None = Field(
        None, strict=True, description="`version` que o app leu; se mudou, 409 OFFER_VERSION_CONFLICT"
    )


class MediaOut(CamelModel):
    media_id: str
    url: str


def _field_errors(errors: list[dict[str, str]]) -> ProblemError:
    return ProblemError(
        422, "VALIDATION_ERROR", errors[0]["message"], errors=errors, title="Dados inválidos"
    )


@router.post(
    "/offers", status_code=status.HTTP_201_CREATED, response_model=MyOfferOut,
    summary="Publica um anúncio", dependencies=[Idempotent],
    description="A localização vem do endereço aproximado cadastrado (`user_addresses`), nunca "
    "do corpo (RB-06). As fotos entram antes por `POST /media`. As checagens automáticas "
    "(dado pessoal, risco químico) rodam na hora e o anúncio já sai ativo.",
)
async def create_offer(body: OfferIn, request: Request, user: User, services: Svc):
    repo = _repository(request)
    if not body.seller_declaration_accepted:
        raise _field_errors(
            [{"field": "sellerDeclarationAccepted", "message": "Aceite a declaração do vendedor"}]
        )
    if body.hazardous_material:
        raise ProblemError(
            422, "VALIDATION_ERROR", "Item com risco químico. Leve a um ecoponto.",
            errors=[{"field": "hazardousMaterial", "message": "Item com risco químico"}],
        )
    slug = category_slug(body.category)
    if slug not in CATEGORY_LABELS:
        raise _field_errors([{"field": "category", "message": "Categoria inválida"}])
    if body.min_price_cents is not None and body.min_price_cents > body.price_cents:
        raise _field_errors(
            [{"field": "minPriceCents", "message": "O mínimo é maior que o preço"}]
        )
    for field_name, text in (("title", body.title), ("description", body.description),
                             ("model", body.model)):
        ensure_clean(text, field_name, user.id)
    for tag in body.specs:
        ensure_clean(tag, "specs", user.id)
    address = await repo.address_of(user.id)
    if address is None:
        raise ProblemError(
            422, "ADDRESS_REQUIRED",
            "Cadastre o bairro onde você faz a retirada para publicar anúncios.",
        )
    specs = {tag: "" for tag in body.specs}
    if body.usage_time:
        specs["Tempo de uso"] = body.usage_time
    if body.data_status:
        specs["Situação dos dados"] = body.data_status
    draft = OfferDraft(
        categoria=slug, titulo=body.title, descricao=body.description or None,
        operational_state=body.operational_state,
        condicao=CONDITION_OF_STATE[body.operational_state], preco_centavos=body.price_cents,
        offer_type=body.offer_type, modelo_ou_sku=body.model or None,
        serial_number=body.serial_number or None,
        min_price_cents=body.min_price_cents if body.allows_proposals else None,
        allows_proposals=body.allows_proposals, specs=specs, media_ids=body.media_ids,
        defect_media_ids=body.defect_media_ids, delivery_method=body.delivery_method,
        field_origin=body.field_origin or {}, used_scanner=body.used_scanner,
    )
    item = await repo.publish(user.id, user.email, draft, address)
    out = _mine(item, None)
    if body.used_scanner:
        # O anúncio já está publicado: falha na carteira não pode desfazê-lo nem travar a resposta.
        try:
            out.reward_coins = await services.rewards.scanner_reward(user.id, user.email, item.id)
        except Exception:
            logger.exception("Falha ao creditar a recompensa do Scanner (anúncio %s)", item.id)
    return out


@router.patch(
    "/offers/{offer_id}", response_model=MyOfferOut, summary="Edita o meu anúncio",
)
async def edit_offer(offer_id: str, body: OfferPatch, request: Request, user: User):
    repo = _repository(request)
    item = await _own(repo, offer_id, user.id)
    if item.status not in ("ATIVA", "PAUSADA", "EM_TRIAGEM"):
        raise ProblemError(409, "OFFER_INVALID_STATUS", "Esse anúncio não pode mais ser editado.")
    if body.version is not None and body.version != int(item.updated_at.timestamp() * 1000):
        raise ProblemError(
            409, "OFFER_VERSION_CONFLICT",
            "Alguém alterou esse anúncio. Recarregue antes de salvar.",
        )
    ensure_clean(body.title, "title", user.id)
    ensure_clean(body.description, "description", user.id)
    changes: dict = {}
    if body.title is not None:
        changes["titulo"] = body.title
    if body.description is not None:
        changes["descricao"] = body.description
    if body.price_cents is not None:
        changes["preco_centavos"] = body.price_cents
    if body.operational_state is not None:
        changes["operational_state"] = body.operational_state
        changes["condicao"] = CONDITION_OF_STATE[body.operational_state]
    updated = await repo.update(offer_id, changes) if changes else item
    return _mine(updated, (await repo.activity([offer_id])).get(offer_id))


@router.post(
    "/media", status_code=status.HTTP_201_CREATED, response_model=MediaOut,
    summary="Envia uma foto antes de o anúncio existir",
    description="Vira WebP sem EXIF (ADR-11). Devolve o `mediaId` que `POST /offers` usa.",
)
async def upload_media(
    request: Request, user: User, file: Annotated[UploadFile, File()],
):
    raw = await file.read(MAX_UPLOAD_BYTES + 1)
    if len(raw) > MAX_UPLOAD_BYTES:
        raise ProblemError(
            413, "PAYLOAD_TOO_LARGE", "A foto passa de 10 MB. Tire outra com menos qualidade."
        )
    try:
        webp, width, height, sha256_hex = sanitize_to_webp_no_exif(raw)
    except (OSError, ValueError, Image.DecompressionBombError) as exc:
        raise ProblemError(422, "VALIDATION_ERROR", "O arquivo não é uma imagem válida.") from exc
    media_id = str(uuid.uuid4())
    name = f"{media_id}_{width}x{height}_{len(webp)}.webp"
    photo = AnuncioPhotoItem(
        id=media_id, storage_path=f"{OFFERS_BUCKET}/{user.id}/pending/{name}",
        size_bytes=len(webp), width=width, height=height, format="WEBP", exif_stripped=True,
        sha256_hash=sha256_hex,
    )
    saved = await _repository(request).stage_media(user.id, PhotoUpload(photo, webp))
    return MediaOut(media_id=saved.id, url=saved.url or saved.storage_path)
