"""Confere o banco do `DATABASE_URL` e executa o ciclo de um anúncio **sem gravar nada**.

    python scripts/check_database.py

O banco é usado dentro de uma única transação, desfeita no final (ROLLBACK). Com o Storage
configurado, uma imagem de teste é enviada ao bucket e apagada em seguida.
"""

import asyncio
import io
import sys
import uuid
from contextlib import asynccontextmanager
from datetime import UTC, datetime, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import asyncpg
import httpx
from PIL import Image

from app.core.config import Settings
from app.core.database import normalize_dsn
from app.core.errors import ProblemError
from app.domain.models import (
    DeliveryMode,
    Notification,
    NotificationCategory,
    OfferStatus,
    Party,
    ProposalStatus,
)
from app.repositories.accounts import DuplicateAccount, PostgresAccountRepository
from app.repositories.chat import PostgresChatRepository
from app.repositories.listings import NewListing, PhotoUpload, SearchFilters
from app.repositories.listings_postgres import PostgresListingRepository
from app.repositories.login_attempts_postgres import PostgresLoginAttemptStore
from app.repositories.notifications import PostgresNotificationRepository
from app.repositories.proposals import NewProposal, PostgresProposalRepository
from app.schemas.anuncio import AnuncioPhotoItem
from app.services.media_sanitizer import sanitize_to_webp_no_exif
from app.services.storage import OFFERS_BUCKET, StorageError, SupabaseStorage


class SingleConnectionPool:
    """Faz o repositório usar sempre a mesma conexão (e a mesma transação)."""

    def __init__(self, conn: asyncpg.Connection) -> None:
        self.conn = conn

    @asynccontextmanager
    async def acquire(self):
        yield self.conn

    def __getattr__(self, name: str):
        return getattr(self.conn, name)


class FakeStorage:
    """Sem a chave do Storage: confere só o SQL das fotos, sem enviar arquivo."""

    async def upload(self, path: str, data: bytes) -> None:
        pass

    async def remove(self, paths: list[str]) -> None:
        pass


def _test_photo(seller: str, listing_id: str) -> PhotoUpload:
    buffer = io.BytesIO()
    Image.new("RGB", (8, 6), color=(29, 219, 106)).save(buffer, format="PNG")
    webp, width, height, sha256_hex = sanitize_to_webp_no_exif(buffer.getvalue())
    photo_id = str(uuid.uuid4())
    name = f"{photo_id}_{width}x{height}_{len(webp)}.webp"
    item = AnuncioPhotoItem(
        id=photo_id,
        storage_path=f"{OFFERS_BUCKET}/{seller}/{listing_id}/{name}",
        size_bytes=len(webp),
        width=width,
        height=height,
        sha256_hash=sha256_hex,
    )
    return PhotoUpload(item, webp)


def expect(condition: bool, step: str) -> None:
    if not condition:
        raise AssertionError(step)
    print(f"OK  {step}")


async def check_photos(
    repo: PostgresListingRepository, seller: str, listing_id: str, http: httpx.AsyncClient
) -> None:
    real = isinstance(repo.storage, SupabaseStorage)
    upload = _test_photo(seller, listing_id)
    path = upload.item.storage_path
    try:
        [saved] = await repo.add_photos(listing_id, [upload])
        expect(saved.is_cover and saved.url is not None, "salvar foto e gerar link")
        [read] = (await repo.get(listing_id)).fotos
        expect(
            read.model_dump(exclude={"url"}) == saved.model_dump(exclude={"url"}),
            "ler a foto do banco",
        )
        if real:
            downloaded = await http.get(read.url)
            expect(downloaded.content == upload.data, "baixar a imagem pelo link do Storage")
        else:
            try:
                await repo.add_photos(
                    listing_id, [_test_photo(seller, listing_id) for _ in range(6)]
                )
                expect(False, "limite de 6 fotos")
            except ProblemError as exc:
                expect(exc.status == 422, "limite de 6 fotos")
    finally:
        # O ROLLBACK não alcança o Storage: o arquivo de teste é apagado aqui.
        if real:
            await repo.storage.remove([path])


