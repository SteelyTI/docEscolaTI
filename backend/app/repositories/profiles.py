"""Nome público das pessoas, para as telas que mostram a outra parte (chat e `/me`).

Só o nome de exibição sai daqui: e-mail, CPF e telefone nunca.
"""

import logging
import uuid
from dataclasses import dataclass, replace
from datetime import UTC, datetime, timedelta
from typing import Protocol

import asyncpg

from app.core.errors import ProblemError
from app.services.storage import OFFERS_BUCKET, StorageError, SupabaseStorage, public_url

logger = logging.getLogger(__name__)

FALLBACK_NAME = "Usuário Steely"


@dataclass(frozen=True)
class PublicProfile:
    display_name: str
    avatar_url: str | None = None
    verified: bool = False  # KYC verificado (`users.kyc_verified`)
    bio: str | None = None
    trust_score: int | None = None  # `users.trust_score` (0 a 100), arredondado
    average: float | None = None  # média das avaliações (`profiles.reputation_avg`)
    reviews: int = 0  # `profiles.total_reviews`
    deals: int = 0  # pedidos concluídos, como comprador ou vendedor
    member_since: datetime | None = None  # `users.created_at`
    updated_at: datetime | None = None  # base da `version` da edição (`profiles.updated_at`)
    two_factor_enabled: bool = False  # fator TOTP verificado no Supabase Auth (`auth.mfa_factors`)

    @property
    def version(self) -> int:
        return int(self.updated_at.timestamp() * 1000) if self.updated_at else 0


def version_conflict() -> ProblemError:
    return ProblemError(
        409, "CONFLICT", "O perfil mudou. Seu perfil foi alterado em outro aparelho."
    )


class ProfileDirectory(Protocol):
    async def get_many(self, user_ids: list[str]) -> dict[str, PublicProfile]:
        """Só devolve quem tem perfil; quem não tem fica de fora."""

    async def update(
        self, user_id: str, *, display_name: str, bio: str | None, version: int | None
    ) -> PublicProfile:
        """Grava nome e bio. 409 `CONFLICT` se `version` não bate com a atual; 404 sem perfil."""

    async def set_avatar(self, user_id: str, webp: bytes, sha256: str) -> PublicProfile:
        """Guarda a foto (já em WebP, sem EXIF) e aponta o perfil para ela."""


class InMemoryProfileDirectory:
    """Sem banco não há cadastro de perfis: os testes preenchem `profiles` à mão."""

    def __init__(self) -> None:
        self.profiles: dict[str, PublicProfile] = {}
        self._tick = 0

    async def get_many(self, user_ids: list[str]) -> dict[str, PublicProfile]:
        return {i: self.profiles[i] for i in user_ids if i in self.profiles}

    def _touch(self, user_id: str, **changes) -> PublicProfile:
        current = self.profiles.get(user_id)
        if current is None:
            raise ProblemError(404, "NOT_FOUND", "Perfil não encontrado.")
        self._tick += 1
        updated = replace(current, updated_at=datetime(2026, 1, 1, tzinfo=UTC)
                          + timedelta(seconds=self._tick), **changes)
        self.profiles[user_id] = updated
        return updated

    async def update(self, user_id, *, display_name, bio, version):
        current = self.profiles.get(user_id)
        if current is not None and version is not None and version != current.version:
            raise version_conflict()
        return self._touch(user_id, display_name=display_name, bio=bio)

    async def set_avatar(self, user_id, webp, sha256):
        return self._touch(user_id, avatar_url=f"https://avatars.invalid/{user_id}/{sha256}.webp")


