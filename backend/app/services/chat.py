"""Chat de negociação (tela 022; STY021) com bloqueio de contatos antes da reserva (ADR-02)."""

from app.core.errors import ProblemError
from app.domain.models import ChatMessage, ChatThread, OfferStatus
from app.services.base import Context, not_found
from app.services.content_moderation import ensure_clean
from app.services.notifications import NotificationService
from app.services.offers import OfferService


class ChatService:
    def __init__(
        self, ctx: Context, offers: OfferService, notifications: NotificationService
    ) -> None:
        self.ctx = ctx
        self.offers = offers
        self.notifications = notifications

    def open(self, buyer_id: str, offer_id: str) -> tuple[ChatThread, bool]:
        """Abre ou recupera a conversa (uma por oferta e comprador)."""
        offer = self.offers.get(offer_id)
        if offer.seller_id == buyer_id:
            raise ProblemError(422, "OWN_OFFER", "O vendedor responde pelas conversas já abertas.")
        for thread in self.ctx.store.threads.values():
            if thread.offer_id == offer_id and thread.buyer_id == buyer_id:
                return thread, False
        if offer.status not in (OfferStatus.ATIVA, OfferStatus.RESERVADA):
            raise ProblemError(409, "OFFER_NOT_AVAILABLE", "O anúncio não está disponível.")
        store = self.ctx.store
        now = self.ctx.now()
        thread = ChatThread(
            id=store.new_id(), seq=store.next_seq(), offer_id=offer_id, buyer_id=buyer_id,
            seller_id=offer.seller_id, created_at=now, updated_at=now,
        )
        store.threads[thread.id] = thread
        return thread, True

    def get(self, user_id: str, chat_id: str) -> ChatThread:
        thread = self.ctx.store.threads.get(chat_id)
        if thread is None or user_id not in (thread.buyer_id, thread.seller_id):
            raise not_found("Conversa")
        return thread

    def list_for(self, user_id: str) -> list[ChatThread]:
        return [
            t for t in self.ctx.store.threads.values()
            if user_id in (t.buyer_id, t.seller_id)
        ]

    def _has_order(self, thread: ChatThread) -> bool:
        return any(
            o.offer_id == thread.offer_id and o.buyer_id == thread.buyer_id
            for o in self.ctx.store.orders.values()
        )

    def contacts_released(self, thread: ChatThread) -> bool:
        """Liberado só entre as partes de uma reserva formalizada (STY021-RN03)."""
        offer = self.offers.get(thread.offer_id)
        reserved = (
            offer.status is OfferStatus.RESERVADA and offer.reserved_for == thread.buyer_id
        )
        return reserved or self._has_order(thread)

    def is_read_only(self, thread: ChatThread) -> bool:
        """Oferta encerrada mantém o histórico só para leitura (STY021-RN07)."""
        status = self.offers.get(thread.offer_id).status
        if status in (OfferStatus.ATIVA, OfferStatus.RESERVADA):
            return False
        if status is OfferStatus.VENDIDA:  # garantia em curso: só quem comprou
            return not self._has_order(thread)
        return True

    def send(self, user_id: str, chat_id: str, content: str) -> ChatMessage:
        thread = self.get(user_id, chat_id)
        if self.is_read_only(thread):
            raise ProblemError(
                409, "CHAT_READ_ONLY", "O anúncio foi encerrado: a conversa é só para leitura."
            )
        if not self.contacts_released(thread):
            ensure_clean(content, "body.content", user_id)
            # Contato quebrado em várias mensagens: confere junto com as últimas do remetente.
            self._ensure_not_split(thread, user_id, content)

        store = self.ctx.store
        message = ChatMessage(
            id=store.new_id(), seq=store.next_seq(), thread_id=thread.id, sender_id=user_id,
            content=content, created_at=self.ctx.now(),
        )
        store.messages.append(message)
        thread.updated_at = message.created_at
        recipient = thread.seller_id if user_id == thread.buyer_id else thread.buyer_id
        preview = content if len(content) <= 80 else content[:77] + "..."
        self.notifications.notify(
            recipient, "MESSAGE_RECEIVED", "Nova mensagem", preview,
            reference=("CHAT", thread.id),
        )
        return message

    def _ensure_not_split(self, thread: ChatThread, user_id: str, content: str) -> None:
        """Pega "44 999" + "88-7766": só vale para sequências de mensagens quase só numéricas."""

        def mostly_digits(text: str) -> bool:
            visible = [c for c in text if not c.isspace()]
            return bool(visible) and sum(c.isdigit() for c in visible) * 2 >= len(visible)

        if not mostly_digits(content):
            return
        previous: list[str] = []
        for message in reversed(self.messages(thread)):
            if message.sender_id != user_id:
                continue
            if not mostly_digits(message.content) or len(previous) == 3:
                break
            previous.insert(0, message.content)
        if previous:
            ensure_clean(" ".join([*previous, content]), "body.content", user_id)

    def messages(self, thread: ChatThread) -> list[ChatMessage]:
        return [m for m in self.ctx.store.messages if m.thread_id == thread.id]

    def mark_read(self, user_id: str, messages: list[ChatMessage]) -> None:
        now = self.ctx.now()
        for message in messages:
            if message.sender_id != user_id and message.read_at is None:
                message.read_at = now

    def unread_count(self, user_id: str, thread: ChatThread) -> int:
        return sum(
            1 for m in self.messages(thread) if m.sender_id != user_id and m.read_at is None
        )
