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
    ArbitrationOutcome,
    Currency,
    DeliveryMode,
    DepositMethod,
    DisputeReason,
    DisputeStatus,
    MeetupStatus,
    Notification,
    NotificationCategory,
    OfferStatus,
    OrderStatus,
    Party,
    PaymentMethod,
    ProposalStatus,
)
from app.repositories.accounts import DuplicateAccount, PostgresAccountRepository
from app.repositories.chat import PostgresChatRepository
from app.repositories.listings import NewListing, PhotoUpload, SearchFilters
from app.repositories.listings_postgres import PostgresListingRepository
from app.repositories.login_attempts_postgres import PostgresLoginAttemptStore
from app.repositories.notifications import PostgresNotificationRepository
from app.repositories.profiles import PostgresProfileDirectory
from app.repositories.proposals import NewProposal, PostgresProposalRepository
from app.repositories.users import ensure_account
from app.schemas.anuncio import AnuncioPhotoItem
from app.services import Services
from app.services.disputes_postgres import PostgresCases
from app.services.media_sanitizer import sanitize_to_webp_no_exif
from app.services.sales_postgres import PostgresSales
from app.services.storage import OFFERS_BUCKET, StorageError, SupabaseStorage
from app.services.wallet_postgres import PostgresBalances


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


class Clock:
    """Relógio ajustável, para atravessar a janela do encontro e a garantia."""

    def __init__(self) -> None:
        self.shift = timedelta()

    def __call__(self) -> datetime:
        return datetime.now(UTC) + self.shift


async def refused(code: str, action) -> bool:
    try:
        await action
    except ProblemError as exc:
        return exc.code == code
    return False


class Rollback(Exception):
    """Desfaz só o trecho (savepoint) e segue com o resto da conferência."""


