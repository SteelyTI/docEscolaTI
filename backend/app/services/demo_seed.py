"""Anúncios fictícios para experimentar a API localmente (DEMO_SEED=true)."""

from app.domain.models import Offer
from app.services.offers import OfferService

DEMO_SELLER_ID = "22222222-2222-4222-8222-222222222222"

DEMO_OFFERS = (
    Offer(
        id="aaaaaaaa-0000-4000-8000-000000000001", seller_id=DEMO_SELLER_ID,
        title="RTX 3060 Ti 8GB Gigabyte OC", price_cents=165_000, min_price_cents=145_000,
        allows_trade=True,
    ),
    Offer(
        id="aaaaaaaa-0000-4000-8000-000000000002", seller_id=DEMO_SELLER_ID,
        title="Processador Ryzen 5 5600", price_cents=68_000,
    ),
)


def seed(offers: OfferService) -> None:
    for offer in DEMO_OFFERS:
        offers.add(Offer(**vars(offer)))
