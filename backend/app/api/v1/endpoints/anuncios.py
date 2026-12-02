"""Anúncios (telas 001, 003 a 019, 021 e 044): CRUD, pausar, boost, estatísticas, fotos em
WebP sem EXIF, paginação por cursor, busca por raio, favoritos e comparador.

ADR-11, ADR-13, RB-06 (EDTS-373). Os dados vêm do `ListingRepository`: PostgreSQL quando há
`DATABASE_URL`, memória quando não há. Os campos saem em snake_case, como o web consome hoje.
"""

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, File, Query, Request, UploadFile, status
from PIL import Image

from app.api.deps import Idempotent, User
from app.core.errors import ProblemError
from app.repositories.listings import (
    Listing,
    ListingRepository,
    NewListing,
    PhotoUpload,
    SearchFilters,
    utc_now,
)
from app.schemas.anuncio import (
    AnuncioBoostRequest,
    AnuncioBoostResponse,
    AnuncioComparadorResponse,
    AnuncioCreateRequest,
    AnuncioCursorPageResponse,
    AnuncioFavoriteResponse,
    AnuncioPhotoItem,
    AnuncioResponse,
    AnuncioStatsResponse,
    AnuncioUpdateRequest,
)
from app.services.content_moderation import ensure_clean
from app.services.media_sanitizer import (
    MAX_PHOTOS_PER_LISTING,
    ImageTooLargeError,
    sanitize_to_webp_no_exif,
)
from app.services.storage import OFFERS_BUCKET

router = APIRouter(prefix="/anuncios", tags=["anúncios"])


def _repository(request: Request) -> ListingRepository:
    return request.app.state.listings


Listings = Annotated[ListingRepository, Depends(_repository)]


def _category(value: str | None) -> str | None:
    return value.lower().strip() if value else None


def _to_response(item: Listing) -> AnuncioResponse:
    return AnuncioResponse(
        id=item.id,
        seller_id=item.seller_id,
        titulo=item.titulo,
        descricao=item.descricao,
        categoria=item.categoria,
        marca=item.marca,
        modelo_ou_sku=item.modelo_ou_sku,
        condicao=item.condicao,
        preco_centavos=item.preco_centavos,
        status=item.status,
        bairro_aproximado=item.bairro_aproximado,
        cidade=item.cidade,
        estado=item.estado,
        fuzzy_latitude=round(item.latitude, 2),
        fuzzy_longitude=round(item.longitude, 2),
        distancia_km=item.distancia_km,
        specs=item.specs,
        fotos=item.fotos,
        boost_active_until=item.boost_active_until,
        views_count=item.views_count,
        favorites_count=item.favorites_count,
        created_at=item.created_at,
        updated_at=item.updated_at,
    )


def _not_found(anuncio_id: str) -> ProblemError:
    return ProblemError(404, "NOT_FOUND", f"Anúncio {anuncio_id} não encontrado.")


# Situações em que o vendedor ainda mexe no anúncio. Reservada, vendida e finalizada
# pertencem a uma negociação; removida não existe mais.
EDITABLE = ("ATIVA", "PAUSADA")

# Cada foto enviada: acima disso nem é lida (o resultado final tem até 300 KB).
MAX_PHOTO_UPLOAD_BYTES = 10 * 1024 * 1024


def _require_status(item: Listing, allowed: tuple[str, ...], action: str) -> None:
    if item.status not in allowed:
        raise ProblemError(
            409,
            "OFFER_NOT_AVAILABLE",
            f"Não é possível {action} um anúncio com a situação {item.status}.",
        )


async def _require(repo: ListingRepository, anuncio_id: str) -> Listing:
    item = await repo.get(anuncio_id)
    if item is None or item.status == "REMOVIDA":
        raise _not_found(anuncio_id)
    return item


async def _require_owner(repo: ListingRepository, anuncio_id: str, user_id: str) -> Listing:
    item = await _require(repo, anuncio_id)
    if item.seller_id != user_id:
        raise ProblemError(
            403, "FORBIDDEN", "Somente o proprietário do anúncio pode fazer isso (STYG-RN01)."
        )
    return item


