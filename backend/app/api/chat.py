"""Chat de Negociação (tela 022). O Realtime do Supabase ainda não está ligado (ADR-02)."""

from datetime import datetime

from fastapi import APIRouter, Response
from pydantic import Field

from app.api.deps import Cursor, Limit, Svc, User
from app.api.proposals import ProposalOut, proposal_out
from app.core.schemas import CamelModel, Page, RequestModel, paginate
from app.domain.models import ChatThread, OfferStatus
from app.services import Services

router = APIRouter(prefix="/chats", tags=["chat"])


class ChatIn(RequestModel):
    offer_id: str


class MessageIn(RequestModel):
    content: str = Field(min_length=1, max_length=2000)


class MessageOut(CamelModel):
    id: str
    chat_id: str
    sender_id: str
    content: str
    created_at: datetime
    read_at: datetime | None = None


class ChatOffer(CamelModel):
    id: str
    title: str
    price_cents: int
    status: OfferStatus


class ChatOut(CamelModel):
    id: str
    offer: ChatOffer
    buyer_id: str
    seller_id: str
    contacts_released: bool = Field(description="Verdadeiro depois da reserva entre as partes")
    read_only: bool
    unread_count: int
    last_message: MessageOut | None = None
    proposal: ProposalOut | None = Field(None, description="Proposta mais recente da conversa")
    created_at: datetime
    updated_at: datetime


def _message_out(message) -> MessageOut:
    return MessageOut(
        id=message.id, chat_id=message.thread_id, sender_id=message.sender_id,
        content=message.content, created_at=message.created_at, read_at=message.read_at,
    )


async def _chat_out(services: Services, user_id: str, thread: ChatThread) -> ChatOut:
    chat = services.chat
    offer = await chat.offers.get(thread.offer_id)
    messages = await chat.messages(thread)
    has_order = await chat.has_order(thread.offer_id, thread.buyer_id)
    proposal = await services.proposals.latest_between(thread.offer_id, thread.buyer_id)
    return ChatOut(
        id=thread.id,
        offer=ChatOffer.model_validate(offer),
        buyer_id=thread.buyer_id, seller_id=thread.seller_id,
        contacts_released=chat.contacts_released(thread, offer, has_order),
        read_only=chat.is_read_only(offer, has_order),
        unread_count=sum(1 for m in messages if m.sender_id != user_id and m.read_at is None),
        last_message=_message_out(messages[-1]) if messages else None,
        proposal=proposal_out(proposal) if proposal else None,
        created_at=thread.created_at, updated_at=thread.updated_at,
    )


@router.post(
    "", response_model=ChatOut, summary="Abrir ou recuperar conversa",
    status_code=201, responses={200: {"model": ChatOut, "description": "Já existia"}},
)
async def open_chat(body: ChatIn, user: User, services: Svc, response: Response):
    thread, created = await services.chat.open(user.id, user.email, body.offer_id)
    if not created:
        response.status_code = 200
    return await _chat_out(services, user.id, thread)


@router.get("", response_model=Page[ChatOut], summary="Minhas conversas")
async def list_chats(user: User, services: Svc, cursor: Cursor = None, limit: Limit = 20):
    page, meta = paginate(await services.chat.list_for(user.id), cursor, limit)
    return Page[ChatOut](data=[await _chat_out(services, user.id, t) for t in page], meta=meta)


@router.get("/{chat_id}", response_model=ChatOut, summary="Detalhe da conversa")
async def get_chat(chat_id: str, user: User, services: Svc):
    return await _chat_out(services, user.id, await services.chat.get(user.id, chat_id))


@router.get(
    "/{chat_id}/messages", response_model=Page[MessageOut],
    summary="Mensagens (mais novas primeiro)",
)
async def list_messages(
    chat_id: str, user: User, services: Svc, cursor: Cursor = None, limit: Limit = 50
):
    thread = await services.chat.get(user.id, chat_id)
    page, meta = paginate(await services.chat.messages(thread), cursor, limit)
    await services.chat.mark_read(user.id, page)
    return Page[MessageOut](data=[_message_out(m) for m in page], meta=meta)


@router.post(
    "/{chat_id}/messages", status_code=201, response_model=MessageOut,
    summary="Enviar mensagem",
    description="Antes da reserva, contato ou link externo devolve "
    "`422 PII_OR_CONTACT_DETECTED` e nada é gravado.",
)
async def send_message(chat_id: str, body: MessageIn, user: User, services: Svc):
    return _message_out(await services.chat.send(user.id, chat_id, body.content))
