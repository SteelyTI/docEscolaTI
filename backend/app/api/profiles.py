"""Perfil: `GET` e `PATCH /me/profile`, `POST /me/avatar` e o público `GET /users/{id}/profile`.

O público mostra só nome, foto, região aproximada, selo, nota de confiança, reputação e
anúncios ativos. E-mail (só mascarado, no meu), CPF e telefone nunca saem daqui. A região vem do
endereço aproximado (`/me/address`, RB-06), não é digitada no perfil.
"""

import re
from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, File, Request, UploadFile
from PIL import Image
from pydantic import Field, field_validator

from app.api.deps import Svc, User
from app.core.errors import ProblemError
from app.core.schemas import CamelModel, RequestModel
from app.repositories.listings import ListingRepository
from app.repositories.profiles import FALLBACK_NAME, PublicProfile
from app.services.content_moderation import ensure_clean
from app.services.media_sanitizer import sanitize_to_webp_no_exif

router = APIRouter(tags=["perfil"])

MAX_AVATAR_BYTES = 5 * 1024 * 1024
MAX_BIO = 300
_FOUR_DIGITS = re.compile(r"\d{4}")


class ReputationOut(CamelModel):
    average: float | None = None
    reviews: int = 0
    deals: int = 0
    criteria: list[dict] = Field(
        default_factory=list, description="Sem nota por critério ainda: a avaliação é uma só"
    )


class ListingCountsOut(CamelModel):
    active: int = 0
    paused: int = 0


class BadgeOut(CamelModel):
    id: str
    kind: str = Field(description="`recycler` (descartou em ecoponto) ou `donor` (doou a uma ONG)")


class EsgOut(CamelModel):
    kg_avoided: float
    badges: list[BadgeOut]


class PublicProfileOut(CamelModel):
    id: str
    display_name: str
    avatar_url: str | None = None
    region: str | None = None
    member_since: datetime | None = None
    verified: bool = False
    trust_score: int | None = None
    reputation: ReputationOut
    active_offers: int = 0


class MyProfileOut(PublicProfileOut):
    bio: str | None = None
    email_masked: str | None = None
    email_verified: bool = True
    two_factor_enabled: bool = False
    esg: EsgOut
    listings: ListingCountsOut
    coins: int = 0
    version: int = Field(description="Muda a cada edição; volta em `PATCH` para detectar conflito")


class ProfileIn(RequestModel):
    display_name: str = Field(min_length=2, max_length=40)
    bio: str | None = Field(None, max_length=MAX_BIO)
    region: str | None = Field(None, description="Ignorado: a região vem de `/me/address`")
    version: int | None = None

    @field_validator("display_name")
    @classmethod
    def _name(cls, value: str) -> str:
        if "@" in value or _FOUR_DIGITS.search(value):
            raise ValueError("Não use e-mail ou telefone no nome de exibição.")
        return value


def _mask(email: str | None) -> str | None:
    if not email or "@" not in email:
        return None
    local, _, domain = email.partition("@")
    return f"{local[:2]}•••@{domain}"


def _region(address) -> str | None:
    if address is None:
        return None
    place = f"{address.city} – {address.state.upper()}"
    return f"{address.neighborhood}, {place}" if address.neighborhood else place


def _reputation(profile: PublicProfile | None) -> ReputationOut:
    if profile is None:
        return ReputationOut()
    return ReputationOut(average=profile.average, reviews=profile.reviews, deals=profile.deals)


def _public(user_id: str, profile: PublicProfile | None, active: int, region: str | None) -> dict:
    return {
        "id": user_id,
        "display_name": profile.display_name if profile else FALLBACK_NAME,
        "avatar_url": profile.avatar_url if profile else None,
        "region": region,
        "member_since": profile.member_since if profile else None,
        "verified": profile.verified if profile else False,
        "trust_score": profile.trust_score if profile else None,
        "reputation": _reputation(profile), "active_offers": active,
    }


