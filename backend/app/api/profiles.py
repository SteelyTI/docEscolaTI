"""Perfil completo: `GET /me/profile` (o meu) e `GET /users/{id}/profile` (o público).

O público mostra só nome, selo, nota de confiança, reputação e anúncios ativos; bio e região
ficam por conta de quem pede o próprio perfil. E-mail, CPF e telefone nunca saem daqui.
"""

from datetime import datetime

from fastapi import APIRouter, Request

from app.api.deps import Svc, User
from app.core.errors import ProblemError
from app.core.schemas import CamelModel
from app.repositories.listings import ListingRepository
from app.repositories.profiles import FALLBACK_NAME, PublicProfile

router = APIRouter(tags=["perfil"])


class ReputationOut(CamelModel):
    average: float | None = None
    reviews: int = 0
    deals: int = 0


class ListingCountsOut(CamelModel):
    active: int = 0
    paused: int = 0


class PublicProfileOut(CamelModel):
    id: str
    display_name: str
    avatar_url: str | None = None
    member_since: datetime | None = None
    verified: bool = False
    trust_score: int | None = None
    reputation: ReputationOut
    active_offers: int = 0


class MyProfileOut(PublicProfileOut):
    bio: str | None = None
    listings: ListingCountsOut


def _reputation(profile: PublicProfile | None) -> ReputationOut:
    if profile is None:
        return ReputationOut()
    return ReputationOut(average=profile.average, reviews=profile.reviews, deals=profile.deals)


def _public(user_id: str, profile: PublicProfile | None, active: int) -> dict:
    return {
        "id": user_id,
        "display_name": profile.display_name if profile else FALLBACK_NAME,
        "avatar_url": profile.avatar_url if profile else None,
        "member_since": profile.member_since if profile else None,
        "verified": profile.verified if profile else False,
        "trust_score": profile.trust_score if profile else None,
        "reputation": _reputation(profile), "active_offers": active,
    }


def _repository(request: Request) -> ListingRepository:
    return request.app.state.listings


@router.get("/me/profile", response_model=MyProfileOut, summary="Meu perfil completo")
async def my_profile(request: Request, user: User, services: Svc) -> MyProfileOut:
    profile = (await services.profiles.get_many([user.id])).get(user.id)
    mine = await _repository(request).by_seller(user.id, only_active=False)
    active = sum(1 for i in mine if i.status == "ATIVA")
    paused = sum(1 for i in mine if i.status == "PAUSADA")
    return MyProfileOut(
        **_public(user.id, profile, active), bio=profile.bio if profile else None,
        listings=ListingCountsOut(active=active, paused=paused),
    )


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
    active = await _repository(request).by_seller(user_id, only_active=True)
    return PublicProfileOut(**_public(user_id, profile, len(active)))
