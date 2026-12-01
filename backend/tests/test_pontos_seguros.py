"""Tradução do ponto seguro entre a API (nome curto) e o banco (UUID)."""

import uuid

from app.domain.safe_points import SAFE_POINTS, from_database_id, to_database_id


def test_ponto_conhecido_vai_e_volta_com_o_mesmo_nome():
    for point in SAFE_POINTS:
        stored = to_database_id(point.id)
        assert isinstance(stored, uuid.UUID)
        # O valor não muda entre execuções: o que foi gravado continua sendo reconhecido.
        assert to_database_id(point.id) == stored
        assert from_database_id(stored) == point.id


def test_uuid_de_fora_da_lista_e_mantido():
    other = "44444444-4444-4444-8444-444444444444"
    assert to_database_id(other) == uuid.UUID(other)
    assert from_database_id(uuid.UUID(other)) == other


def test_nome_desconhecido_nao_e_aceito():
    assert to_database_id("lugar-qualquer") is None
    assert to_database_id(None) is None
    assert from_database_id(None) is None
