"""Anúncios no PostgreSQL do Supabase (migrations 0001 a 0003, 0007 e 0008).

Todo valor vindo do cliente entra como parâmetro (`$1`, `$2`…), nunca concatenado no SQL.
A conexão do `DATABASE_URL` não passa pela RLS: quem autoriza é a API (ADR-09, 1ª camada).
"""

import json
import logging
import re
import uuid
from datetime import datetime

import asyncpg

from app.core.errors import ProblemError
from app.repositories.listings import Listing, NewListing, PhotoUpload, SearchFilters
from app.schemas.anuncio import AnuncioPhotoItem
from app.services.media_sanitizer import MAX_PHOTOS_PER_LISTING
from app.services.storage import StorageError, SupabaseStorage, public_url

logger = logging.getLogger(__name__)

# `offer_media` não tem colunas de dimensões e tamanho: eles vão no nome do arquivo.
PHOTO_NAME = re.compile(r"_(\d+)x(\d+)_(\d+)\.webp$")

# Antes da migration 0008, o modelo digitado ficava em `offer_specs`, nesta chave reservada.
# Agora vai em `offers.model_or_sku`; a chave só é lida, para os anúncios antigos.
LEGACY_MODEL_KEY = "__modelo_ou_sku"

_SELECT = f"""
SELECT o.id, o.seller_id, o.title, o.description, c.slug AS category, o.brand, o.condition,
       o.price_cents, o.status, o.approx_neighborhood, o.city, o.state,
       ST_Y(o.location_geom) AS latitude, ST_X(o.location_geom) AS longitude,
       o.boost_active_until, o.views_count, o.created_at, o.updated_at,
       (SELECT count(*) FROM public.offer_favorites f WHERE f.offer_id = o.id) AS favorites_count,
       ARRAY(SELECT s.spec_key FROM public.offer_specs s
              WHERE s.offer_id = o.id AND s.spec_key <> '{LEGACY_MODEL_KEY}'
              ORDER BY s.spec_key) AS spec_keys,
       ARRAY(SELECT s.spec_value FROM public.offer_specs s
              WHERE s.offer_id = o.id AND s.spec_key <> '{LEGACY_MODEL_KEY}'
              ORDER BY s.spec_key) AS spec_values,
       COALESCE(o.model_or_sku, (SELECT s.spec_value FROM public.offer_specs s
         WHERE s.offer_id = o.id AND s.spec_key = '{LEGACY_MODEL_KEY}')) AS model_text,
       (SELECT json_agg(json_build_object(
                   'id', m.id, 'path', m.storage_path, 'cover', m.is_cover,
                   'sha256', m.perceptual_hash) ORDER BY m.sort_order, m.created_at)
          FROM public.offer_media m WHERE m.offer_id = o.id) AS media
"""

_FROM = """
  FROM public.offers o
  JOIN public.hardware_categories c ON c.id = o.category_id
"""


def _uuid_or_none(value: str | None) -> uuid.UUID | None:
    try:
        return uuid.UUID(value) if value else None
    except ValueError:
        return None


def _user_uuid(user_id: str) -> uuid.UUID:
    parsed = _uuid_or_none(user_id)
    if parsed is None:
        raise ProblemError(
            422,
            "VALIDATION_ERROR",
            "O banco exige que o id do usuário no token (sub) seja um UUID.",
        )
    return parsed


def _photo(media: dict) -> AnuncioPhotoItem:
    match = PHOTO_NAME.search(media["path"])
    width, height, size = (int(v) for v in match.groups()) if match else (0, 0, 0)
    return AnuncioPhotoItem(
        id=str(media["id"]),
        storage_path=media["path"],
        size_bytes=size,
        width=width,
        height=height,
        sha256_hash=media["sha256"] or "",
        is_cover=media["cover"],
    )


def _boost_error(message: str, coins: int) -> Exception:
    """Traduz as recusas de `private.activate_offer_boost`."""
    if "Insufficient coins" in message:
        return ProblemError(
            409, "INSUFFICIENT_BALANCE", f"Moedas insuficientes: o plano custa {coins}."
        )
    if "is frozen" in message:
        return ProblemError(
            403, "WALLET_FROZEN", "Carteira em análise: o uso está temporariamente restrito."
        )
    if "Idempotency-Key conflict" in message:
        return ProblemError(
            422, "IDEMPOTENCY_KEY_REUSED", "Esta chave já foi usada em outro pedido."
        )
    return RuntimeError(message)


