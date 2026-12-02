"""Dependências comuns das rotas de negócio."""

from collections.abc import AsyncIterator
from typing import Annotated

from fastapi import Depends, Header, Query, Request

from app.core.errors import ProblemError
from app.security.jwt import CurrentUser, get_current_user
from app.services import Services

MODERATOR_ROLE = "moderador"
MODERATOR_ROLES = frozenset({MODERATOR_ROLE, "admin"})


async def get_services(request: Request) -> AsyncIterator[Services]:
    # `async` de propósito: os serviços precisam rodar no event loop (ver domain/store.py).
    services: Services = request.app.state.services
    await services.run_request_jobs()
    try:
        yield services
    finally:
        # Grava os avisos enfileirados por serviços síncronos.
        await services.notifications.flush()


async def _require_moderator(
    user: Annotated[CurrentUser, Depends(get_current_user)],
) -> CurrentUser:
    """Mesa de arbitragem (ADR-06): só os papéis `moderador` e `admin` decidem disputas e sanções."""
    if user.role not in MODERATOR_ROLES:
        raise ProblemError(
            403, "MODERATOR_ROLE_REQUIRED", "Esta ação é restrita à mesa de arbitragem."
        )
    return user


async def _idempotency_key(
    idempotency_key: Annotated[
        str,
        Header(
            alias="Idempotency-Key",
            description="UUID v4 por intenção; repita a mesma chave no reenvio (ADR-14).",
        ),
    ],
) -> str:
    """Documenta o cabeçalho no contrato; quem valida é o middleware."""
    return idempotency_key


User = Annotated[CurrentUser, Depends(get_current_user)]
Moderator = Annotated[CurrentUser, Depends(_require_moderator)]
Svc = Annotated[Services, Depends(get_services)]
Idempotent = Depends(_idempotency_key)
Cursor = Annotated[str | None, Query(description="`meta.nextCursor` da página anterior")]
Limit = Annotated[int, Query(ge=1, le=100)]