async def check_boost(
    conn: asyncpg.Connection,
    repo: PostgresListingRepository,
    seller: str,
    email: str,
    listing_id: str,
) -> None:
    async def boost(key: str):
        return await repo.boost(listing_id, seller, email, 24, 20, key)

    async def balance() -> int:
        return await conn.fetchval(
            "SELECT available_balance FROM public.wallets WHERE user_id = $1", uuid.UUID(seller)
        )

    try:
        await boost(str(uuid.uuid4()))
        expect(False, "boost sem moedas é recusado")
    except ProblemError as exc:
        expect(exc.code == "INSUFFICIENT_BALANCE", "boost sem moedas é recusado")
    # Moedas só para o teste (o ROLLBACK desfaz): lançamento, lote FIFO e saldo (ADR-10).
    user = uuid.UUID(seller)
    entry = await conn.fetchval(
        "INSERT INTO public.coin_ledger"
        " (user_id, entry_type, delta_available, idempotency_key, request_hash)"
        " VALUES ($1, 'ADMIN_ADJUSTMENT', 100, $2, $3) RETURNING id",
        user,
        str(uuid.uuid4()),
        "0" * 64,
    )
    await conn.execute(
        "INSERT INTO public.coin_fifo_lots (ledger_id, user_id, initial_amount, remaining_amount)"
        " VALUES ($1, $2, 100, 100)",
        entry,
        user,
    )
    await conn.execute(
        "UPDATE public.wallets SET available_balance = 100 WHERE user_id = $1", user
    )
    key = str(uuid.uuid4())
    first = await boost(key)
    expect(await balance() == 80, "boost debita as moedas")
    expect(await boost(key) == first and await balance() == 80, "repetir a chave não cobra de novo")
    expect(await boost(str(uuid.uuid4())) > first and await balance() == 60, "boost acumula")
    remaining = await conn.fetchval(
        "SELECT remaining_amount FROM public.coin_fifo_lots WHERE ledger_id = $1", entry
    )
    expect(remaining == 60, "boost consome o lote FIFO")


async def check_accounts(conn: asyncpg.Connection, seller: str, buyer: str, email: str) -> None:
    pool = SingleConnectionPool(conn)
    accounts = PostgresAccountRepository(pool)
    cpf_hash = uuid.uuid4().hex * 2
    await accounts.complete_signup(seller, cpf_hash, "Conta T.")
    expect(await accounts.taken("ninguem@example.com", cpf_hash), "CPF já em uso")
    expect(await accounts.email_for_cpf(cpf_hash) == email, "achar a conta pelo CPF")
    profile = await accounts.profile(seller)
    expect((profile.display_name, profile.status) == ("Conta T.", "ACTIVE"), "perfil e situação")
    try:
        await accounts.complete_signup(buyer, cpf_hash, "Outra T.")
        expect(False, "recusar CPF repetido")
    except DuplicateAccount:
        expect(True, "recusar CPF repetido")
    await accounts.log_access(seller, "verificacao")
    # Se a auditoria falhasse, a transação estaria abortada e esta consulta daria erro.
    expect(await conn.fetchval("SELECT 1") == 1, "registrar o acesso na auditoria")

    attempts = PostgresLoginAttemptStore(pool)
    await attempts.register_failure(email, "origem")
    expect(await attempts.register_failure(email, "origem") == 2, "contar falhas de login")
    await attempts.block(email, 900)
    expect(890 <= await attempts.blocked_seconds(email) <= 900, "bloquear a conta")
    await attempts.reset(email)
    expect(await attempts.blocked_seconds(email) == 0, "liberar a conta")


async def check_chat(
    conn: asyncpg.Connection, listing_id: str, seller: str, buyer: str, email: str
) -> None:
    chat = PostgresChatRepository(SingleConnectionPool(conn))
    now = datetime.now(UTC)
    thread, created = await chat.create(listing_id, buyer, email, seller, now)
    expect(created and thread.seller_id == seller, "abrir conversa")
    again, created = await chat.create(listing_id, buyer, email, seller, now)
    expect(not created and again.id == thread.id, "uma conversa por anúncio e comprador")
    expect((await chat.find(listing_id, buyer)).id == thread.id, "achar a conversa")
    first = await chat.add_message(thread, buyer, "Ainda está disponível?", now)
    second = await chat.add_message(thread, seller, "Está, sim.", now)
    stored = await chat.messages(thread.id)
    expect(
        [m.content for m in stored] == ["Ainda está disponível?", "Está, sim."]
        and first.seq < second.seq,
        "gravar e ler mensagens em ordem",
    )
    expect((await chat.get(thread.id)).updated_at == second.created_at, "atualizar a conversa")
    expect([t.id for t in await chat.list_for(seller)] == [thread.id], "listar as conversas")
    await chat.mark_read([stored[0]], now)
    expect((await chat.messages(thread.id))[0].read_at == now, "marcar como lida")


