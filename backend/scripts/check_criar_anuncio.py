"""Confere publicar, editar e foto antes do anúncio (migration 0022) no banco real, sem gravar nada.

Tudo roda numa transação que é desfeita no fim. O Storage é trocado por um de mentira: nenhum
arquivo sobe. Uso, dentro de `backend/`:

    python scripts/check_criar_anuncio.py
"""

import asyncio
import pathlib
import sys
import uuid
from contextlib import asynccontextmanager

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent))

import asyncpg

from app.core.config import Settings
from app.core.database import normalize_dsn
from app.core.errors import ProblemError
from app.repositories.listings import (
    MAX_ACTIVE_OFFERS,
    OfferDraft,
    PhotoUpload,
    SellerAddress,
)
from app.repositories.listings_postgres import PostgresListingRepository
from app.schemas.anuncio import AnuncioPhotoItem


class _OneConnection:
    """Faz o repositório usar a conexão da transação que será desfeita."""

    def __init__(self, conn: asyncpg.Connection) -> None:
        self.conn = conn

    @asynccontextmanager
    async def acquire(self):
        yield self.conn

    def __getattr__(self, name: str):
        return getattr(self.conn, name)


class _FakeStorage:
    def __init__(self) -> None:
        self.sent: list[str] = []

    async def upload(self, path: str, data: bytes, content_type: str = "image/webp") -> None:
        self.sent.append(path)

    async def remove(self, paths: list[str]) -> None:
        return None


def check(ok: bool, label: str) -> None:
    print(("OK    " if ok else "FALHOU"), label)
    if not ok:
        raise SystemExit(1)


async def expect_error(coro, status: int, code: str, label: str) -> None:
    try:
        await coro
    except ProblemError as exc:
        check(exc.status == status and exc.code == code, f"{label} ({exc.status} {exc.code})")
        return
    check(False, f"{label} (não deu erro)")


async def new_user(conn, label: str) -> str:
    uid = uuid.uuid4()
    await conn.execute(
        "INSERT INTO auth.users (id, instance_id, aud, role, email, raw_user_meta_data,"
        " created_at, updated_at) VALUES ($1, '00000000-0000-0000-0000-000000000000',"
        " 'authenticated', 'authenticated', $2, '{}'::jsonb, now(), now())",
        uid, f"{label}-{uid.hex[:8]}@steely.test",
    )
    return str(uid)


def upload(user: str) -> PhotoUpload:
    photo_id = str(uuid.uuid4())
    item = AnuncioPhotoItem(
        id=photo_id, storage_path=f"offers-media/{user}/pending/{photo_id}_64x48_10.webp",
        size_bytes=10, width=64, height=48, sha256_hash="a" * 64,
    )
    return PhotoUpload(item, b"webp")


def draft(media: list[str], defects: list[str] | None = None, **over) -> OfferDraft:
    base = {
        "categoria": "gpu", "titulo": "RTX 3060 de teste", "descricao": "Testada.",
        "operational_state": "FUNCIONA_COM_DEFEITO", "condicao": "DEFEITO_SUCATA",
        "preco_centavos": 150_000, "offer_type": "PECA", "modelo_ou_sku": "RTX 3060",
        "serial_number": "SN123", "min_price_cents": 120_000, "allows_proposals": True,
        "specs": {"8 GB GDDR6": "", "Tempo de uso": "1 a 2 anos"}, "media_ids": media,
        "defect_media_ids": defects or [],
    }
    return OfferDraft(**{**base, **over})


