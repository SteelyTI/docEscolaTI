"""Contexto compartilhado pelos serviços de negócio."""

from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime

from app.core.config import Settings
from app.core.errors import ProblemError
from app.domain.store import MemoryStore

Clock = Callable[[], datetime]


def utc_now() -> datetime:
    return datetime.now(UTC)


@dataclass
class Context:
    settings: Settings
    store: MemoryStore
    clock: Clock = utc_now

    def now(self) -> datetime:
        return self.clock()


def not_found(what: str) -> ProblemError:
    """Também usado para quem não participa do recurso: não revela que ele existe."""
    return ProblemError(404, "NOT_FOUND", f"{what} não encontrado(a).")
