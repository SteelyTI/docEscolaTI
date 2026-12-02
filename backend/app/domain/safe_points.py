"""Pontos de encontro seguros (tela 025).

O cadastro definitivo virá com o módulo de mapas (ADR-26). A API identifica cada ponto por um
nome curto, mas no banco `safe_point_id` é UUID: enquanto não há tabela de pontos, o UUID é
derivado do nome e sai sempre igual.
"""

import uuid

from app.domain.models import SafePoint

SAFE_POINTS = (
    SafePoint(
        "catuai-maringa", "Ponto Seguro · Shopping Catuaí Maringá",
        "Piso L2 · Bancada monitorada com tomada 110V/220V",
        route_destination="Shopping Catuaí Maringá, Maringá - PR",
    ),
    SafePoint(
        "ecoponto-unicesumar", "Ecoponto Homologado · UniCesumar",
        "Av. Guedner, 1610 · Bloco 7 · Vistoria técnica assistida",
        route_destination="Av. Guedner, 1610, Maringá - PR",
    ),
)

_NAMESPACE = uuid.uuid5(uuid.NAMESPACE_URL, "steely:safe-points")


def _derived(point_id: str) -> uuid.UUID:
    return uuid.uuid5(_NAMESPACE, point_id)


_BY_UUID = {_derived(p.id): p.id for p in SAFE_POINTS}


def to_database_id(point_id: str | None) -> uuid.UUID | None:
    """Aceita o nome de um ponto conhecido ou um UUID; `None` para o resto."""
    if not point_id:
        return None
    if any(p.id == point_id for p in SAFE_POINTS):
        return _derived(point_id)
    try:
        return uuid.UUID(point_id)
    except ValueError:
        return None


def from_database_id(value: uuid.UUID | None) -> str | None:
    """Devolve o nome do ponto conhecido; um UUID de fora da lista sai como texto."""
    if value is None:
        return None
    return _BY_UUID.get(value, str(value))
