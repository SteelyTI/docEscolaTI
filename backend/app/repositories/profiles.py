"""Nome público das pessoas, para as telas que mostram a outra parte (chat e `/me`).

Só o nome de exibição sai daqui: e-mail, CPF e telefone nunca.
"""

import uuid
from dataclasses import dataclass
from typing import Protocol

import asyncpg

FALLBACK_NAME = "Usuário Steely"


@dataclass(frozen=True)
class PublicProfile:
    display_name: str
    avatar_url: str | None = None
    verified: bool = False  # KYC verificado (`users.kyc_verified`)


class ProfileDirectory(Protocol):
    async def get_many(self, user_ids: list[str]) -> dict[str, PublicProfile]:
        """Só devolve quem tem perfil; quem não tem fica de fora."""


class InMemoryProfileDirectory:
    """Sem banco não há cadastro de perfis: os testes preenchem `profiles` à mão."""

    def __init__(self) -> None:
        self.profiles: dict[str, PublicProfile] = {}

    async def get_many(self, user_ids: list[str]) -> dict[str, PublicProfile]:
        return {i: self.profiles[i] for i in user_ids if i in self.profiles}


class PostgresProfileDirectory:
    def __init__(self, pool: asyncpg.Pool) -> None:
        self.pool = pool

    async def get_many(self, user_ids: list[str]) -> dict[str, PublicProfile]:
        keys = []
        for value in user_ids:
            try:
                keys.append(uuid.UUID(value))
            except ValueError:
                continue
        if not keys:
            return {}
        rows = await self.pool.fetch(
            "SELECT p.user_id, p.display_name, COALESCE(u.kyc_verified, false) AS verified"
            "  FROM public.profiles p LEFT JOIN public.users u ON u.id = p.user_id"
            " WHERE p.user_id = ANY($1::uuid[])",
            keys,
        )
        # `avatar_path` é um caminho no Storage; ainda não há upload de foto de perfil.
        return {
            str(r["user_id"]): PublicProfile(r["display_name"], verified=r["verified"])
            for r in rows
        }