async def check_disputes(
    conn: asyncpg.Connection, pool, services: Services, wallet: PostgresBalances,
    order_id: str, buyer: str, seller: str, marker: str,
) -> None:
    """Devolução, disputa, revelia, dupla aprovação e reversão do nível 2 (EDTS-470).

    Os cenários que mexem no dinheiro rodam em savepoints desfeitos; o último (decisão a
    favor do vendedor) fica, porque o resto da conferência espera a venda concluída."""
    cases = PostgresCases(pool, services.ctx, services.notifications)
    mods = [str(uuid.uuid4()), str(uuid.uuid4())]
    for index, mod in enumerate(mods):
        await ensure_account(conn, uuid.UUID(mod), f"{marker}-mod{index}@example.com")
    evidences = ("ev-video-01",)
    ret = {
        "reason": "NAO_LIGA", "description": "O equipamento chegou sem ligar, oxidado.",
        "serial_number": "SN-1", "evidence_ids": evidences,
    }
    amount = (await sales_order(conn, order_id))["amount"]

    async def decide_all(dispute_id: str, outcome: ArbitrationOutcome):
        """Decide até finalizar: a dupla aprovação só vale acima de R$ 500 (ou no estorno)."""
        for mod in mods:
            decision = await cases.decidir(mod, dispute_id, outcome, "Decisão de teste.")
            if decision.finalized:
                return decision
        raise AssertionError("a decisão não finalizou")

    expect(
        await refused("EVIDENCE_REQUIRED", cases.abrir_devolucao(
            buyer, order_id, **{**ret, "evidence_ids": ()})),
        "devolução exige vídeo, série e relato",
    )
    expect(
        await refused("FORBIDDEN", cases.abrir_devolucao(seller, order_id, **ret)),
        "só o comprador pede devolução",
    )

    async def money(user: str) -> int:
        return (await wallet.balance(user)).wallet.brl_available_cents

    # Revelia: o vendedor não responde e a devolução volta o dinheiro ao comprador.
    try:
        async with conn.transaction():
            before = await money(buyer)
            opened = await cases.abrir_devolucao(buyer, order_id, **ret)
            expect(
                opened.reason is DisputeReason.DEVOLUCAO and opened.return_reason == "NAO_LIGA"
                and opened.number.startswith("GAR-") and opened.evidence_ids == evidences
                and opened.seller_responded_at is None,
                "abrir devolução como disputa DEVOLUCAO",
            )
            expect(
                await refused("RETURN_ALREADY_OPEN", cases.abrir_devolucao(buyer, order_id, **ret)),
                "uma devolução aberta por pedido",
            )
            expect(
                await refused("RETURN_PENDING", cases.abrir_reclamacao(
                    buyer, order_id, claim_type="ITEM_DIFERENTE", desired_solution="TROCA",
                    description="Item diferente do anunciado.", evidence_ids=(),
                    request_technician=False)),
                "disputa espera a devolução",
            )
            reports = await cases.laudos(buyer, opened.id)
            expect(
                [r.serial_number_informed for r in reports] == ["SN-1"], "série vira laudo"
            )
            await conn.execute(
                "UPDATE escrow.disputes SET response_deadline = now() - interval '1 minute'"
                " WHERE id = $1", uuid.UUID(opened.id),
            )
            await cases.sweep_revelia()
            decided = await cases.get(buyer, opened.id)
            paid = (await sales_order(conn, order_id))["paid"]
            expect(
                decided.status is DisputeStatus.RESOLVIDA_COMPRADOR and decided.revelia
                and await money(buyer) == before + paid
                and (await wallet.balance(buyer)).wallet.coins_pending == 0,
                "revelia estorna ao comprador e cancela o cashback",
            )
            # Nível 2: o vendedor pede nova rodada e a mesa libera a ele; o comprador paga.
            seller_before = await money(seller)
            await cases.escalonar(seller, opened.id)
            await decide_all(opened.id, ArbitrationOutcome.RELEASE_SELLER)
            final = await cases.get(buyer, opened.id)
            expect(
                final.escalation_level == 2 and final.status is DisputeStatus.RESOLVIDA_VENDEDOR
                and await money(buyer) == before and await money(seller) > seller_before,
                "nível 2 reverte o estorno e libera ao vendedor",
            )
            raise Rollback
    except Rollback:
        pass

    # Saldo insuficiente na reversão: nada muda.
    try:
        async with conn.transaction():
            opened = await cases.abrir_devolucao(buyer, order_id, **ret)
            await conn.execute(
                "UPDATE escrow.disputes SET response_deadline = now() - interval '1 minute'"
                " WHERE id = $1", uuid.UUID(opened.id),
            )
            await cases.sweep_revelia()
            await conn.execute(
                "UPDATE public.brl_wallets SET brl_available_cents = 0 WHERE user_id = $1",
                uuid.UUID(buyer),
            )
            await cases.escalonar(buyer, opened.id)
            expect(
                await refused(
                    "INSUFFICIENT_FUNDS_FOR_REVERSAL",
                    decide_all(opened.id, ArbitrationOutcome.RELEASE_SELLER),
                ),
                "reversão sem saldo dá 409 INSUFFICIENT_FUNDS_FOR_REVERSAL",
            )
            raise Rollback
    except Rollback:
        pass

    # Disputa que fica: evidências, dupla aprovação e liberação ao vendedor.
    claim = await cases.abrir_reclamacao(
        buyer, order_id, claim_type="ITEM_DIFERENTE", desired_solution="ESTORNO_TOTAL",
        description="O item veio diferente do anunciado.", evidence_ids=("ev-2",),
        request_technician=True,
    )
    expect(
        claim.reason is DisputeReason.RECLAMACAO and claim.claim_type == "ITEM_DIFERENTE"
        and claim.desired_solution == "ESTORNO_TOTAL" and claim.request_technician
        and claim.number.startswith("DSP-"),
        "abrir disputa com tipo, solução e técnico",
    )
    expect(
        await refused("DISPUTE_ALREADY_OPEN", cases.abrir_reclamacao(
            buyer, order_id, claim_type="OUTRO", desired_solution="TROCA",
            description="Outra reclamação qualquer.", evidence_ids=(),
            request_technician=False)),
        "uma disputa aberta por pedido",
    )
    expect(
        [d.id for d in await cases.list_for(seller, None, reason=DisputeReason.RECLAMACAO,
                                            order_id=order_id)] == [claim.id]
        and await cases.list_for(buyer, None, reason=DisputeReason.DEVOLUCAO) == [],
        "listar disputas por pedido",
    )
    await cases.add_evidence(
        seller, claim.id, kind="VIDEO", tag=None, text=None, url="https://x.example/v.mp4"
    )
    await cases.add_evidence(buyer, claim.id, kind="TEXT", tag="SERIAL", text="SN-1", url=None)
    answered = await cases.get(seller, claim.id)
    expect(
        answered.status is DisputeStatus.EM_ANALISE_TECNICA and answered.seller_responded_at
        and len(await cases.laudos(buyer, claim.id)) == 2,
        "evidências viram laudos e a resposta do vendedor evita a revelia",
    )
    expect(
        await refused("DISPUTE_NOT_FOUND", cases.add_evidence(
            str(uuid.uuid4()), claim.id, kind="TEXT", tag=None, text="oi", url=None)),
        "evidência só das partes",
    )
    first = await cases.decidir(mods[0], claim.id, ArbitrationOutcome.RELEASE_SELLER, "Conforme.")
    if amount > 50_000:
        expect(
            not first.finalized and first.requires_dual_approval
            and (await cases.get(buyer, claim.id)).status
            is DisputeStatus.AGUARDANDO_DUPLA_APROVACAO,
            "alto valor exige dupla aprovação",
        )
        expect(
            await refused("DISTINCT_SECOND_MODERATOR_REQUIRED", cases.decidir(
                mods[0], claim.id, ArbitrationOutcome.RELEASE_SELLER, "Conforme.")),
            "segundo aprovador diferente",
        )
        first = await cases.decidir(
            mods[1], claim.id, ArbitrationOutcome.RELEASE_SELLER, "Conforme."
        )
    done = await cases.get(buyer, claim.id)
    expect(
        first.finalized and done.status is DisputeStatus.RESOLVIDA_VENDEDOR
        and done.escalation_request_deadline is not None,
        "decisão a favor do vendedor libera a custódia",
    )
    expect(
        await refused("DISPUTE_CLOSED", cases.add_evidence(
            buyer, claim.id, kind="TEXT", tag=None, text="Mais um detalhe.", url=None)),
        "disputa decidida recusa evidência",
    )


