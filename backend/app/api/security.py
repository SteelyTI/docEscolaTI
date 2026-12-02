"""Segurança da conta no app: `/me/security`, `/me/sessions`, `/me/password` e `/me/2fa/*`
(telas 052 a 054; STY007 a STY009)."""

from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, Depends, Request, Response
from pydantic import Field

from app.api.auth import _service
from app.api.deps import User
from app.core.schemas import CamelModel, RequestModel
from app.services.auth import AuthService
from app.services.security import SecurityService

router = APIRouter(prefix="/me", tags=["seguranca"])


def _security(request: Request) -> SecurityService:
    return SecurityService(_service(request))


Security = Annotated[SecurityService, Depends(_security)]
_ = AuthService  # o tipo aparece na dependência de `_service`


class TwoFactorOut(CamelModel):
    enabled: bool
    method: str | None = Field(None, description="`APP` quando ativo")


class SessionOut(CamelModel):
    id: str
    device: str
    kind: str = Field(description="`mobile` ou `desktop`")
    location: str = Field("", description="Vazio: a API não guarda nem mostra o IP")
    last_active_at: datetime
    current: bool


class SecurityOut(CamelModel):
    two_factor: TwoFactorOut
    password_changed_at: datetime | None = None
    sessions: list[SessionOut]


class PasswordIn(RequestModel):
    current_password: str = Field(min_length=1, max_length=128)
    new_password: str = Field(min_length=1, max_length=128)


class SetupIn(RequestModel):
    method: str = Field("APP", pattern="^APP$")


class SetupOut(CamelModel):
    secret: str
    otpauth_url: str


class CodeIn(RequestModel):
    code: str = Field(min_length=6, max_length=6, pattern=r"^\d{6}$")


class DisableIn(CodeIn):
    password: str = Field(min_length=1, max_length=128)


class CodesOut(CamelModel):
    codes: list[str]


def _sessions(views) -> list[SessionOut]:
    return [SessionOut(**v.__dict__) for v in views]


@router.get("/security", response_model=SecurityOut, summary="2FA, senha e sessões")
async def security(user: User, svc: Security) -> SecurityOut:
    data = await svc.overview(user)
    return SecurityOut(
        two_factor=TwoFactorOut(
            enabled=data["two_factor_enabled"], method="APP" if data["two_factor_enabled"] else None
        ),
        password_changed_at=data["password_changed_at"], sessions=_sessions(data["sessions"]),
    )


@router.put(
    "/password", status_code=204, summary="Troca a senha e encerra as outras sessões",
    description="422 `CURRENT_PASSWORD_INVALID`, 422 `PASSWORD_REUSED`, 422 `VALIDATION_ERROR` "
    "(senha fraca).",
)
async def change_password(body: PasswordIn, user: User, svc: Security) -> Response:
    await svc.change_password(user, body.current_password, body.new_password)
    return Response(status_code=204)


@router.delete("/sessions/{session_id}", status_code=204, summary="Encerra uma sessão")
async def end_session(session_id: str, user: User, svc: Security) -> Response:
    await svc.end_session(user, session_id)
    return Response(status_code=204)


@router.delete(
    "/sessions", status_code=204, summary="Encerra todas as sessões, inclusive esta"
)
async def end_all_sessions(user: User, svc: Security) -> Response:
    await svc.end_all_sessions(user)
    return Response(status_code=204)


@router.post("/2fa/setup", response_model=SetupOut, summary="Começa o 2FA: chave e link do app")
async def setup_two_factor(user: User, svc: Security, body: SetupIn | None = None) -> SetupOut:
    enrollment = await svc.setup(user)
    return SetupOut(secret=enrollment.secret, otpauth_url=enrollment.otpauth_url)


@router.post(
    "/2fa/enable", response_model=CodesOut, summary="Confirma o código e ativa o 2FA",
    description="Devolve os 8 códigos de recuperação, mostrados só agora. 422 `CODE_INVALID`.",
)
async def enable_two_factor(body: CodeIn, user: User, svc: Security) -> CodesOut:
    return CodesOut(codes=await svc.enable(user, body.code))


@router.post(
    "/2fa/disable", status_code=204, summary="Desativa o 2FA (senha e código)",
    description="422 `CURRENT_PASSWORD_INVALID` ou `CODE_INVALID`.",
)
async def disable_two_factor(body: DisableIn, user: User, svc: Security) -> Response:
    await svc.disable(user, body.password, body.code)
    return Response(status_code=204)


@router.post(
    "/2fa/recovery-codes", response_model=CodesOut, summary="Gera 8 códigos novos",
    description="Os anteriores deixam de valer. 409 `TWO_FACTOR_DISABLED` sem 2FA ativo.",
)
async def new_recovery_codes(user: User, svc: Security) -> CodesOut:
    return CodesOut(codes=await svc.recovery_codes(user))
