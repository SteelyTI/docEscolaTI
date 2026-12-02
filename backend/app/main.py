"""Ponto de entrada: `uvicorn app.main:app`."""

import asyncio
import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager, suppress
from functools import partial

import httpx
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.v1 import router as v1_router
from app.core import database
from app.core.config import API_PREFIX, Settings, get_settings
from app.core.correlation import CorrelationIdMiddleware
from app.core.errors import register_error_handlers
from app.idempotency.middleware import IdempotencyMiddleware
from app.idempotency.postgres_store import PostgresIdempotencyStore
from app.idempotency.store import IdempotencyStore, InMemoryIdempotencyStore
from app.repositories.accounts import AccountRepository, PostgresAccountRepository
from app.repositories.auctions import PostgresAuctionRepository
from app.repositories.chat import PostgresChatRepository
from app.repositories.complaints import PostgresComplaintRepository
from app.repositories.daas import InMemoryDaasRepository, PostgresDaasRepository
from app.repositories.deletions import PostgresDeletionRepository
from app.repositories.esg import PostgresEsgRepository
from app.repositories.listings import InMemoryListingRepository, ListingRepository
from app.repositories.listings_postgres import PostgresListingRepository
from app.repositories.login_attempts_postgres import PostgresLoginAttemptStore
from app.repositories.notifications import PostgresNotificationRepository
from app.repositories.ong import PostgresOngRepository
from app.repositories.profiles import PostgresProfileDirectory
from app.repositories.proposals import PostgresProposalRepository
from app.repositories.reviews import PostgresReviewRepository
from app.repositories.security import PostgresSecurityStore
from app.security.turnstile import (
    CaptchaGate,
    InMemoryLoginAttemptStore,
    LoginAttemptStore,
    TurnstileVerifier,
)
from app.services import Services, demo_seed
from app.services.auth import AuthService
from app.services.base import Clock, utc_now
from app.services.chat import ListingOfferLookup
from app.services.disputes_postgres import PostgresCases
from app.services.orphan_media import OrphanMediaCleaner
from app.services.routes import RoutesClient
from app.services.sales_postgres import PostgresSales
from app.services.storage import SupabaseStorage
from app.services.supabase_auth import SupabaseAuth
from app.services.wallet_postgres import PostgresBalances, PostgresRewards

logger = logging.getLogger("steely")

SWEEP_SECONDS = 60


async def _sweep_database(services: Services, extra_jobs: tuple = ()) -> None:
    """Prazos de negociação, encontro e custódia no banco; faz o papel do `pg_cron` (ADR-16)."""
    while True:
        for job in (
            services.proposals.expire_due,
            services.sales.run_jobs,
            services.cases.sweep_revelia,
            services.auctions.run_jobs,
            *extra_jobs,
        ):
            try:
                await job()
            except Exception:  # uma falha não pode encerrar a varredura
                logger.exception("Falha numa varredura de prazos.")
        await asyncio.sleep(SWEEP_SECONDS)