def _like(text: str) -> str:
    escaped = text.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    return f"%{escaped}%"


class PostgresListingRepository:
    def __init__(
        self,
        pool: asyncpg.Pool,
        storage: SupabaseStorage | None = None,
        *,
        supabase_url: str = "",
    ) -> None:
        self.pool = pool
        self.storage = storage
        self.supabase_url = supabase_url

    def _listing(self, row: asyncpg.Record) -> Listing:
        listing_id = str(row["id"])
        distance = row.get("distance_km")
        return Listing(
            id=listing_id,
            seller_id=str(row["seller_id"]),
            titulo=row["title"],
            descricao=row["description"],
            categoria=row["category"],
            marca=row["brand"],
            modelo_ou_sku=row["model_text"],
            condicao=row["condition"],
            preco_centavos=row["price_cents"],
            status=row["status"],
            bairro_aproximado=row["approx_neighborhood"],
            cidade=row["city"],
            estado=row["state"],
            # Anúncio criado fora da API pode não ter localização.
            latitude=row["latitude"] if row["latitude"] is not None else 0.0,
            longitude=row["longitude"] if row["longitude"] is not None else 0.0,
            created_at=row["created_at"],
            updated_at=row["updated_at"],
            specs=dict(zip(row["spec_keys"], row["spec_values"], strict=True)),
            fotos=self._with_urls([_photo(m) for m in json.loads(row["media"] or "[]")]),
            boost_active_until=row["boost_active_until"],
            views_count=row["views_count"],
            favorites_count=row["favorites_count"],
            distancia_km=None if distance is None else round(distance, 2),
        )

    def _with_urls(self, photos: list[AnuncioPhotoItem]) -> list[AnuncioPhotoItem]:
        if self.supabase_url:
            for photo in photos:
                photo.url = public_url(self.supabase_url, photo.storage_path)
        return photos

    @staticmethod
    async def _ensure_user(conn: asyncpg.Connection, user_id: uuid.UUID, email: str | None) -> None:
        """Cria usuário, perfil e carteira na primeira escrita.

        O gatilho da migration 0010 só cobre contas do Supabase Auth, e a API ainda não tem
        cadastro próprio.
        """
        if not await conn.fetchval("SELECT 1 FROM public.users WHERE id = $1", user_id):
            await PostgresListingRepository._insert_user(conn, user_id, email)
        await conn.execute(
            "INSERT INTO public.profiles (user_id, display_name)"
            " SELECT id, left(split_part(email, '@', 1), 120) FROM public.users WHERE id = $1"
            " ON CONFLICT (user_id) DO NOTHING",
            user_id,
        )
        await conn.execute(
            "INSERT INTO public.wallets (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING",
            user_id,
        )

    @staticmethod
    async def _insert_user(
        conn: asyncpg.Connection, user_id: uuid.UUID, email: str | None
    ) -> None:
        if not email:
            raise ProblemError(422, "VALIDATION_ERROR", "O token precisa informar o e-mail.")
        try:
            await conn.execute(
                "INSERT INTO public.users (id, email) VALUES ($1, $2) ON CONFLICT (id) DO NOTHING",
                user_id,
                email,
            )
        except asyncpg.UniqueViolationError as exc:
            raise ProblemError(
                409, "CONFLICT", "Já existe outra conta com o e-mail deste token."
            ) from exc

    @staticmethod
    async def _write_specs(
        conn: asyncpg.Connection, listing_id: uuid.UUID, specs: dict[str, str]
    ) -> None:
        if specs:
            await conn.executemany(
                "INSERT INTO public.offer_specs (offer_id, spec_key, spec_value)"
                " VALUES ($1, $2, $3)",
                [(listing_id, key, value) for key, value in specs.items()],
            )

    async def create(self, seller_id: str, email: str | None, data: NewListing) -> Listing:
        seller = _user_uuid(seller_id)
        async with self.pool.acquire() as conn, conn.transaction():
            category_id = await conn.fetchval(
                "SELECT id FROM public.hardware_categories WHERE slug = $1 AND is_active",
                data.categoria,
            )
            if category_id is None:
                slugs = await conn.fetch(
                    "SELECT slug FROM public.hardware_categories WHERE is_active ORDER BY slug"
                )
                valid = ", ".join(r["slug"] for r in slugs) or "nenhuma cadastrada"
                raise ProblemError(
                    422, "VALIDATION_ERROR", f"Categoria inválida. Categorias aceitas: {valid}."
                )
            await self._ensure_user(conn, seller, email)
            # RB-06: a coluna pública recebe só a posição arredondada (cerca de 1 km).
            listing_id = await conn.fetchval(
                """
                INSERT INTO public.offers (
                    seller_id, category_id, title, description, condition, price_cents, status,
                    brand, location_geom, approx_neighborhood, city, state, published_at,
                    model_or_sku
                ) VALUES (
                    $1, $2, $3, $4, $5::text::public.hardware_condition, $6, 'ATIVA', $7,
                    ST_SetSRID(ST_MakePoint($8, $9), 4326), $10, $11, $12, now(), $13
                ) RETURNING id
                """,
                seller,
                category_id,
                data.titulo,
                data.descricao,
                data.condicao,
                data.preco_centavos,
                data.marca,
                round(data.longitude, 2),
                round(data.latitude, 2),
                data.bairro_aproximado,
                data.cidade,
                data.estado,
                data.modelo_ou_sku or None,
            )
            await self._write_specs(conn, listing_id, data.specs)
            row = await conn.fetchrow(f"{_SELECT} {_FROM} WHERE o.id = $1", listing_id)
        return self._listing(row)

    async def get(self, listing_id: str) -> Listing | None:
        key = _uuid_or_none(listing_id)
        if key is None:
            return None
        row = await self.pool.fetchrow(f"{_SELECT} {_FROM} WHERE o.id = $1", key)
        return self._listing(row) if row else None

    async def add_view(self, listing_id: str) -> Listing | None:
        key = _uuid_or_none(listing_id)
        if key is None:
            return None
        updated = await self.pool.fetchval(
            "UPDATE public.offers SET views_count = views_count + 1"
            " WHERE id = $1 AND status <> 'REMOVIDA' RETURNING id",
            key,
        )
        return await self.get(listing_id) if updated else None

    async def feed(
        self, cursor: str | None, limit: int, categoria: str | None
    ) -> tuple[list[Listing], bool]:
        # Paginação por chave: (impulsionado, criado em, id) do último item recebido.
        # Cursor desconhecido volta para a primeira página.
        rows = await self.pool.fetch(
            f"""
            WITH previous AS (
                SELECT COALESCE(boost_active_until > now(), false) AS boosted, created_at, id
                  FROM public.offers WHERE id = $1
            )
            {_SELECT} {_FROM}
             WHERE o.status = 'ATIVA'
               AND ($2::text IS NULL OR c.slug = $2)
               AND (NOT EXISTS (SELECT 1 FROM previous)
                    OR (COALESCE(o.boost_active_until > now(), false), o.created_at, o.id)
                       < (SELECT boosted, created_at, id FROM previous))
             ORDER BY COALESCE(o.boost_active_until > now(), false) DESC,
                      o.created_at DESC, o.id DESC
             LIMIT $3
            """,
            _uuid_or_none(cursor),
            categoria,
            limit + 1,
        )
        return [self._listing(r) for r in rows[:limit]], len(rows) > limit

    async def search(self, filters: SearchFilters) -> list[Listing]:
        f = filters
        params: list[object] = []

        def bind(value: object) -> str:
            params.append(value)
            return f"${len(params)}"

        where = ["o.status = 'ATIVA'"]
        distance = "NULL::double precision"
        order = "o.created_at DESC"
        if f.categoria:
            where.append(f"c.slug = {bind(f.categoria)}")
        if f.condicao:
            where.append(f"o.condition::text = {bind(f.condicao)}")
        if f.preco_min_centavos is not None:
            where.append(f"o.price_cents >= {bind(f.preco_min_centavos)}")
        if f.preco_max_centavos is not None:
            where.append(f"o.price_cents <= {bind(f.preco_max_centavos)}")
        if f.q:
            pattern = bind(_like(f.q))
            where.append(
                f"(o.title ILIKE {pattern} OR o.model_or_sku ILIKE {pattern}"
                f" OR EXISTS (SELECT 1 FROM public.offer_specs m"
                f" WHERE m.offer_id = o.id AND m.spec_key = '{LEGACY_MODEL_KEY}'"
                f" AND m.spec_value ILIKE {pattern}))"
            )
        if f.lat is not None and f.lon is not None:
            point = (
                f"ST_SetSRID(ST_MakePoint({bind(f.lon)}::float8, {bind(f.lat)}::float8), 4326)"
                "::geography"
            )
            where.append(
                f"ST_DWithin(o.location_geom::geography, {point}, {bind(f.raio_km * 1000)}::float8)"
            )
            distance = f"ST_Distance(o.location_geom::geography, {point}) / 1000"
            order = "distance_km"
        rows = await self.pool.fetch(
            f"{_SELECT}, {distance} AS distance_km {_FROM}"
            f" WHERE {' AND '.join(where)} ORDER BY {order}, o.id"
            f" LIMIT {bind(f.limit)} OFFSET {bind(f.offset)}",
            *params,
        )
        return [self._listing(r) for r in rows]

    async def update(
        self, listing_id: str, changes: dict, *, allowed_status: tuple[str, ...] | None = None
    ) -> Listing:
        key = uuid.UUID(listing_id)
        columns = {
            "titulo": ("title", ""),
            "descricao": ("description", ""),
            "condicao": ("condition", "::text::public.hardware_condition"),
            "preco_centavos": ("price_cents", ""),
            "status": ("status", "::text::public.offer_status"),
        }
        params: list[object] = [key]
        assignments = ["updated_at = now()"]
        for field_name, (column, cast) in columns.items():
            if field_name in changes:
                params.append(changes[field_name])
                assignments.append(f"{column} = ${len(params)}{cast}")
        async with self.pool.acquire() as conn, conn.transaction():
            guard = ""
            if allowed_status is not None:
                params.append(list(allowed_status))
                guard = f" AND status::text = ANY(${len(params)}::text[])"
            # A situação é conferida no próprio UPDATE: sem isso, uma reserva feita entre a
            # leitura e a gravação seria sobrescrita.
            changed = await conn.fetchval(
                f"UPDATE public.offers SET {', '.join(assignments)} WHERE id = $1{guard}"
                " RETURNING id",
                *params,
            )
            if changed is None:
                raise ProblemError(
                    409, "OFFER_NOT_AVAILABLE",
                    "O anúncio mudou de situação. Atualize e tente de novo.",
                )
            if "specs" in changes:
                await conn.execute(
                    "DELETE FROM public.offer_specs WHERE offer_id = $1 AND spec_key <> $2",
                    key,
                    LEGACY_MODEL_KEY,
                )
                await self._write_specs(conn, key, changes["specs"])
            row = await conn.fetchrow(f"{_SELECT} {_FROM} WHERE o.id = $1", key)
        return self._listing(row)

    async def boost(
        self,
        listing_id: str,
        user_id: str,
        email: str | None,
        hours: int,
        coins: int,
        idempotency_key: str,
    ) -> datetime:
        # A função da migration 0008 debita a carteira, grava o extrato e estende o destaque
        # numa só transação. Repetir a mesma chave devolve o resultado sem cobrar de novo.
        user = _user_uuid(user_id)
        try:
            async with self.pool.acquire() as conn, conn.transaction():
                await self._ensure_user(conn, user, email)
                # Trava o anúncio: só o que está ativo recebe destaque (STY018-RN01).
                status = await conn.fetchval(
                    "SELECT status::text FROM public.offers WHERE id = $1 FOR UPDATE",
                    uuid.UUID(listing_id),
                )
                if status != "ATIVA":
                    raise ProblemError(
                        409, "OFFER_NOT_AVAILABLE",
                        "O anúncio mudou de situação. Atualize e tente de novo.",
                    )
                result = await conn.fetchval(
                    "SELECT private.activate_offer_boost($1, $2, $3, $4, $5)::text",
                    uuid.UUID(listing_id),
                    user,
                    hours,
                    coins,
                    idempotency_key,
                )
        except asyncpg.UniqueViolationError as exc:
            raise ProblemError(
                409, "IDEMPOTENCY_IN_PROGRESS", "A requisição original ainda está em processamento."
            ) from exc
        except asyncpg.RaiseError as exc:
            raise _boost_error(str(exc), coins) from exc
        return datetime.fromisoformat(json.loads(result)["boost_active_until"])

    async def add_photos(
        self, listing_id: str, uploads: list[PhotoUpload]
    ) -> list[AnuncioPhotoItem]:
        if self.storage is None:
            raise ProblemError(
                503,
                "STORAGE_NOT_CONFIGURED",
                "O envio de fotos não está configurado: defina SUPABASE_URL e "
                "SUPABASE_SERVICE_ROLE_KEY no backend/.env.",
            )
        key = uuid.UUID(listing_id)
        sent: list[str] = []
        try:
            # Primeiro o arquivo, depois a linha: o banco nunca aponta para algo que não existe.
            for upload in uploads:
                await self.storage.upload(upload.item.storage_path, upload.data)
                sent.append(upload.item.storage_path)
            photos = await self._insert_photos(key, [upload.item for upload in uploads])
        except StorageError as exc:
            logger.warning("Falha ao enviar foto: %s", exc)
            await self._discard(sent)
            raise ProblemError(
                502, "STORAGE_UNAVAILABLE", "Não foi possível guardar as fotos. Tente de novo."
            ) from exc
        except BaseException:
            await self._discard(sent)
            raise
        return self._with_urls(photos)

    async def _insert_photos(
        self, key: uuid.UUID, items: list[AnuncioPhotoItem]
    ) -> list[AnuncioPhotoItem]:
        async with self.pool.acquire() as conn, conn.transaction():
            # Trava o anúncio para dois envios ao mesmo tempo não passarem do limite.
            await conn.execute("SELECT 1 FROM public.offers WHERE id = $1 FOR UPDATE", key)
            current = await conn.fetchrow(
                "SELECT count(*) AS total, COALESCE(max(sort_order) + 1, 0) AS next_order,"
                " COALESCE(bool_or(is_cover), false) AS has_cover"
                " FROM public.offer_media WHERE offer_id = $1",
                key,
            )
            if current["total"] + len(items) > MAX_PHOTOS_PER_LISTING:
                raise ProblemError(
                    422,
                    "VALIDATION_ERROR",
                    f"Máximo de {MAX_PHOTOS_PER_LISTING} fotos por anúncio (ADR-11).",
                )
            photos = [
                item.model_copy(update={"is_cover": not current["has_cover"] and index == 0})
                for index, item in enumerate(items)
            ]
            await conn.executemany(
                "INSERT INTO public.offer_media"
                " (id, offer_id, storage_path, sort_order, is_cover, perceptual_hash)"
                " VALUES ($1, $2, $3, $4, $5, $6)",
                [
                    (
                        uuid.UUID(photo.id),
                        key,
                        photo.storage_path,
                        current["next_order"] + index,
                        photo.is_cover,
                        photo.sha256_hash,
                    )
                    for index, photo in enumerate(photos)
                ],
            )
            await conn.execute("UPDATE public.offers SET updated_at = now() WHERE id = $1", key)
        return photos

    async def _discard(self, paths: list[str]) -> None:
        if not paths:
            return
        try:
            await self.storage.remove(paths)
        except StorageError as exc:
            logger.warning("Arquivos sem uso ficaram no Storage (%s): %s", paths, exc)

    async def toggle_favorite(
        self, listing_id: str, user_id: str, email: str | None
    ) -> tuple[bool, int]:
        key, user = uuid.UUID(listing_id), _user_uuid(user_id)
        async with self.pool.acquire() as conn, conn.transaction():
            removed = await conn.fetchval(
                "DELETE FROM public.offer_favorites WHERE offer_id = $1 AND user_id = $2"
                " RETURNING 1",
                key,
                user,
            )
            if not removed:
                await self._ensure_user(conn, user, email)
                await conn.execute(
                    "INSERT INTO public.offer_favorites (offer_id, user_id) VALUES ($1, $2)"
                    " ON CONFLICT DO NOTHING",
                    key,
                    user,
                )
            total = await conn.fetchval(
                "SELECT count(*) FROM public.offer_favorites WHERE offer_id = $1", key
            )
        return not removed, total

    async def favorites_of(self, user_id: str) -> list[Listing]:
        user = _uuid_or_none(user_id)
        if user is None:
            return []
        rows = await self.pool.fetch(
            f"{_SELECT} {_FROM}"
            " JOIN public.offer_favorites mine ON mine.offer_id = o.id AND mine.user_id = $1"
            " WHERE o.status <> 'REMOVIDA' ORDER BY mine.created_at DESC",
            user,
        )
        return [self._listing(r) for r in rows]
