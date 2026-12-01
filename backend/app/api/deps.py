"""Dependências comuns das rotas de negócio."""

from typing import Annotated

from fastapi import Depends, Header, Query, Request

from app.security.jwt import CurrentUser, get_current_user
from app.services import Services


async def get_services(request: Request) -> Services:
    # `async` de propósito: os serviços precisam rodar no event loop (ver domain/store.py).
    services: Services = request.app.state.services
    services.run_due_jobs()
    return services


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
Svc = Annotated[Services, Depends(get_services)]
Idempotent = Depends(_idempotency_key)
Cursor = Annotated[str | None, Query(description="`meta.nextCursor` da página anterior")]
Limit = Annotated[int, Query(ge=1, le=100)]
