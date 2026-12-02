"""Configuração lida de variáveis de ambiente (nunca grave segredos no código)."""

from functools import lru_cache
from typing import Literal

from pydantic import Field, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

API_PREFIX = "/api/v1"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    environment: str = "local"
    cors_origins: str = ""

    # Banco Core no Supabase. Vazio = anúncios em memória (somem ao reiniciar).
    database_url: str = Field(default="", repr=False)
    database_pool_max_size: int = Field(default=5, ge=1)

    # Supabase Storage (ADR-11): fotos dos anúncios. A chave secreta fica só no servidor.
    supabase_url: str = ""
    supabase_service_role_key: str = Field(default="", repr=False)

    # Supabase Auth (JWKS tem prioridade sobre o segredo HS256)
    supabase_jwks_url: str = ""
    supabase_jwt_secret: str = ""
    supabase_jwt_audience: str = "authenticated"
    supabase_jwt_issuer: str = ""

    # Login pela API (ADR-18, ADR-21). Sem a chave publicável, `/auth` responde 503.
    supabase_publishable_key: str = ""
    # Segredo do HMAC do CPF: o mesmo em todas as instâncias que usam o mesmo banco.
    cpf_hash_pepper: str = Field(default="", repr=False)
    # Só vale com ENVIRONMENT=local: cria a conta já confirmada, sem enviar e-mail.
    auth_skip_email_confirmation: bool = False
    auth_code_ttl_minutes: int = Field(default=60, ge=1)
    web_url: str = "http://localhost:5173"

    # Cloudflare Turnstile (ADR-21)
    turnstile_secret_key: str = ""
    turnstile_verify_url: str = "https://challenges.cloudflare.com/turnstile/v0/siteverify"
    turnstile_failure_threshold: int = Field(default=3, ge=1)
    turnstile_timeout_seconds: float = 5.0

    # Idempotência (ADR-14): 72 h, alinhado ao tempo máximo offline do app
    idempotency_ttl_hours: int = Field(default=72, ge=1)

    # Carteira, custódia e negociação (parâmetros das regras de negócio)
    custody_days: int = Field(default=7, ge=1)  # PRM-29
    deposit_max_cents: int = Field(default=5_000_000, ge=1)  # teto do depósito simulado
    withdrawal_require_mfa: bool = True
    proposal_ttl_hours: int = Field(default=24, ge=1)  # PRM-50
    proposal_max_counter_rounds: int = Field(default=3, ge=0)  # PRM-51
    reservation_ttl_hours: int = Field(default=48, ge=1)  # proposta aceita e não paga
    meetup_confirmation_hours: int = Field(default=24, ge=1)  # PRM-23
    meetup_tolerance_minutes: int = Field(default=60, ge=1)  # PRM-24
    cashback_coins_per_order: int = Field(default=50, ge=0)
    coin_daily_cap: int = Field(default=200, ge=0)  # ADR-10, PRM-38
    coin_monthly_cap: int = Field(default=3000, ge=0)  # ADR-10, adendo EDTS-455
    coin_lot_days: int = Field(default=365, ge=1)  # ADR-10
    scanner_reward_coins: int = Field(default=20, ge=0)  # `app_config.scanner_reward_coins` (0006)

    # Boost (STY018): plano em horas -> preço em moedas. O servidor define o preço; os valores
    # são os que a tela do web oferece (não há tabela nos documentos).
    boost_prices: dict[int, int] = {24: 20, 72: 50, 168: 100}

    # Pagamento em gateway sandbox (ADR-03) e desconto em moedas no checkout (ADR-10)
    payment_gateway_provider: Literal[
        "ASAAS_SANDBOX", "MERCADOPAGO_SANDBOX", "STRIPE_SANDBOX"
    ] = "ASAAS_SANDBOX"
    stripe_secret_key: str = Field(default="", repr=False)
    coin_discount_max_percent: int = Field(default=15, ge=0, le=99)
    coin_discount_max_coins: int = Field(default=500, ge=0)

    # QR Code Ed25519: 32 bytes em base64. Vazio em `local` gera uma chave temporária.
    qr_signing_private_key: str = Field(default="", repr=False)
    qr_manual_max_attempts: int = Field(default=5, ge=1)
    offline_sync_hours: int = Field(default=72, ge=0)  # ADR-23

    # Garantia, disputa e arbitragem (ADR-06; PRM-29 a PRM-34)
    dispute_response_days: int = Field(default=3, ge=1)  # PRM-30: prazo do vendedor para responder
    dispute_mediation_days: int = Field(default=3, ge=1)  # PRM-31: mediação direta
    dispute_defense_days: int = Field(default=5, ge=1)  # PRM-32: prazo de defesa
    dispute_escalation_request_days: int = Field(default=10, ge=1)  # PRM-33: pedir escalamento
    arbitration_dual_approval_threshold_cents: int = Field(default=50_000, ge=0)  # R$ 500,00
    temp_suspension_default_days: int = Field(default=30, ge=1)  # STY050

    # Rotas até o encontro (ADR-26): Google Routes API, chamada só pelo servidor.
    google_routes_api_key: str = Field(default="", repr=False)
    google_routes_url: str = "https://routes.googleapis.com/directions/v2:computeRoutes"
    google_routes_timeout_seconds: float = Field(default=8.0, gt=0)

    # Anúncios fictícios para testar localmente (ignorado fora de `local`)
    demo_seed: bool = False

    # Scanner IA (ADR-01, ADR-12): URL do microserviço externo (steely-scraper) e Circuit Breaker
    scanner_api_url: str = ""
    scanner_api_token: str = Field(default="", repr=False)
    scanner_timeout_seconds: float = Field(default=10.0, gt=0.1)
    scanner_cb_failure_threshold: int = Field(default=3, ge=1)
    scanner_cb_window_seconds: float = Field(default=60.0, gt=0)
    scanner_cb_open_seconds: float = Field(default=60.0, gt=0)

    # DaaS (ADR-04, ADR-08, ADR-16): Projeto 2 Supabase segregado e token interno de jobs
    database_url_daas: str = Field(default="", repr=False)
    internal_job_token: str = Field(default="", repr=False)

    @model_validator(mode="after")
    def _jwks_from_project(self) -> "Settings":
        # Com o login real, os tokens são assinados pelas chaves do projeto (JWKS), que têm
        # prioridade sobre o segredo HS256 de teste.
        if self.supabase_publishable_key and self.supabase_url and not self.supabase_jwks_url:
            self.supabase_jwks_url = (
                f"{self.supabase_url.rstrip('/')}/auth/v1/.well-known/jwks.json"
            )
        return self

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()