def create_app(
    settings: Settings | None = None,
    *,
    idempotency_store: IdempotencyStore | None = None,
    login_attempts: LoginAttemptStore | None = None,
    http_client: httpx.AsyncClient | None = None,
    clock: Clock = utc_now,
    listings: ListingRepository | None = None,
    auth_provider: SupabaseAuth | None = None,
    accounts: AccountRepository | None = None,
) -> FastAPI:
    settings = settings or get_settings()
    use_database = listings is None and bool(settings.database_url)

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        if not use_database:
            yield
            return
        # Se o banco não responder, a API não sobe: melhor que gravar em memória sem avisar.
        pool = await database.create_pool(
            settings.database_url, max_size=settings.database_pool_max_size
        )
        daas_pool = None
        if settings.database_url_daas:
            daas_pool = await database.create_pool(
                settings.database_url_daas, max_size=settings.database_pool_max_size
            )
        storage_http = httpx.AsyncClient(timeout=15)
        storage = None
        if settings.supabase_url and settings.supabase_service_role_key:
            storage = SupabaseStorage(
                settings.supabase_url, settings.supabase_service_role_key, storage_http
            )
        app.state.listings = PostgresListingRepository(
            pool, storage, supabase_url=settings.supabase_url
        )
        app.state.daas = PostgresDaasRepository(pool, daas_pool)
        health_checks = {"core_db": partial(database.check, pool)}
        if daas_pool is not None:
            health_checks["daas_db"] = partial(database.check, daas_pool)
        app.state.health_checks = health_checks
        app.state.services.chat.repository = PostgresChatRepository(pool)
        app.state.services.chat.offers = ListingOfferLookup(app.state.listings)
        app.state.services.notifications.repository = PostgresNotificationRepository(pool)
        app.state.services.esg.repository = PostgresEsgRepository(pool)
        app.state.services.ong.repository = PostgresOngRepository(pool)
        app.state.services.proposals.repository = PostgresProposalRepository(pool)
        app.state.services.complaints.repository = PostgresComplaintRepository(pool)
        app.state.services.auctions.repository = PostgresAuctionRepository(pool)
        app.state.services.auctions.sweep_on_request = False
        app.state.services.proposals.expire_on_request = False
        services = app.state.services
        services.balances = PostgresBalances(pool, services.ctx)
        services.rewards = PostgresRewards(pool, services.ctx)
        services.profiles = PostgresProfileDirectory(
            pool, storage, supabase_url=settings.supabase_url
        )
        services.reviews = PostgresReviewRepository(pool)
        services.deletions = PostgresDeletionRepository(pool)
        services.sales = PostgresSales(
            pool,
            services.ctx,
            services.notifications,
            services.proposals,
            services.gateway,
            services.meetups,
        )
        services.cases = PostgresCases(pool, services.ctx, services.notifications)
        if settings.supabase_publishable_key and settings.supabase_url:
            # Contas no banco: o contador de falhas também passa a ser persistente (ADR-21).
            app.state.captcha_gate.attempts = login_attempts or PostgresLoginAttemptStore(pool)
            provider = SupabaseAuth(
                settings.supabase_url,
                settings.supabase_publishable_key,
                storage_http,
                service_key=settings.supabase_service_role_key,
            )
            app.state.auth = AuthService(
                settings,
                provider,
                PostgresAccountRepository(pool),
                app.state.captcha_gate,
                clock,
                security=PostgresSecurityStore(pool),
            )
        # Fotos órfãs + chaves de idempotência no banco (salvo se passado de fora em testes).
        cleaner = OrphanMediaCleaner(pool, storage)
        extra_jobs: list = [cleaner.run]
        if idempotency_store is None:
            persistent = PostgresIdempotencyStore(pool, settings.idempotency_ttl_hours * 3600)
            app.state.idempotency_store = persistent
            extra_jobs.append(persistent.purge_expired)
        sweep = asyncio.create_task(_sweep_database(app.state.services, tuple(extra_jobs)))
        try:
            yield
        finally:
            sweep.cancel()
            with suppress(asyncio.CancelledError):
                await sweep
            await storage_http.aclose()
            if daas_pool is not None:
                await daas_pool.close()
            await pool.close()

    app = FastAPI(
        lifespan=lifespan,
        title="Steely API",
        version="1.0.0",
        summary="Marketplace de hardware de TI reaproveitável com laudo por IA",
        openapi_url=f"{API_PREFIX}/openapi.json",
        docs_url=f"{API_PREFIX}/docs",
        redoc_url=f"{API_PREFIX}/redoc",
    )

    app.state.settings = settings
    # Com `DATABASE_URL`, o repositório só existe depois que o lifespan abre a conexão.
    app.state.listings = None if use_database else listings or InMemoryListingRepository(clock)
    app.state.daas = InMemoryDaasRepository(segregated=bool(settings.database_url_daas))
    app.state.idempotency_store = idempotency_store or InMemoryIdempotencyStore(
        ttl_seconds=settings.idempotency_ttl_hours * 3600
    )
    app.state.captcha_gate = CaptchaGate(
        settings,
        login_attempts or InMemoryLoginAttemptStore(),
        TurnstileVerifier(settings, http_client),
    )

    # Sem banco, o login só existe quando um provedor é injetado (testes).
    app.state.auth = None
    if auth_provider is not None and accounts is not None:
        app.state.auth = AuthService(
            settings, auth_provider, accounts, app.state.captcha_gate, clock
        )

    app.state.services = Services(settings, clock=clock)
    app.state.routes = RoutesClient(settings, http_client)
    if settings.demo_seed and settings.environment == "local":
        demo_seed.seed(app.state.services.offers)

    register_error_handlers(app)

    # O último adicionado é o mais externo: correlação envolve tudo.
    app.add_middleware(IdempotencyMiddleware)
    if settings.cors_origin_list:
        app.add_middleware(
            CORSMiddleware,
            allow_origins=settings.cors_origin_list,
            allow_credentials=True,  # cookie de renovação do login
            allow_methods=["*"],
            allow_headers=["*"],
            expose_headers=["X-Correlation-Id", "Idempotent-Replayed", "Retry-After"],
        )
    app.add_middleware(CorrelationIdMiddleware)

    app.include_router(v1_router, prefix=API_PREFIX)
    return app


app = create_app()