@router.post(
    "/",
    response_model=AnuncioResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Cria anúncio de hardware com localização aproximada (RB-06)",
)
async def criar_anuncio(
    payload: AnuncioCreateRequest, current_user: User, repo: Listings
) -> AnuncioResponse:
    ensure_clean(payload.titulo, "body.titulo", current_user.id)
    ensure_clean(payload.descricao, "body.descricao", current_user.id)
    data = payload.model_dump()
    data["categoria"] = _category(payload.categoria)
    data["estado"] = payload.estado.upper()
    item = await repo.create(current_user.id, current_user.email, NewListing(**data))
    return _to_response(item)


@router.get(
    "/",
    response_model=AnuncioCursorPageResponse,
    summary="Feed de anúncios ativos com paginação por cursor e prioridade de boost",
)
async def listar_feed_cursor(
    repo: Listings,
    cursor: Annotated[str | None, Query(description="ID do último anúncio recebido")] = None,
    limit: Annotated[int, Query(ge=1, le=50)] = 10,
    categoria: str | None = None,
) -> AnuncioCursorPageResponse:
    items, has_more = await repo.feed(cursor, limit, _category(categoria))
    return AnuncioCursorPageResponse(
        items=[_to_response(i) for i in items],
        next_cursor=items[-1].id if has_more and items else None,
        has_more=has_more,
        limit=limit,
    )


@router.get(
    "/busca",
    response_model=list[AnuncioResponse],
    summary="Busca com filtro de raio PostGIS (ST_DWithin) e atributos",
)
async def buscar_anuncios_postgis(
    repo: Listings,
    q: Annotated[str | None, Query(description="Texto livre em título/modelo")] = None,
    categoria: str | None = None,
    condicao: str | None = None,
    preco_min_centavos: Annotated[int | None, Query(ge=0)] = None,
    preco_max_centavos: Annotated[int | None, Query(ge=0)] = None,
    lat: Annotated[float | None, Query(ge=-90.0, le=90.0)] = None,
    lon: Annotated[float | None, Query(ge=-180.0, le=180.0)] = None,
    raio_km: Annotated[float, Query(ge=1.0, le=250.0)] = 25.0,
    limit: Annotated[int, Query(ge=1, le=100, description="Itens por página")] = 50,
    offset: Annotated[int, Query(ge=0, le=10_000, description="Itens a pular")] = 0,
) -> list[AnuncioResponse]:
    filters = SearchFilters(
        q=q.strip() if q else None,
        categoria=_category(categoria),
        condicao=condicao,
        preco_min_centavos=preco_min_centavos,
        preco_max_centavos=preco_max_centavos,
        lat=lat,
        lon=lon,
        raio_km=raio_km,
        limit=limit,
        offset=offset,
    )
    return [_to_response(i) for i in await repo.search(filters)]


@router.get(
    "/favoritos/meus",
    response_model=list[AnuncioResponse],
    summary="Lista os anúncios favoritados pelo usuário autenticado",
)
async def listar_meus_favoritos(current_user: User, repo: Listings) -> list[AnuncioResponse]:
    return [_to_response(i) for i in await repo.favorites_of(current_user.id)]


@router.get(
    "/comparador",
    response_model=AnuncioComparadorResponse,
    summary="Compara de 2 a 4 anúncios lado a lado (matriz de especificações)",
)
async def comparar_anuncios(
    repo: Listings,
    ids: Annotated[str, Query(description="Lista de 2 a 4 IDs separados por vírgula")],
) -> AnuncioComparadorResponse:
    id_list = list(dict.fromkeys(i.strip() for i in ids.split(",") if i.strip()))
    if len(id_list) < 2 or len(id_list) > 4:
        raise ProblemError(
            422, "VALIDATION_ERROR", "Informe entre 2 e 4 IDs de anúncios para comparar."
        )
    selected = [_to_response(await _require(repo, i)) for i in id_list]
    keys = sorted({key for item in selected for key in item.specs})
    return AnuncioComparadorResponse(
        total_comparados=len(selected),
        anuncios=selected,
        spec_keys=keys,
        specs_matrix={k: {item.id: item.specs.get(k) for item in selected} for k in keys},
    )


