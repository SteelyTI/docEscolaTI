"""Chat de negociação (tela 022; STY021) com bloqueio de contatos antes da reserva (ADR-02)."""

from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from typing import Protocol

from app.core.errors import ProblemError
from app.domain.models import ChatMessage, ChatThread, OfferStatus
from app.repositories.chat import ChatRepository
from app.repositories.listings import ListingRepository
from app.services.base import Context, not_found
from app.services.content_moderation import ensure_clean
from app.services.notifications import NotificationService
from app.services.offers import OfferService


@dataclass(frozen=True)
class OfferView:
    """O que o chat precisa saber do anúncio."""

    id: str
    seller_id: str
    title: str
    price_cents: int
    status: OfferStatus
    reserved_for: str | None = None


class OfferLookup(Protocol):
    async def get(self, offer_id: str) -> OfferView: ...


class MemoryOfferLookup:
    def __init__(self, offers: OfferService) -> None:
        self.offers = offers

    async def get(self, offer_id: str) -> OfferView:
        offer = self.offers.get(offer_id)
        return OfferView(
            offer.id,
            offer.seller_id,
            offer.title,
            offer.price_cents,
            offer.status,
            offer.reserved_for,
        )


class ListingOfferLookup:
    """Anúncios do repositório de anúncios (os gravados no banco)."""

    def __init__(self, listings: ListingRepository) -> None:
        self.listings = listings

    async def get(self, offer_id: str) -> OfferView:
        listing = await self.listings.get(offer_id)
        if listing is None:
            raise not_found("Anúncio")
        # Rascunho não existe na negociação: tratado como indisponível.
        known = listing.status in OfferStatus.__members__
        return OfferView(
            listing.id,
            listing.seller_id,
            listing.titulo,
            listing.preco_centavos,
            OfferStatus(listing.status) if known else OfferStatus.REMOVIDA,
            listing.reserved_for,
        )


async def _no_order(offer_id: str, buyer_id: str) -> bool:
    return False


class ChatService:
    def __init__(
        self,
        ctx: Context,
        repository: ChatRepository,
        offers: OfferLookup,
        notifications: NotificationService,
    ) -> None:
        self.ctx = ctx
        self.repository = repository
        self.offers = offers
        self.notifications = notifications
        # Ligado ao serviço de pedidos em uso (memória ou banco).
        self.has_order: Callable[[str, str], Awaitable[bool]] = _no_order

    async def open(
        self, buyer_id: str, buyer_email: str | None, offer_id: str
    ) -> tuple[ChatThread, bool]:
        """Abre ou recupera a conversa (uma por oferta e comprador)."""
        offer = await self.offers.get(offer_id)
        if offer.seller_id == buyer_id:
            raise ProblemError(422, "OWN_OFFER", "O vendedor responde pelas conversas já abertas.")
        thread = await self.repository.find(offer.id, buyer_id)
        if thread:
            return thread, False
        if offer.status not in (OfferStatus.ATIVA, OfferStatus.RESERVADA):
            raise ProblemError(409, "OFFER_NOT_AVAILABLE", "O anúncio não está disponível.")
        return await self.repository.create(
            offer.id, buyer_id, buyer_email, offer.seller_id, self.ctx.now()
        )

    async def get(self, user_id: str, chat_id: str) -> ChatThread:
        thread = await self.repository.get(chat_id)
        if thread is None or user_id not in (thread.buyer_id, thread.seller_id):
            raise not_found("Conversa")
        return thread

    async def list_for(self, user_id: str) -> list[ChatThread]:
        return await self.repository.list_for(user_id)

    @staticmethod
    def contacts_released(thread: ChatThread, offer: OfferView, has_order: bool) -> bool:
        """Liberado só entre as partes de uma reserva formalizada (STY021-RN03)."""
        reserved = (
            offer.status is OfferStatus.RESERVADA and offer.reserved_for == thread.buyer_id
        )
        return reserved or has_order

    @staticmethod
    def is_read_only(offer: OfferView, has_order: bool) -> bool:
        """Oferta encerrada mantém o histórico só para leitura (STY021-RN07)."""
        if offer.status in (OfferStatus.ATIVA, OfferStatus.RESERVADA):
            return False
        if offer.status is OfferStatus.VENDIDA:  # garantia em curso: só quem comprou
            return not has_order
        return True

    async def send(self, user_id: str, chat_id: str, content: str) -> ChatMessage:
        thread = await self.get(user_id, chat_id)
        offer = await self.offers.get(thread.offer_id)
        has_order = await self.has_order(thread.offer_id, thread.buyer_id)
        if self.is_read_only(offer, has_order):
            raise ProblemError(
                409, "CHAT_READ_ONLY", "O anúncio foi encerrado: a conversa é só para leitura."
            )
        if not self.contacts_released(thread, offer, has_order):
            ensure_clean(content, "body.content", user_id)
            # Contato quebrado em várias mensagens: confere junto com as últimas do remetente.
            await self._ensure_not_split(thread, user_id, content)

        message = await self.repository.add_message(thread, user_id, content, self.ctx.now())
        recipient = thread.seller_id if user_id == thread.buyer_id else thread.buyer_id
        preview = content if len(content) <= 80 else content[:77] + "..."
        self.notifications.notify(
            recipient, "MESSAGE_RECEIVED", "Nova mensagem", preview,
            reference=("CHAT", thread.id),
        )
        await self.notifications.flush()
        return message

    async def _ensure_not_split(self, thread: ChatThread, user_id: str, content: str) -> None:
        """Pega "44 999" + "88-7766": só vale para sequências de mensagens quase só numéricas."""

        def mostly_digits(text: str) -> bool:
            visible = [c for c in text if not c.isspace()]
            return bool(visible) and sum(c.isdigit() for c in visible) * 2 >= len(visible)

        if not mostly_digits(content):
            return
        previous: list[str] = []
        for message in reversed(await self.messages(thread)):
            if message.sender_id != user_id:
                continue
            if not mostly_digits(message.content) or len(previous) == 3:
                break
            previous.insert(0, message.content)
        if previous:
            ensure_clean(" ".join([*previous, content]), "body.content", user_id)

    async def messages(self, thread: ChatThread) -> list[ChatMessage]:
        return await self.repository.messages(thread.id)

    async def mark_read(self, user_id: str, messages: list[ChatMessage]) -> None:
        unread = [m for m in messages if m.sender_id != user_id and m.read_at is None]
        await self.repository.mark_read(unread, self.ctx.now())