async def sales_order(conn: asyncpg.Connection, order_id: str) -> dict:
    row = await conn.fetchrow(
        "SELECT amount_cents, amount_cents - COALESCE(coins_discount_used, 0) AS paid"
        "  FROM escrow.orders WHERE id = $1", uuid.UUID(order_id),
    )
    return {"paid": row["paid"], "amount": row["amount_cents"]}


async def check_sales(
    conn: asyncpg.Connection, repo: PostgresListingRepository, listing_id: str, marker: str
) -> None:
    pool = SingleConnectionPool(conn)
    clock = Clock()
    services = Services(Settings(), clock=clock)
    services.notifications.repository = PostgresNotificationRepository(pool)
    services.proposals.repository = PostgresProposalRepository(pool)
    wallet = PostgresBalances(pool, services.ctx)
    sales = PostgresSales(
        pool, services.ctx, services.notifications, services.proposals, services.gateway,
        services.meetups,
    )
    offer = await services.proposals.repository.offer(listing_id)
    seller, price = offer.seller_id, offer.price_cents
    buyer = str(uuid.uuid4())
    email = f"{marker}-pedido@example.com"

    await wallet.deposit(buyer, email, 5000, DepositMethod.PIX_SANDBOX)
    await wallet.withdraw(buyer, email, 1000, mfa_verified=True)
    money = (await wallet.balance(buyer)).wallet
    expect(money.brl_available_cents == 4000, "depositar e sacar")
    expect(
        await refused(
            "INSUFFICIENT_BALANCE", wallet.withdraw(buyer, email, 4001, mfa_verified=True)
        ),
        "recusar saque maior que o saldo",
    )
    # Moedas para o desconto: lançamento e lote, como uma recompensa gravaria.
    coins = 100
    entry = await conn.fetchval(
        "INSERT INTO public.coin_ledger (user_id, entry_type, delta_available, idempotency_key,"
        " request_hash) VALUES ($1, 'SCANNER_REWARD', $2, $3, $4) RETURNING id",
        uuid.UUID(buyer), coins, f"{marker}-recompensa", "0" * 64,
    )
    await conn.execute(
        "INSERT INTO public.coin_fifo_lots (ledger_id, user_id, initial_amount,"
        " remaining_amount) VALUES ($1, $2, $3, $3)", entry, uuid.UUID(buyer), coins,
    )
    await conn.execute(
        "UPDATE public.wallets SET available_balance = $2 WHERE user_id = $1",
        uuid.UUID(buyer), coins,
    )
    discount = min(coins, services.orders.coin_discount_limit(price))

    quote = await sales.quote(buyer, listing_id)
    expect(
        quote.amount_cents == price and quote.max_coins_discount == discount,
        "resumo do pagamento",
    )

    async def buy(who: str, mail: str, used: int):
        return await sales.checkout(
            who, mail, listing_id, payment_method=PaymentMethod.PIX_SANDBOX,
            expected_amount_cents=price - used, proposal_id=None, coins_discount=used,
        )

    first = await buy(buyer, email, discount)
    state = await wallet.balance(buyer)
    expect(
        first.order.status is OrderStatus.AWAITING_MEETUP
        and first.order.paid_cents == price - discount
        and first.escrow.gateway_transaction_id.startswith("sbx_")
        and state.wallet.brl_available_cents == 4000
        and state.wallet.brl_purchases_held_cents == price - discount
        and state.wallet.coins_available == coins - discount,
        "comprar com desconto sem debitar o saldo",
    )
    rival = str(uuid.uuid4())
    expect(
        await refused("OFFER_NOT_AVAILABLE", buy(rival, f"{marker}-outro@example.com", 0)),
        "não vender duas vezes",
    )
    statement = await wallet.statement(buyer, Currency.COINS, None, None, None)
    spent = next(e for e in statement if e.entry.reference_id == first.order.id)
    expect(
        spent.entry.delta_available == -discount
        and sum(u.amount for u in spent.entry.consumed_lots) == discount,
        "extrato de moedas com o lote consumido",
    )
    expect(await sales.has_order(listing_id, buyer), "pedido libera o chat")

    async def schedule(order_id: str, who: str):
        return await sales.create_meetup(
            who, order_id, scheduled_at=clock() + timedelta(hours=6),
            safe_point_id="catuai-maringa", place_name=None, place_address=None,
            accept_unsafe_place=False, notes="Teste",
        )

    meetup = await schedule(first.order.id, buyer)
    expect(meetup.safe_point_id == "catuai-maringa", "agendar o encontro")
    expect((await sales.get_meetup(seller, meetup.id)).id == meetup.id, "detalhe do encontro")
    expect(await refused("NOT_FOUND", sales.get_meetup(rival, meetup.id)), "encontro só das partes")
    names = await PostgresProfileDirectory(pool).get_many([seller, buyer, "nao-e-uuid"])
    expect(
        names[seller].display_name == "Conta T." and set(names) == {seller, buyer},
        "nome público a partir do perfil",
    )
    expect(
        await refused("MEETUP_ALREADY_ACTIVE", schedule(first.order.id, buyer)),
        "um encontro ativo por pedido",
    )
    cancelled = await sales.cancel(buyer, first.order.id, "Teste de cancelamento")
    state = await wallet.balance(buyer)
    expect(
        cancelled.order.status is OrderStatus.CANCELLED
        and cancelled.meetup.status is MeetupStatus.CANCELADO
        and state.wallet.brl_available_cents == 4000 + price - discount
        and state.wallet.brl_purchases_held_cents == 0
        and state.wallet.coins_available == coins,
        "cancelar devolve o dinheiro e as moedas",
    )
    expect(
        (await services.proposals.repository.offer(listing_id)).status is OfferStatus.ATIVA,
        "reabrir o anúncio",
    )

    second = await buy(buyer, email, 0)
    meetup = await schedule(second.order.id, buyer)
    await sales.confirm_meetup(seller, meetup.id, accept_unsafe_place=False)
    code = await sales.generate_qr(buyer, second.order.id)
    renewed = await sales.generate_qr(buyer, second.order.id)
    expect(renewed.jti != code.jti, "gerar QR Code e revogar o anterior")
    clock.shift = timedelta(hours=6)

    def scan(**source):
        values = {"qr_payload": None, "manual_code": None, "scanned_at": None, **source}
        return sales.confirm_delivery(seller, second.order.id, **values)

    expect(await refused("QR_REVOKED", scan(qr_payload=code.payload)), "recusar QR revogado")
    wrong = "000000" if renewed.manual_code != "000000" else "111111"
    expect(await refused("QR_CODE_INVALID", scan(manual_code=wrong)), "recusar código errado")
    attempts = await conn.fetchval(
        "SELECT failed_attempts FROM escrow.qr_tokens WHERE jti = $1", uuid.UUID(renewed.jti)
    )
    expect(attempts == 1, "gravar a tentativa errada")
    expect(
        await refused("MEETUP_IN_PROGRESS", sales.cancel(buyer, second.order.id, None)),
        "comprador não cancela na janela do encontro",
    )
    delivered = await scan(qr_payload=renewed.payload)
    cashback = delivered.order.cashback_coins
    state = await wallet.balance(buyer)
    expect(
        delivered.order.status is OrderStatus.IN_CUSTODY
        and delivered.escrow.custody_releases_at is not None
        and delivered.meetup.status is MeetupStatus.CONCLUIDO
        and cashback > 0
        and state.wallet.coins_pending == cashback
        and state.next_cashback_release is not None,
        "confirmar a entrega e iniciar a garantia",
    )
    await check_disputes(
        conn, pool, services, wallet, second.order.id, buyer, seller, marker
    )
    expect(
        await refused("ORDER_NOT_CANCELLABLE", sales.cancel(seller, second.order.id, None)),
        "não cancelar depois da entrega",
    )
    # O prazo da garantia é calculado pelo banco: vence-o antes de varrer.
    await conn.execute(
        "UPDATE escrow.escrow_accounts SET custody_releases_at = now() - interval '1 minute'"
        " WHERE order_id = $1", uuid.UUID(second.order.id),
    )
    await sales.release_due()
    await sales.close_completed()
    await sales.close_completed()
    final = await sales.get(buyer, second.order.id)
    state = await wallet.balance(buyer)
    seller_money = (await wallet.balance(seller)).wallet
    expect(
        final.order.status is OrderStatus.COMPLETED
        and state.wallet.coins_pending == 0
        and state.wallet.coins_available == coins + cashback
        and seller_money.brl_available_cents == price
        and seller_money.brl_sales_held_cents == 0
        and (await services.proposals.repository.offer(listing_id)).status
        is OfferStatus.FINALIZADA,
        "liberar a custódia, o cashback e encerrar o anúncio",
    )
    listed = await sales.list_for(buyer, Party.COMPRADOR, None)
    expect({v.order.id for v in listed} == {first.order.id, second.order.id}, "listar pedidos")
    expect(
        [e.code for e in final.order.timeline].count("DELIVERED") == 1, "linha do tempo"
    )
    expect(
        await refused("NOT_FOUND", sales.get(rival, second.order.id)), "pedido é só das partes"
    )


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
    try:
        await repo.update(created.id, {"status": "PAUSADA"}, allowed_status=("RASCUNHO",))
        expect(False, "atualizar só na situação esperada")
    except ProblemError as exc:
        expect(exc.code == "OFFER_NOT_AVAILABLE", "atualizar só na situação esperada")
    expect((await repo.get(created.id)).status == "ATIVA", "UPDATE recusado não altera nada")
    page = await repo.search(SearchFilters(q=marker, limit=1, offset=1))
    expect(page == [], "busca respeita limite e deslocamento")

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
    # A conferência das propostas deixa o anúncio disponível para a compra.
    await check_sales(conn, repo, created.id, marker)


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
        print(f"FALHOU: {type(exc).__name__} {getattr(exc, 'code', '')}: {exc}")
        return 1
    finally:
        await conn.close()


if __name__ == "__main__":
    raise SystemExit(asyncio.run(main()))