class PostgresProfileDirectory:
    def __init__(
        self, pool: asyncpg.Pool, storage: SupabaseStorage | None = None, supabase_url: str = ""
    ) -> None:
        self.pool = pool
        self.storage = storage
        self.supabase_url = supabase_url

    def _avatar_url(self, path: str | None) -> str | None:
        return public_url(self.supabase_url, path) if path and self.supabase_url else None

    async def _two_factor(self, keys: list[uuid.UUID]) -> set[uuid.UUID]:
        """Quem tem fator TOTP verificado no Supabase Auth. Se a API não puder ler o schema
        `auth`, o perfil sai mesmo assim, só sem o aviso de 2FA."""
        try:
            rows = await self.pool.fetch(
                "SELECT DISTINCT user_id FROM auth.mfa_factors"
                " WHERE user_id = ANY($1::uuid[]) AND status = 'verified'",
                keys,
            )
        except asyncpg.PostgresError:
            logger.warning("Sem acesso a auth.mfa_factors: twoFactorEnabled sai falso.")
            return set()
        return {r["user_id"] for r in rows}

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
            "SELECT p.user_id, p.display_name, p.bio, p.avatar_path, p.reputation_avg,"
            " p.total_reviews, p.updated_at, COALESCE(u.kyc_verified, false) AS verified,"
            " u.trust_score, u.created_at,"
            " (SELECT count(*) FROM escrow.orders o WHERE o.status = 'COMPLETED'"
            "   AND p.user_id IN (o.buyer_id, o.seller_id)) AS deals"
            "  FROM public.profiles p LEFT JOIN public.users u ON u.id = p.user_id"
            " WHERE p.user_id = ANY($1::uuid[])",
            keys,
        )
        secured = await self._two_factor([r["user_id"] for r in rows]) if rows else set()
        return {
            str(r["user_id"]): PublicProfile(
                r["display_name"], avatar_url=self._avatar_url(r["avatar_path"]),
                verified=r["verified"], bio=r["bio"],
                trust_score=round(r["trust_score"]) if r["trust_score"] is not None else None,
                average=float(r["reputation_avg"]) if r["total_reviews"] else None,
                reviews=r["total_reviews"], deals=r["deals"], member_since=r["created_at"],
                updated_at=r["updated_at"], two_factor_enabled=r["user_id"] in secured,
            )
            for r in rows
        }

    async def _one(self, user_id: str) -> PublicProfile:
        found = (await self.get_many([user_id])).get(user_id)
        if found is None:
            raise ProblemError(404, "NOT_FOUND", "Perfil não encontrado.")
        return found

    async def update(self, user_id, *, display_name, bio, version):
        try:
            key = uuid.UUID(user_id)
        except ValueError as exc:
            raise ProblemError(404, "NOT_FOUND", "Perfil não encontrado.") from exc
        async with self.pool.acquire() as conn, conn.transaction():
            current = await conn.fetchval(
                "SELECT updated_at FROM public.profiles WHERE user_id = $1 FOR UPDATE", key
            )
            if current is None:
                raise ProblemError(404, "NOT_FOUND", "Perfil não encontrado.")
            if version is not None and version != int(current.timestamp() * 1000):
                raise version_conflict()
            await conn.execute(
                "UPDATE public.profiles SET display_name = $2, bio = $3, updated_at = now()"
                " WHERE user_id = $1",
                key, display_name, bio,
            )
        return await self._one(user_id)

    async def set_avatar(self, user_id, webp, sha256):
        try:
            key = uuid.UUID(user_id)
        except ValueError as exc:
            raise ProblemError(404, "NOT_FOUND", "Perfil não encontrado.") from exc
        if self.storage is None:
            raise ProblemError(
                503, "STORAGE_NOT_CONFIGURED",
                "O envio de fotos não está configurado: defina SUPABASE_URL e "
                "SUPABASE_SERVICE_ROLE_KEY no backend/.env.",
            )
        path = f"{OFFERS_BUCKET}/avatars/{user_id}/{sha256}.webp"
        try:
            await self.storage.upload(path, webp)
        except StorageError as exc:
            logger.warning("Falha ao enviar avatar: %s", exc)
            raise ProblemError(
                502, "STORAGE_UNAVAILABLE", "Não foi possível guardar a foto. Tente de novo."
            ) from exc
        updated = await self.pool.execute(
            "UPDATE public.profiles SET avatar_path = $2, updated_at = now() WHERE user_id = $1",
            key, path,
        )
        if updated.endswith(" 0"):
            raise ProblemError(404, "NOT_FOUND", "Perfil não encontrado.")
        return await self._one(user_id)
