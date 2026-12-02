"""Erros no padrão RFC 9457 (application/problem+json) — ADR-13.

Campos: type, title, status, detail, instance, code (estável), correlationId e errors[].
"""

from http import HTTPStatus
from typing import Any

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field
from pydantic.alias_generators import to_camel
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.core.correlation import current_correlation_id

PROBLEM_JSON = "application/problem+json"
PROBLEM_TYPE_BASE = "https://steely.app/problems"

# Códigos fixados no ADR-13 (mais os genéricos usados pela fundação).
CODES = {
    "AUCTION_ENDED", "BID_TOO_LOW", "BID_OUTDATED", "ALREADY_LEADING",
    "INSUFFICIENT_COINS_HOLD", "IDEMPOTENCY_KEY_REQUIRED", "IDEMPOTENCY_KEY_REUSED",
    "IDEMPOTENCY_IN_PROGRESS", "OFFER_NOT_AVAILABLE", "QR_EXPIRED", "QR_SIGNATURE_INVALID",
    "RETURN_WINDOW_CLOSED", "RATE_LIMITED", "CAPTCHA_REQUIRED", "PII_OR_CONTACT_DETECTED",
    "ACCOUNT_IN_GRACE_PERIOD",
    "UNAUTHENTICATED", "TOKEN_EXPIRED", "VALIDATION_ERROR", "NOT_FOUND", "FORBIDDEN",
    "METHOD_NOT_ALLOWED", "BAD_REQUEST", "CONFLICT", "NOT_IMPLEMENTED",
    "CAPTCHA_UNAVAILABLE", "INTERNAL_ERROR",
    # Carteira, negociação e entrega (EDTS-411)
    "INSUFFICIENT_BALANCE", "WALLET_FROZEN", "MFA_REQUIRED", "DEPOSIT_LIMIT_EXCEEDED",
    "CHAT_READ_ONLY", "OWN_OFFER", "PRICE_CHANGED",
    "PROPOSAL_BELOW_MINIMUM", "PROPOSAL_ALREADY_PENDING", "PROPOSAL_NOT_PENDING",
    "PROPOSAL_NOT_YOUR_TURN", "PROPOSAL_NOT_ACCEPTED", "PROPOSALS_NOT_ALLOWED",
    "TRADE_NOT_ALLOWED", "COUNTER_LIMIT_REACHED", "UNSAFE_PLACE_NOT_ACCEPTED",
    "MEETUP_ALREADY_ACTIVE", "MEETUP_NOT_CONFIRMED", "MEETUP_WINDOW_CLOSED",
    "QR_ALREADY_USED", "QR_REVOKED", "QR_NOT_YET_VALID", "QR_ORDER_MISMATCH",
    "QR_CODE_INVALID", "QR_SIGNING_UNAVAILABLE", "MEETUP_IN_PROGRESS",
    "COIN_DISCOUNT_LIMIT_EXCEEDED",
    # Garantia, disputa, arbitragem e denúncias (EDTS-446)
    "DISPUTE_WINDOW_EXPIRED", "DISPUTE_ALREADY_OPEN", "DISPUTE_NOT_OPEN",
    "EVIDENCE_INCOMPLETE", "MODERATOR_ROLE_REQUIRED", "MODERATOR_ID_REQUIRED",
    "DISTINCT_SECOND_MODERATOR_REQUIRED", "DECISION_ALREADY_FINALIZED",
    "DISPUTE_NOT_READY_FOR_DECISION", "ESCALATION_WINDOW_CLOSED", "ESCALATION_NOT_ALLOWED",
    "COMPLAINT_NOT_PROCEDENTE", "SANCTION_ALREADY_FINALIZED",
    "INSUFFICIENT_FUNDS_FOR_REVERSAL",
    # Contrato em inglês de devolução e disputa (app mobile, EDTS-470)
    "RETURN_ALREADY_OPEN", "RETURN_PENDING", "RETURN_NOT_FOUND", "DISPUTE_NOT_FOUND",
    "DISPUTE_CLOSED", "ORDER_NOT_DELIVERED", "WARRANTY_EXPIRED", "EVIDENCE_REQUIRED",
    "EVIDENCE_TOO_LARGE", "EVIDENCE_TOO_LONG", "ORDER_NOT_FOUND", "NOT_ORDER_BUYER",
    "ORDER_NOT_IN_CUSTODY", "NOT_ORDER_SELLER", "RETURN_CLOSED", "RETURN_ALREADY_ANSWERED",
    # Avaliações (STY012)
    "REVIEW_NOT_ALLOWED", "REVIEW_ALREADY_EXISTS",
    # Fotos dos anúncios no Storage (ADR-11)
    "STORAGE_NOT_CONFIGURED", "STORAGE_UNAVAILABLE", "PAYLOAD_TOO_LARGE",
    # Cadastro, login e recuperação (STY001, STY002, STY005)
    "LOGIN_LOCKED", "INVALID_CREDENTIALS", "ACCOUNT_NOT_VERIFIED", "ACCOUNT_SUSPENDED",
    "EMAIL_OR_CPF_IN_USE", "CODE_INVALID", "CODE_EXPIRED", "LINK_INVALID",
    "PASSWORD_REUSED", "AUTH_NOT_CONFIGURED", "AUTH_UNAVAILABLE",
    # Ciclo de vida do anúncio (STY019, STYG)
    "OFFER_INVALID_STATUS", "OFFER_HAS_SCHEDULE", "OFFER_IN_AUCTION", "OFFER_HAS_ACTIVE_LINKS",
    "OFFER_LIMIT_REACHED", "OFFER_VERSION_CONFLICT", "ADDRESS_REQUIRED",
    # Exclusão de conta (STY010)
    "ACTIVE_ORDER_OR_ESCROW_BLOCKS_DELETION", "ACTIVE_AUCTION_BLOCKS_DELETION",
    "NON_ZERO_COIN_BALANCE_BLOCKS_DELETION",
    # ESG e ONG (EDTS-445)
    "INVALID_PERIOD", "REQUEST_NOT_FOUND", "OFFER_NOT_FOUND", "REQUEST_FULFILLED",
    "ITEM_NOT_AVAILABLE", "ITEM_NOT_COMPATIBLE",
    # Leilões e lances (STY037)
    "AUCTION_NOT_FOUND", "AUCTION_NOT_STARTED", "AUCTION_ALREADY_EXISTS", "OWN_AUCTION",
    "ELIGIBILITY_FAILED",
    # Gateway de pagamento sandbox (ADR-03)
    "PAYMENT_GATEWAY_ERROR",
}