async def check_proposals(
    conn: asyncpg.Connection, listing_id: str, seller: str, buyer: str, marker: str
) -> None:
    pool = SingleConnectionPool(conn)
    repo = PostgresProposalRepository(pool)
    now = datetime.now(UTC)
    other = str(uuid.uuid4())

    def new(user: str, amount: int) -> NewProposal:
        return NewProposal(
            offer_id=listing_id, buyer_id=user, buyer_email=f"{marker}-{user[:8]}@example.com",
            seller_id=seller, amount_cents=amount, delivery_mode=DeliveryMode.PONTO_SEGURO,
            trade_description=None, trade_value_cents=0, safe_point_id="catuai-maringa",
            message="Teste",
            expires_at=now + timedelta(hours=24), created_at=now,
        )

    expect((await repo.offer(listing_id)).seller_id == seller, "ler o anúncio para negociar")
    mine = await repo.create(new(buyer, 800))
    expect(mine.status is ProposalStatus.PENDENTE, "criar proposta")
    expect(mine.safe_point_id == "catuai-maringa", "gravar o ponto seguro pelo nome")
    expect(await repo.create(new(buyer, 810)) is None, "uma proposta pendente por comprador")
    rival = await repo.create(new(other, 750))
    listed = await repo.list_for(seller, Party.VENDEDOR, ProposalStatus.PENDENTE, listing_id)
    expect({p.id for p in listed} == {mine.id, rival.id}, "listar as recebidas")
    stale = await repo.get(mine.id)
    countered = await repo.counter(
        mine, 850, "Contra", Party.COMPRADOR, now + timedelta(hours=24), now
    )
    expect(countered.counter_rounds == 1 and countered.amount_cents == 850, "contrapropor")
    expect(await repo.close(stale, ProposalStatus.RECUSADA, now) is None, "recusar leitura antiga")
    accepted, cancelled = await repo.accept(countered, now + timedelta(hours=24), now)
    offer = await repo.offer(listing_id)
    expect(
        accepted.status is ProposalStatus.ACEITA
        and [p.id for p in cancelled] == [rival.id]
        and offer.status is OfferStatus.RESERVADA
        and offer.reserved_for == buyer,
        "aceitar, reservar e cancelar as outras",
    )
    expect((await repo.latest_between(listing_id, buyer)).id == mine.id, "última da conversa")
    _, released = await repo.expire(now + timedelta(hours=25))
    expect(
        listing_id in [r.offer_id for r in released]
        and (await repo.offer(listing_id)).status is OfferStatus.ATIVA
        and (await repo.get(mine.id)).status is ProposalStatus.EXPIRADA,
        "liberar a reserva vencida",
    )
    late = await repo.create(new(other, 760))
    expired, _ = await repo.expire(now + timedelta(hours=26))
    expect(late.id in [p.id for p in expired], "vencer proposta sem resposta")

    notices = PostgresNotificationRepository(pool)
    notices.enqueue(
        Notification(
            id=str(uuid.uuid4()), seq=1, user_id=seller,
            category=NotificationCategory.NEGOCIACOES, type="PROPOSAL_RECEIVED",
            title="Nova proposta recebida", body="Teste", created_at=now,
            reference_type="PROPOSAL", reference_id=mine.id,
        )
    )
    await notices.flush()
    stored = await notices.list_for(seller, NotificationCategory.NEGOCIACOES)
    expect(
        [n.reference_id for n in stored] == [mine.id] and await notices.unread_count(seller) == 1,
        "gravar e ler notificação",
    )
    expect(await notices.mark_read(buyer, stored[0].id, now) is None, "aviso é só do dono")
    expect((await notices.mark_read(seller, stored[0].id, now)).read_at == now, "marcar como lida")
    expect(await notices.mark_all_read(seller, now) == 0, "marcar todas como lidas")