def _repository(request: Request) -> ListingRepository:
    return request.app.state.listings


async def _mine(request: Request, user, services, profile: PublicProfile | None) -> MyProfileOut:
    repo = _repository(request)
    mine = await repo.by_seller(user.id, only_active=False)
    active = sum(1 for i in mine if i.status == "ATIVA")
    paused = sum(1 for i in mine if i.status == "PAUSADA")
    impact = await services.esg.me(user.id, "ALL")
    sources = impact["sources"]
    badges = [
        BadgeOut(id=f"{kind}-{user.id[:8]}", kind=kind)
        for kind, source in (("recycler", "ecopoint"), ("donor", "donations"))
        if sources[source]["count"] > 0
    ]
    coins = (await services.balances.balance(user.id)).wallet.coins_available
    return MyProfileOut(
        **_public(user.id, profile, active, _region(await repo.address_of(user.id))),
        bio=profile.bio if profile else None, email_masked=_mask(user.email),
        two_factor_enabled=profile.two_factor_enabled if profile else False,
        esg=EsgOut(kg_avoided=impact["total_kg"], badges=badges),
        listings=ListingCountsOut(active=active, paused=paused), coins=coins,
        version=profile.version if profile else 0,
    )


@router.get("/me/profile", response_model=MyProfileOut, summary="Meu perfil completo")
async def my_profile(request: Request, user: User, services: Svc) -> MyProfileOut:
    profile = (await services.profiles.get_many([user.id])).get(user.id)
    return await _mine(request, user, services, profile)


@router.patch(
    "/me/profile", response_model=MyProfileOut, summary="Edita nome e bio",
    description="`version` é a do último `GET`: se o perfil mudou em outro aparelho, 409 "
    "`CONFLICT`. Telefone ou e-mail na bio: 422 `PII_OR_CONTACT_DETECTED`.",
)
async def edit_profile(body: ProfileIn, request: Request, user: User, services: Svc):
    ensure_clean(body.display_name, "displayName", user.id)
    ensure_clean(body.bio, "bio", user.id)
    bio = (body.bio or "").strip() or None
    profile = await services.profiles.update(
        user.id, display_name=body.display_name.strip(), bio=bio, version=body.version
    )
    return await _mine(request, user, services, profile)


@router.post(
    "/me/avatar", response_model=MyProfileOut, summary="Troca a foto do perfil",
    description="Campo `file`, imagem de até 5 MB. Vira WebP sem EXIF (ADR-11).",
)
async def upload_avatar(
    request: Request, user: User, services: Svc, file: Annotated[UploadFile, File()],
):
    raw = await file.read(MAX_AVATAR_BYTES + 1)
    if len(raw) > MAX_AVATAR_BYTES:
        raise ProblemError(413, "PAYLOAD_TOO_LARGE", "A foto passa de 5 MB.")
    try:
        webp, _, _, sha256 = sanitize_to_webp_no_exif(raw)
    except (OSError, ValueError, Image.DecompressionBombError) as exc:
        raise ProblemError(422, "VALIDATION_ERROR", "O arquivo não é uma imagem válida.") from exc
    profile = await services.profiles.set_avatar(user.id, webp, sha256)
    return await _mine(request, user, services, profile)


@router.get(
    "/users/{user_id}/profile", response_model=PublicProfileOut,
    summary="Perfil público de uma pessoa",
    description="404 `NOT_FOUND` se a pessoa não tem perfil.",
)
async def user_profile(
    user_id: str, request: Request, user: User, services: Svc
) -> PublicProfileOut:
    profile = (await services.profiles.get_many([user_id])).get(user_id)
    if profile is None:
        raise ProblemError(404, "NOT_FOUND", "Pessoa não encontrada.")
    repo = _repository(request)
    active = await repo.by_seller(user_id, only_active=True)
    return PublicProfileOut(
        **_public(user_id, profile, len(active), _region(await repo.address_of(user_id)))
    )