class FieldError(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)

    field: str
    message: str
    code: str | None = None


class Problem(BaseModel):
    """Corpo de erro RFC 9457, usado no contrato OpenAPI."""

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)

    type: str = Field(examples=[f"{PROBLEM_TYPE_BASE}/bid-too-low"])
    title: str
    status: int
    detail: str | None = None
    instance: str | None = None
    code: str = Field(examples=["BID_TOO_LOW"])
    correlation_id: str
    errors: list[FieldError] = []


class ProblemError(Exception):
    """Levante em qualquer ponto para devolver um problem+json."""

    def __init__(
        self,
        status: int,
        code: str,
        detail: str | None = None,
        *,
        title: str | None = None,
        errors: list[dict[str, Any]] | None = None,
        headers: dict[str, str] | None = None,
        extensions: dict[str, Any] | None = None,
    ) -> None:
        super().__init__(detail or code)
        self.status = status
        self.code = code
        self.detail = detail
        self.title = title
        self.errors = errors or []
        self.headers = headers or {}
        self.extensions = extensions or {}


def _default_title(status: int) -> str:
    try:
        return HTTPStatus(status).phrase
    except ValueError:
        return "Error"


def problem_response(
    status: int,
    code: str,
    detail: str | None = None,
    *,
    instance: str | None = None,
    title: str | None = None,
    errors: list[dict[str, Any]] | None = None,
    headers: dict[str, str] | None = None,
    correlation_id: str | None = None,
    extensions: dict[str, Any] | None = None,
) -> JSONResponse:
    body = {
        **(extensions or {}),
        "type": f"{PROBLEM_TYPE_BASE}/{code.lower().replace('_', '-')}",
        "title": title or _default_title(status),
        "status": status,
        "detail": detail,
        "instance": instance,
        "code": code,
        "correlationId": correlation_id or current_correlation_id(),
        "errors": errors or [],
    }
    return JSONResponse(
        {k: v for k, v in body.items() if v is not None},
        status_code=status,
        media_type=PROBLEM_JSON,
        headers=headers,
    )


_HTTP_CODES = {
    400: "BAD_REQUEST", 401: "UNAUTHENTICATED", 403: "FORBIDDEN", 404: "NOT_FOUND",
    405: "METHOD_NOT_ALLOWED", 409: "CONFLICT", 422: "VALIDATION_ERROR", 429: "RATE_LIMITED",
    501: "NOT_IMPLEMENTED",
}


def register_error_handlers(app: FastAPI) -> None:
    @app.exception_handler(ProblemError)
    async def _problem(request: Request, exc: ProblemError) -> JSONResponse:
        return problem_response(
            exc.status, exc.code, exc.detail, instance=request.url.path,
            title=exc.title, errors=exc.errors, headers=exc.headers,
            extensions=exc.extensions,
        )

    @app.exception_handler(StarletteHTTPException)
    async def _http(request: Request, exc: StarletteHTTPException) -> JSONResponse:
        code = _HTTP_CODES.get(exc.status_code, "INTERNAL_ERROR" if exc.status_code >= 500 else "BAD_REQUEST")
        detail = exc.detail if isinstance(exc.detail, str) else None
        return problem_response(
            exc.status_code, code, detail, instance=request.url.path,
            headers=dict(exc.headers) if exc.headers else None,
        )

    @app.exception_handler(RequestValidationError)
    async def _validation(request: Request, exc: RequestValidationError) -> JSONResponse:
        errors = [
            {
                "field": ".".join(str(p) for p in e["loc"]),
                "message": e["msg"],
                "code": e["type"],
            }
            for e in exc.errors()
        ]
        return problem_response(
            422, "VALIDATION_ERROR", "Um ou mais campos são inválidos.",
            instance=request.url.path, errors=errors,
        )

    @app.exception_handler(Exception)
    async def _unexpected(request: Request, exc: Exception) -> JSONResponse:
        # Detalhes internos nunca vazam para o cliente; o correlationId liga ao log.
        # Este handler roda fora do middleware de correlação: o id vem do request.state.
        cid = getattr(request.state, "correlation_id", "") or current_correlation_id()
        response = problem_response(
            500, "INTERNAL_ERROR", "Erro interno. Informe o correlationId ao suporte.",
            instance=request.url.path, correlation_id=cid,
        )
        response.headers["X-Correlation-Id"] = cid
        return response


PROBLEM_RESPONSES: dict[int | str, dict[str, Any]] = {
    status: {"model": Problem, "description": desc, "content": {PROBLEM_JSON: {}}}
    for status, desc in {
        400: "Requisição malformada ou cabeçalho obrigatório ausente",
        401: "Sem autenticação válida",
        403: "Acesso bloqueado",
        404: "Não encontrado",
        409: "Conflito de estado, concorrência ou idempotência",
        422: "Validação de campo ou regra de negócio violada",
        429: "Limite de taxa excedido (Retry-After)",
    }.items()
}
