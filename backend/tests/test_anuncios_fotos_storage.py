"""Fotos dos anúncios no Supabase Storage (ADR-11): cliente HTTP e falhas no envio.

Sem rede e sem banco. O SQL de `offer_media` é conferido por `scripts/check_database.py`.
"""

import json
import uuid

import httpx
import pytest

from app.core.errors import ProblemError
from app.repositories.listings import PhotoUpload
from app.repositories.listings_postgres import PostgresListingRepository
from app.schemas.anuncio import AnuncioPhotoItem
from app.services.storage import StorageError, SupabaseStorage, public_url

PATH = "offers-media/vendedor/anuncio/foto_4x4_10.webp"


def _storage(handler, key: str = "sb_secret_teste") -> SupabaseStorage:
    client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    return SupabaseStorage("https://exemplo.supabase.co/", key, client)


def _upload(path: str = PATH) -> PhotoUpload:
    return PhotoUpload(
        AnuncioPhotoItem(
            id=str(uuid.uuid4()),
            storage_path=path,
            size_bytes=10,
            width=4,
            height=4,
            sha256_hash="0" * 64,
        ),
        b"conteudo",
    )


@pytest.mark.parametrize("key", ["sb_secret_teste", "cabecalho.corpo.assinatura"])
async def test_envia_o_arquivo_com_a_chave_nos_dois_cabecalhos(key):
    seen: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(200, json={})

    await _storage(handler, key=key).upload(PATH, b"conteudo")

    assert str(seen[0].url) == f"https://exemplo.supabase.co/storage/v1/object/{PATH}"
    assert seen[0].headers["apikey"] == key
    assert seen[0].headers["authorization"] == f"Bearer {key}"
    assert seen[0].headers["content-type"] == "image/webp"


async def test_remocao_agrupa_por_bucket():
    bodies: list[dict] = []

    def handler(request: httpx.Request) -> httpx.Response:
        bodies.append(json.loads(request.content))
        return httpx.Response(200, json=[])

    await _storage(handler).remove([PATH])

    assert bodies == [{"prefixes": ["vendedor/anuncio/foto_4x4_10.webp"]}]


def test_link_publico_nao_precisa_de_chave():
    assert public_url("https://exemplo.supabase.co/", PATH) == (
        f"https://exemplo.supabase.co/storage/v1/object/public/{PATH}"
    )


async def test_recusa_do_storage_vira_erro_sem_expor_a_chave():
    storage = _storage(lambda request: httpx.Response(403, text="nao autorizado"))

    with pytest.raises(StorageError) as error:
        await storage.upload(PATH, b"x")

    assert "403" in str(error.value)
    assert "sb_secret" not in str(error.value)


async def test_sem_chave_o_envio_avisa_em_vez_de_perder_a_foto():
    repo = PostgresListingRepository(pool=None)

    with pytest.raises(ProblemError) as error:
        await repo.add_photos(str(uuid.uuid4()), [_upload()])

    assert (error.value.status, error.value.code) == (503, "STORAGE_NOT_CONFIGURED")


async def test_falha_no_meio_apaga_o_que_ja_subiu_e_nao_toca_no_banco():
    calls: list[tuple[str, str]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append((request.method, request.url.path))
        if request.method == "POST" and "segunda" in request.url.path:
            return httpx.Response(500, text="erro")
        return httpx.Response(200, json=[])

    # `pool=None`: qualquer acesso ao banco quebraria o teste.
    repo = PostgresListingRepository(pool=None, storage=_storage(handler))
    uploads = [_upload(), _upload("offers-media/vendedor/anuncio/segunda_4x4_10.webp")]

    with pytest.raises(ProblemError) as error:
        await repo.add_photos(str(uuid.uuid4()), uploads)

    assert (error.value.status, error.value.code) == (502, "STORAGE_UNAVAILABLE")
    assert calls[-1] == ("DELETE", "/storage/v1/object/offers-media")