async def check_cycle(
    conn: asyncpg.Connection, storage, supabase_url: str, http: httpx.AsyncClient
) -> None:
    repo = PostgresListingRepository(
        SingleConnectionPool(conn), storage, supabase_url=supabase_url
    )
    seller, buyer = str(uuid.uuid4()), str(uuid.uuid4())
    marker = f"verificacao-{uuid.uuid4().hex}"
    created = await repo.create(
        seller,
        f"{marker}-vendedor@example.com",
        NewListing(
            titulo=f"Anúncio {marker}",
            descricao="Teste",
            categoria="gpu",
            marca="Marca",
            modelo_ou_sku=f"SKU-{marker}",
            condicao="USADO",
            preco_centavos=1000,
            bairro_aproximado="Centro",
            cidade="Maringá",
            estado="PR",
            latitude=-23.4271,
            longitude=-51.9376,
            specs={"VRAM": "8 GB"},
        ),
    )
    expect(created.specs == {"VRAM": "8 GB"} and created.marca == "Marca", "criar anúncio")
    stored = await conn.fetchval(
        "SELECT model_or_sku FROM public.offers WHERE id = $1", uuid.UUID(created.id)
    )
    expect(stored == f"SKU-{marker}", "modelo/SKU na coluna própria")
    accounts = await conn.fetchval(
        "SELECT count(*) FROM public.profiles p JOIN public.wallets w USING (user_id)"
        " WHERE p.user_id = $1",
        uuid.UUID(seller),
    )
    expect(accounts == 1, "perfil e carteira do vendedor")
    expect((created.latitude, created.longitude) == (-23.43, -51.94), "localização aproximada")

    expect((await repo.add_view(created.id)).views_count == 1, "ler e somar visualização")

    first, _ = await repo.feed(None, 1, "gpu")
    expect(len(first) == 1, "feed")
    await repo.feed(first[0].id, 1, "gpu")
    expect(True, "feed com cursor")

    found = await repo.search(
        SearchFilters(
            q=f"SKU-{marker}",
            categoria="gpu",
            condicao="USADO",
            preco_min_centavos=1,
            preco_max_centavos=2000,
            lat=-23.43,
            lon=-51.94,
        )
    )
    expect([i.id for i in found] == [created.id] and found[0].distancia_km == 0, "busca por raio")
    by_title = await repo.search(SearchFilters(q=marker))
    expect([i.id for i in by_title] == [created.id], "busca por texto, sem localização")

    updated = await repo.update(
        created.id,
        {
            "titulo": f"Editado {marker}",
            "descricao": "Nova",
            "condicao": "SEMINOVO",
            "preco_centavos": 900,
            "specs": {"VRAM": "12 GB"},
        },
    )
    expect(
        updated.specs == {"VRAM": "12 GB"}
        and updated.modelo_ou_sku == f"SKU-{marker}"
        and updated.condicao == "SEMINOVO",
        "editar",
    )
    expect((await repo.update(created.id, {"status": "PAUSADA"})).status == "PAUSADA", "pausar")
    await repo.update(created.id, {"status": "ATIVA"})

    await check_boost(conn, repo, seller, f"{marker}-vendedor@example.com", created.id)

    email = f"{marker}-comprador@example.com"
    expect(await repo.toggle_favorite(created.id, buyer, email) == (True, 1), "favoritar")
    expect([i.id for i in await repo.favorites_of(buyer)] == [created.id], "listar favoritos")
    expect(await repo.toggle_favorite(created.id, buyer, email) == (False, 0), "desfavoritar")

    await check_photos(repo, seller, created.id, http)
    # O comprador precisa existir para o teste de CPF repetido.
    await repo.toggle_favorite(created.id, buyer, email)
    await check_accounts(conn, seller, buyer, f"{marker}-vendedor@example.com")
    await check_chat(conn, created.id, seller, buyer, email)
    await check_proposals(conn, created.id, seller, buyer, marker)


async def main() -> int:
    settings = Settings()
    url = settings.database_url
    if not url:
        print("Defina DATABASE_URL no backend/.env (veja .env.example).")
        return 1
    try:
        conn = await asyncpg.connect(normalize_dsn(url), statement_cache_size=0, timeout=15)
    except (OSError, TimeoutError, ValueError, asyncpg.PostgresError) as exc:
        print(f"Não conectou: {type(exc).__name__}: {exc}")
        return 1
    try:
        categories = await conn.fetchval(
            "SELECT count(*) FROM public.hardware_categories WHERE is_active"
        )
        expect(categories > 0, f"conexão ({categories} categorias ativas)")
        async with httpx.AsyncClient(timeout=15) as http:
            supabase_url = settings.supabase_url or "https://exemplo.invalid"
            if settings.supabase_url and settings.supabase_service_role_key:
                storage = SupabaseStorage(
                    settings.supabase_url, settings.supabase_service_role_key, http
                )
            else:
                storage = FakeStorage()
            transaction = conn.transaction()
            await transaction.start()
            try:
                await check_cycle(conn, storage, supabase_url, http)
            finally:
                await transaction.rollback()
        print("Tudo certo. Nada foi gravado (ROLLBACK).")
        if isinstance(storage, FakeStorage):
            print(
                "AVISO: Storage NÃO testado. Defina SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY"
                " no .env para salvar fotos."
            )
        return 0
    except (
        AssertionError,
        ProblemError,
        StorageError,
        httpx.HTTPError,
        asyncpg.PostgresError,
        asyncpg.InterfaceError,
    ) as exc:
        print(f"FALHOU: {type(exc).__name__}: {exc}")
        return 1
    finally:
        await conn.close()


if __name__ == "__main__":
    raise SystemExit(asyncio.run(main()))
