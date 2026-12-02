"""Autenticação pela API (telas 01 a 04; ADR-09, ADR-13, ADR-18, ADR-21).

O token de acesso volta no corpo (o web guarda só em memória). O token de renovação fica num
cookie HttpOnly restrito a `/api/v1/auth`, fora do alcance do JavaScript.

O app (React Native) não tem cookie: quem não manda o cabeçalho `Origin` (todo navegador manda
em POST) recebe o token de renovação no corpo e o devolve no corpo de `/auth/refresh` e de
`/auth/logout`. Navegador nunca recebe o token no corpo, para que um script injetado na página
não o leia.
"""

from datetime import date, datetime
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Header, Request, Response
from pydantic import ConfigDict, Field
from pydantic.alias_generators import to_camel

from app.core.config import API_PREFIX
from app.core.correlation import current_correlation_id
from app.core.errors import ProblemError
from app.core.schemas import CamelModel
from app.services.auth import AuthService, SignedIn, SignupData, TwoFactorRequired

REFRESH_COOKIE = "steely_refresh"
COOKIE_PATH = f"{API_PREFIX}/auth"
COOKIE_MAX_AGE = 30 * 24 * 3600


class AuthBody(CamelModel):
    """Sem aparar espaços: a senha é usada exatamente como foi digitada."""

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, extra="forbid")


class LoginBody(AuthBody):
    identifier: str = Field(min_length=3, max_length=254)
    password: str = Field(min_length=1, max_length=128)


class RefreshBody(AuthBody):
    """Só o app usa: o navegador manda o cookie."""

    refresh_token: str | None = Field(default=None, min_length=10, max_length=2048)


class SignupBody(AuthBody):
    full_name: str = Field(max_length=200)
    email: str = Field(max_length=254)
    cpf: str = Field(max_length=20)
    birth_date: date
    password: str = Field(max_length=128)
    accept_terms: bool


class EmailBody(AuthBody):
    email: str = Field(min_length=3, max_length=254)


class VerifyBody(EmailBody):
    code: str = Field(min_length=6, max_length=10)


class ResetBody(AuthBody):
    token: str = Field(min_length=6, max_length=512)
    password: str = Field(max_length=128)


class SessionUser(CamelModel):
    id: str
    display_name: str
    avatar_url: str | None = None


class SessionOut(CamelModel):
    access_token: str
    expires_in: int
    user: SessionUser
    refresh_token: str | None = Field(
        default=None, description="Só para o app, que não tem cookie; o navegador não recebe"
    )


class LoginOut(SessionOut):
    status: Literal["AUTHENTICATED"] = "AUTHENTICATED"


class TwoFactorOut(CamelModel):
    status: Literal["TWO_FACTOR_REQUIRED"] = "TWO_FACTOR_REQUIRED"
    challenge_id: str
    method: Literal["APP"] = "APP"


class TwoFactorBody(AuthBody):
    challenge_id: str = Field(min_length=8, max_length=200)
    code: str = Field(min_length=6, max_length=11)


class CodeSentOut(CamelModel):
    email: str
    expires_at: datetime
    resend_available_at: datetime
    email_confirmed: bool = Field(
        description="Verdadeiro quando a conta já nasce confirmada (modo local, sem e-mail)"
    )


def _check_origin(request: Request, origin: Annotated[str | None, Header()] = None) -> None:
    """Barra pedido de outro site que tente usar o cookie da pessoa (CSRF)."""
    allowed = request.app.state.settings.cors_origin_list
    if origin and allowed and origin not in allowed:
        raise ProblemError(403, "FORBIDDEN", "Origem não autorizada.")


def _service(request: Request) -> AuthService:
    service = getattr(request.app.state, "auth", None)
    if service is None:
        raise ProblemError(
            503,
            "AUTH_NOT_CONFIGURED",
            "O login não está configurado: veja SUPABASE_PUBLISHABLE_KEY no backend/.env.",
        )
    return service


def _client_ip(request: Request) -> str:
    forwarded = request.headers.get("cf-connecting-ip") or request.headers.get("x-forwarded-for")
    if forwarded:
        return forwarded.split(",")[0].strip()
    return request.client.host if request.client else ""


Auth = Annotated[AuthService, Depends(_service)]
Captcha = Annotated[str | None, Header(alias="X-Turnstile-Token")]

router = APIRouter(prefix="/auth", tags=["autenticação"], dependencies=[Depends(_check_origin)])


def _cookie_options(request: Request) -> dict:
    local = request.app.state.settings.environment == "local"
    # Em produção o web (Cloudflare Pages) e a API (Render) são sites diferentes.
    return {"path": COOKIE_PATH, "httponly": True, "secure": not local,
            "samesite": "lax" if local else "none"}


def _is_app(request: Request) -> bool:
    """Navegador sempre manda `Origin` em POST e o JavaScript não consegue tirá-lo."""
    return request.headers.get("origin") is None


def _start_session(request: Request, response: Response, signed: SignedIn) -> dict:
    response.headers["Cache-Control"] = "no-store"
    session = {
        "access_token": signed.session.access_token,
        "expires_in": signed.session.expires_in,
        "user": SessionUser(
            id=signed.session.user_id,
            display_name=signed.profile.display_name,
            avatar_url=signed.profile.avatar_url,
        ),
    }
    if _is_app(request):
        return {**session, "refresh_token": signed.session.refresh_token}
    response.set_cookie(
        REFRESH_COOKIE,
        signed.session.refresh_token,
        max_age=COOKIE_MAX_AGE,
        **_cookie_options(request),
    )
    return session