@router.get(
    "/{anuncio_id}",
    response_model=AnuncioResponse,
    summary="Detalhe do anúncio (soma uma visualização)",
)
async def obter_anuncio(anuncio_id: str, repo: Listings) -> AnuncioResponse:
    item = await repo.add_view(anuncio_id)
    if item is None:
        raise _not_found(anuncio_id)
    return _to_response(item)


@router.patch(
    "/{anuncio_id}", response_model=AnuncioResponse, summary="Edita anúncio do proprietário"
)
async def editar_anuncio(
    anuncio_id: str, payload: AnuncioUpdateRequest, current_user: User, repo: Listings
) -> AnuncioResponse:
    item = await _require_owner(repo, anuncio_id, current_user.id)
    _require_status(item, EDITABLE, "editar")
    ensure_clean(payload.titulo, "body.titulo", current_user.id)
    ensure_clean(payload.descricao, "body.descricao", current_user.id)
    changes = payload.model_dump(exclude_none=True)
    return _to_response(await repo.update(anuncio_id, changes, allowed_status=EDITABLE))


@router.post(
    "/{anuncio_id}/pausar", response_model=AnuncioResponse, summary="Pausa anúncio ativo"
)
async def pausar_anuncio(anuncio_id: str, current_user: User, repo: Listings) -> AnuncioResponse:
    item = await _require_owner(repo, anuncio_id, current_user.id)
    _require_status(item, EDITABLE, "pausar")
    return _to_response(
        await repo.update(anuncio_id, {"status": "PAUSADA"}, allowed_status=EDITABLE)
    )


@router.post(
    "/{anuncio_id}/reativar", response_model=AnuncioResponse, summary="Reativa anúncio pausado"
)
async def reativar_anuncio(anuncio_id: str, current_user: User, repo: Listings) -> AnuncioResponse:
    item = await _require_owner(repo, anuncio_id, current_user.id)
    _require_status(item, EDITABLE, "reativar")
    return _to_response(
        await repo.update(anuncio_id, {"status": "ATIVA"}, allowed_status=EDITABLE)
    )


@router.delete(
    "/{anuncio_id}",
    status_code=status.HTTP_200_OK,
    summary="Exclui logicamente anúncio do proprietário",
)
async def excluir_anuncio(anuncio_id: str, current_user: User, repo: Listings) -> dict[str, str]:
    item = await _require_owner(repo, anuncio_id, current_user.id)
    _require_status(item, EDITABLE, "excluir")
    await repo.update(anuncio_id, {"status": "REMOVIDA"}, allowed_status=EDITABLE)
    return {"id": anuncio_id, "status": "REMOVIDA"}


@router.post(
    "/{anuncio_id}/fotos",
    response_model=list[AnuncioPhotoItem],
    summary="Envia até 6 fotos, convertidas em WebP <= 300 KB sem EXIF (ADR-11)",
)
async def upload_fotos_anuncio(
    anuncio_id: str,
    files: Annotated[list[UploadFile], File()],
    current_user: User,
    repo: Listings,
) -> list[AnuncioPhotoItem]:
    item = await _require_owner(repo, anuncio_id, current_user.id)
    _require_status(item, EDITABLE, "enviar fotos para")
    if len(item.fotos) + len(files) > MAX_PHOTOS_PER_LISTING:
        raise ProblemError(
            422,
            "VALIDATION_ERROR",
            f"Máximo de {MAX_PHOTOS_PER_LISTING} fotos por anúncio (ADR-11).",
        )

    uploads: list[PhotoUpload] = []
    for index, upload in enumerate(files):
        # Lê um byte a mais que o limite só para saber se passou, sem carregar o resto.
        raw = await upload.read(MAX_PHOTO_UPLOAD_BYTES + 1)
        if len(raw) > MAX_PHOTO_UPLOAD_BYTES:
            raise ProblemError(
                413, "PAYLOAD_TOO_LARGE",
                f"Cada foto pode ter até {MAX_PHOTO_UPLOAD_BYTES // (1024 * 1024)} MB.",
            )
        try:
            webp, width, height, sha256_hex = sanitize_to_webp_no_exif(raw)
        except ImageTooLargeError as exc:
            raise ProblemError(
                422, "VALIDATION_ERROR", "Não foi possível reduzir uma das fotos a 300 KB."
            ) from exc
        except (OSError, ValueError, Image.DecompressionBombError) as exc:
            raise ProblemError(
                422, "VALIDATION_ERROR", "Um dos arquivos não é uma imagem válida."
            ) from exc
        photo_id = str(uuid.uuid4())
        name = f"{photo_id}_{width}x{height}_{len(webp)}.webp"
        photo = AnuncioPhotoItem(
            id=photo_id,
            storage_path=f"{OFFERS_BUCKET}/{current_user.id}/{anuncio_id}/{name}",
            size_bytes=len(webp),
            width=width,
            height=height,
            format="WEBP",
            exif_stripped=True,
            sha256_hash=sha256_hex,
            is_cover=not item.fotos and index == 0,
        )
        uploads.append(PhotoUpload(photo, webp))
    return await repo.add_photos(anuncio_id, uploads)