async def main() -> None:
    url = Settings().database_url
    url = url.get_secret_value() if hasattr(url, "get_secret_value") else url
    conn = await asyncpg.connect(normalize_dsn(str(url)), statement_cache_size=0)
    outer = conn.transaction()
    await outer.start()
    try:
        storage = _FakeStorage()
        repo = PostgresListingRepository(_OneConnection(conn), storage)
        seller = await new_user(conn, "vendedor")
        other = await new_user(conn, "outro")

        # ---- endereço
        check(await repo.address_of(seller) is None, "sem endereço cadastrado")
        await conn.execute(
            "INSERT INTO public.user_addresses (user_id, label, approx_neighborhood, city, state,"
            " location_geom, is_default) VALUES ($1, 'Casa', 'Zona 7', 'Maringá', 'PR',"
            " ST_SetSRID(ST_MakePoint(-51.9321, -23.4217), 4326), true)", uuid.UUID(seller),
        )
        address = await repo.address_of(seller)
        check(address is not None and address.neighborhood == "Zona 7" and address.state == "PR"
              and abs(address.latitude + 23.4217) < 1e-6, "endereço padrão do vendedor")
        check(await repo.address_of("não-é-uuid") is None, "id inválido não derruba")

        # ---- foto antes do anúncio
        photos = [upload(seller) for _ in range(3)]
        saved = [await repo.stage_media(seller, p) for p in photos]
        check(len(storage.sent) == 3, "as fotos foram para o Storage")
        row = await conn.fetchrow(
            "SELECT offer_id, uploaded_by, is_defect_photo FROM public.offer_media WHERE id = $1",
            uuid.UUID(saved[0].id),
        )
        check(row["offer_id"] is None and str(row["uploaded_by"]) == seller and not row["is_defect_photo"],
              "foto pendente: sem anúncio, com dono")
        stranger_photo = await repo.stage_media(other, upload(other))

        # ---- publicar
        wrong = SellerAddress("Zona 7", "Maringá", "PR", -23.4217, -51.9321)
        await expect_error(
            repo.publish(seller, None, draft([stranger_photo.id]), wrong),
            422, "VALIDATION_ERROR", "foto de outra pessoa não vale",
        )
        await expect_error(
            repo.publish(seller, None, draft([saved[0].id, saved[0].id]), wrong),
            422, "VALIDATION_ERROR", "foto repetida no mesmo anúncio",
        )
        await expect_error(
            repo.publish(seller, None, draft([str(uuid.uuid4())]), wrong),
            422, "VALIDATION_ERROR", "foto que não existe",
        )
        await expect_error(
            repo.publish(seller, None, draft(["não-é-uuid"]), wrong),
            422, "VALIDATION_ERROR", "id de foto inválido",
        )
        await expect_error(
            repo.publish(seller, None, draft([saved[0].id], categoria="inexistente"), wrong),
            422, "VALIDATION_ERROR", "categoria inválida",
        )
        listing = await repo.publish(
            seller, None, draft([saved[0].id, saved[1].id], [saved[2].id]), address
        )
        check(listing.status == "ATIVA" and listing.operational_state == "FUNCIONA_COM_DEFEITO",
              "anúncio nasce ativo com o estado exato")
        check(listing.categoria == "gpu" and listing.bairro_aproximado == "Zona 7"
              and listing.cidade == "Maringá" and listing.latitude == -23.42
              and listing.longitude == -51.93, "localização aproximada vem do endereço (RB-06)")
        check(listing.specs == {"8 GB GDDR6": "", "Tempo de uso": "1 a 2 anos"}, "especificações gravadas")
        offer = await conn.fetchrow(
            "SELECT offer_type::text AS t, serial_number, min_price_cents, allows_proposals,"
            " model_or_sku FROM public.offers WHERE id = $1", uuid.UUID(listing.id),
        )
        check((offer["t"], offer["serial_number"], offer["min_price_cents"],
               offer["allows_proposals"], offer["model_or_sku"])
              == ("PECA", "SN123", 120_000, True, "RTX 3060"), "tipo, série, mínimo e modelo gravados")
        media = await conn.fetch(
            "SELECT id, sort_order, is_cover, is_defect_photo FROM public.offer_media"
            " WHERE offer_id = $1 ORDER BY sort_order", uuid.UUID(listing.id),
        )
        check([(m["sort_order"], m["is_cover"], m["is_defect_photo"]) for m in media]
              == [(0, True, False), (1, False, False), (2, False, True)],
              "fotos ligadas: capa na primeira e a do defeito marcada")
        await expect_error(
            repo.publish(seller, None, draft([saved[0].id]), address),
            422, "VALIDATION_ERROR", "foto já usada em outro anúncio",
        )

        # ---- editar e ciclo de vida
        updated = await repo.update(
            listing.id, {"operational_state": "FUNCIONA", "condicao": "USADO", "titulo": "RTX 3060 8GB"}
        )
        check(updated.operational_state == "FUNCIONA" and updated.condicao == "USADO"
              and updated.titulo == "RTX 3060 8GB", "editar o estado e o título")
        check(updated.updated_at >= listing.updated_at, "a versão (updated_at) não volta")
        mine = await repo.by_seller(seller, only_active=False)
        check([i.id for i in mine] == [listing.id], "meus anúncios")
        await repo.update(listing.id, {"status": "CANCELADA"})
        check(await repo.by_seller(seller, only_active=False) == [], "cancelado sai dos meus anúncios")
        check(await repo.add_view(listing.id) is None, "cancelado não conta visualização")

        # ---- limite de anúncios ativos
        category = await conn.fetchval("SELECT id FROM public.hardware_categories WHERE slug = 'gpu'")
        for n in range(MAX_ACTIVE_OFFERS):
            await conn.execute(
                "INSERT INTO public.offers (seller_id, category_id, title, condition, price_cents,"
                " city, state, status) VALUES ($1, $2, $3, 'USADO', 1000, 'Maringá', 'PR', 'ATIVA')",
                uuid.UUID(seller), category, f"Anúncio de teste {n}",
            )
        await expect_error(
            repo.publish(seller, None, draft([]), address), 422, "OFFER_LIMIT_REACHED",
            "passou de 20 anúncios ativos",
        )
    finally:
        await outer.rollback()
        await conn.close()
    print("Tudo desfeito (rollback).")


asyncio.run(main())