def _refresh_token(request: Request, body: RefreshBody | None) -> str | None:
    """O app manda no corpo; o navegador, no cookie."""
    return (body.refresh_token if body else None) or request.cookies.get(REFRESH_COOKIE)


@router.post(
    "/login", response_model=LoginOut | TwoFactorOut, response_model_exclude_unset=True,
    summary="Login por e-mail ou CPF",
    description="Com 2FA ativo responde `200 {status: TWO_FACTOR_REQUIRED, challengeId, method}`; "
    "o segundo passo é `POST /auth/login/2fa`.",
)
async def login(
    body: LoginBody, request: Request, response: Response, auth: Auth, captcha: Captcha = None
) -> LoginOut | TwoFactorOut:
    signed = await auth.login(
        body.identifier, body.password, captcha, _client_ip(request), current_correlation_id()
    )
    if isinstance(signed, TwoFactorRequired):
        response.headers["Cache-Control"] = "no-store"
        return TwoFactorOut(
            status="TWO_FACTOR_REQUIRED", challenge_id=signed.challenge_id, method=signed.method
        )
    return LoginOut(status="AUTHENTICATED", **_start_session(request, response, signed))


@router.post(
    "/login/2fa", response_model=LoginOut, response_model_exclude_unset=True,
    summary="Segundo passo do login: código do app ou de recuperação",
    description="`code`: 6 números do aplicativo ou um código de recuperação `XXXXX-XXXXX` "
    "(vale uma vez). 422 `CODE_INVALID`; 401 `TWO_FACTOR_CHALLENGE_EXPIRED` depois de 5 minutos "
    "ou 5 erros.",
)
async def login_two_factor(
    body: TwoFactorBody, request: Request, response: Response, auth: Auth
) -> LoginOut:
    signed = await auth.complete_two_factor(body.challenge_id, body.code)
    return LoginOut(status="AUTHENTICATED", **_start_session(request, response, signed))


@router.post(
    "/reactivate", response_model=LoginOut | TwoFactorOut, response_model_exclude_unset=True,
    summary="Cancela a exclusão da conta dentro da carência e entra",
    description="Mesma conferência do login (e-mail ou CPF e senha). Só vale para conta em "
    "exclusão que ainda está nos 30 dias; o login dessa conta responde "
    "`403 ACCOUNT_IN_GRACE_PERIOD` com `effectiveAt`.",
)
async def reactivate(
    body: LoginBody, request: Request, response: Response, auth: Auth, captcha: Captcha = None
) -> LoginOut | TwoFactorOut:
    signed = await auth.reactivate(
        body.identifier, body.password, captcha, _client_ip(request), current_correlation_id()
    )
    if isinstance(signed, TwoFactorRequired):
        response.headers["Cache-Control"] = "no-store"
        return TwoFactorOut(
            status="TWO_FACTOR_REQUIRED", challenge_id=signed.challenge_id, method=signed.method
        )
    return LoginOut(status="AUTHENTICATED", **_start_session(request, response, signed))


@router.post(
    "/refresh", response_model=SessionOut, response_model_exclude_unset=True,
    summary="Renova a sessão (cookie no navegador, `refreshToken` no corpo no app)",
)
async def refresh(
    request: Request, response: Response, auth: Auth, body: RefreshBody | None = None
) -> SessionOut:
    token = _refresh_token(request, body)
    if not token:
        raise ProblemError(401, "UNAUTHENTICATED", "Sem sessão ativa.")
    signed = await auth.refresh(token)
    return SessionOut(**_start_session(request, response, signed))


@router.post("/logout", status_code=204, summary="Encerra a sessão")
async def logout(
    request: Request,
    auth: Auth,
    authorization: Annotated[str | None, Header()] = None,
    body: RefreshBody | None = None,
) -> Response:
    scheme, _, token = (authorization or "").partition(" ")
    await auth.logout(token if scheme.lower() == "bearer" else None, _refresh_token(request, body))
    response = Response(status_code=204)
    response.delete_cookie(REFRESH_COOKIE, **_cookie_options(request))
    return response


@router.post(
    "/signup", response_model=CodeSentOut, status_code=201, summary="Cria a conta (exige captcha)"
)
async def signup(
    body: SignupBody, request: Request, auth: Auth, captcha: Captcha = None
) -> CodeSentOut:
    sent = await auth.signup(SignupData(**body.model_dump()), captcha, _client_ip(request))
    return CodeSentOut.model_validate(sent)


@router.post(
    "/verify-email", response_model=SessionOut, response_model_exclude_unset=True,
    summary="Confirma o código e entra",
)
async def verify_email(
    body: VerifyBody, request: Request, response: Response, auth: Auth
) -> SessionOut:
    signed = await auth.verify_email(body.email, body.code)
    return SessionOut(**_start_session(request, response, signed))


@router.post("/verify-email/resend", response_model=CodeSentOut, summary="Reenvia o código")
async def resend_code(body: EmailBody, auth: Auth) -> CodeSentOut:
    return CodeSentOut.model_validate(await auth.resend_code(body.email))


@router.post("/recover", status_code=202, summary="Pede o link de recuperação (exige captcha)")
async def recover(
    body: EmailBody, request: Request, auth: Auth, captcha: Captcha = None
) -> Response:
    await auth.recover(body.email, captcha, _client_ip(request))
    return Response(status_code=202)


@router.post("/reset-password", status_code=204, summary="Define a nova senha pelo link")
async def reset_password(body: ResetBody, auth: Auth) -> Response:
    await auth.reset_password(body.token, body.password)
    return Response(status_code=204)
