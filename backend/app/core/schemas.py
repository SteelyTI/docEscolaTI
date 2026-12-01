"""Base dos modelos do contrato (ADR-13): JSON em camelCase e paginação por cursor."""

import base64
import binascii
from collections.abc import Sequence
from typing import Any

from pydantic import BaseModel, ConfigDict
from pydantic.alias_generators import to_camel

from app.core.errors import ProblemError


class CamelModel(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, from_attributes=True)


class RequestModel(CamelModel):
    """Corpo de entrada: campo desconhecido é erro (o cliente não injeta valores)."""

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class PageMeta(CamelModel):
    next_cursor: str | None = None
    limit: int
    has_more: bool


class Page[T](CamelModel):
    data: list[T]
    meta: PageMeta


def _decode_cursor(cursor: str) -> int:
    try:
        return int(base64.urlsafe_b64decode(cursor.encode()).decode())
    except (ValueError, binascii.Error, UnicodeError) as exc:
        raise ProblemError(422, "VALIDATION_ERROR", "Cursor de paginação inválido.") from exc


def paginate(items: Sequence[Any], cursor: str | None, limit: int) -> tuple[list[Any], PageMeta]:
    """`items` têm o atributo `seq` crescente; a página sai do mais novo para o mais antigo."""
    ordered = sorted(items, key=lambda i: i.seq, reverse=True)
    if cursor:
        after = _decode_cursor(cursor)
        ordered = [i for i in ordered if i.seq < after]
    page = ordered[:limit]
    has_more = len(ordered) > limit
    next_cursor = (
        base64.urlsafe_b64encode(str(page[-1].seq).encode()).decode() if has_more else None
    )
    return page, PageMeta(next_cursor=next_cursor, limit=limit, has_more=has_more)