@router.post(
    "/{anuncio_id}/boost",
    response_model=AnuncioBoostResponse,
    summary="Ativa o impulsionamento (boost) do anúncio, pago em moedas (tela 044)",
)
async def impulsionar_anuncio(
    anuncio_id: str,
    payload: AnuncioBoostRequest,
    request: Request,
    current_user: User,
    repo: Listings,
    idempotency_key: Annotated[str, Idempotent],
) -> AnuncioBoostResponse:
    item = await _require_owner(repo, anuncio_id, current_user.id)
    prices = request.app.state.settings.boost_prices
    price = prices.get(payload.duracao_horas)
    if price is None:
        plans = ", ".join(f"{hours} h ({coins} moedas)" for hours, coins in sorted(prices.items()))
        raise ProblemError(422, "VALIDATION_ERROR", f"Planos de boost disponíveis: {plans}.")
    # O valor enviado serve só para confirmar o que a pessoa viu: quem define o preço é a API.
    if payload.moedas_custo != price:
        raise ProblemError(
            409, "PRICE_CHANGED", f"Este plano custa {price} moedas. Confira e confirme de novo."
        )
    _require_status(item, ("ATIVA",), "impulsionar")  # STY018-RN01
    until = await repo.boost(
        anuncio_id,
        current_user.id,
        current_user.email,
        payload.duracao_horas,
        price,
        idempotency_key,
    )
    return AnuncioBoostResponse(
        anuncio_id=anuncio_id, boost_active_until=until, moedas_debitadas=price
    )


@router.get(
    "/{anuncio_id}/estatisticas",
    response_model=AnuncioStatsResponse,
    summary="Estatísticas para o vendedor (visualizações, favoritos e boost)",
)
async def estatisticas_anuncio(
    anuncio_id: str, current_user: User, repo: Listings
) -> AnuncioStatsResponse:
    item = await _require_owner(repo, anuncio_id, current_user.id)
    return AnuncioStatsResponse(
        anuncio_id=anuncio_id,
        status=item.status,
        views_count=item.views_count,
        favorites_count=item.favorites_count,
        fotos_count=len(item.fotos),
        boost_ativo=bool(item.boost_active_until and item.boost_active_until > utc_now()),
        boost_active_until=item.boost_active_until,
    )


@router.post(
    "/{anuncio_id}/favorito",
    response_model=AnuncioFavoriteResponse,
    summary="Alterna favorito (adicionar/remover) do usuário autenticado",
)
async def toggle_favorito(
    anuncio_id: str, current_user: User, repo: Listings
) -> AnuncioFavoriteResponse:
    await _require(repo, anuncio_id)
    favorited, total = await repo.toggle_favorite(anuncio_id, current_user.id, current_user.email)
    return AnuncioFavoriteResponse(
        anuncio_id=anuncio_id,
        user_id=current_user.id,
        is_favorited=favorited,
        favorites_count=total,
    )
