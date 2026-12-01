"""Esquemas Pydantic v2 dos anúncios: criar, editar, pausar, boost e estatísticas, busca
por raio, favoritos, comparador e fotos em WebP sem EXIF.

Atendem ADR-11, ADR-13 e RB-06 (EDTS-373 / SPRINT13_006).
"""

from datetime import datetime
from typing import Annotated

from pydantic import AfterValidator, BaseModel, Field

# Mesmo teto da proposta (R$ 1.000.000,00). Sem teto, um número gigante estourava o
# banco e a resposta era 500.
MAX_PRICE_CENTS = 100_000_000


def _check_specs(specs: dict[str, str]) -> dict[str, str]:
    # `offer_specs.spec_key` tem 80 caracteres; o prefixo `__` é de uso interno da API.
    if any(not key.strip() or len(key) > 80 or key.startswith("__") for key in specs):
        raise ValueError("Cada especificação precisa de um nome de 1 a 80 caracteres, sem '__'.")
    return specs


Specs = Annotated[dict[str, str], AfterValidator(_check_specs)]


class AnuncioCreateRequest(BaseModel):
    titulo: str = Field(..., min_length=3, max_length=150)
    descricao: str | None = Field(default=None, max_length=4000)
    categoria: str = Field(..., description="gpu, cpu, motherboard, ram, psu, storage, etc.")
    marca: str | None = Field(default=None, max_length=80)
    modelo_ou_sku: str | None = Field(default=None, max_length=120)
    condicao: str = Field(default="USADO", pattern="^(NOVO|SEMINOVO|USADO|DEFEITO_SUCATA)$")
    preco_centavos: int = Field(..., ge=0, le=MAX_PRICE_CENTS)
    bairro_aproximado: str | None = Field(default=None, max_length=120)
    cidade: str = Field(..., min_length=2, max_length=100)
    estado: str = Field(..., min_length=2, max_length=2)
    latitude: float = Field(..., ge=-90.0, le=90.0)
    longitude: float = Field(..., ge=-180.0, le=180.0)
    specs: Specs = Field(default_factory=dict)


class AnuncioUpdateRequest(BaseModel):
    titulo: str | None = Field(default=None, min_length=3, max_length=150)
    descricao: str | None = Field(default=None, max_length=4000)
    condicao: str | None = Field(default=None, pattern="^(NOVO|SEMINOVO|USADO|DEFEITO_SUCATA)$")
    preco_centavos: int | None = Field(default=None, ge=0, le=MAX_PRICE_CENTS)
    specs: Specs | None = None


class AnuncioPhotoItem(BaseModel):
    id: str
    storage_path: str
    size_bytes: int
    width: int
    height: int
    format: str = "WEBP"
    exif_stripped: bool = True
    sha256_hash: str
    is_cover: bool = False
    url: str | None = Field(default=None, description="Link público para exibir a foto")


class AnuncioResponse(BaseModel):
    id: str
    seller_id: str
    titulo: str
    descricao: str | None = None
    categoria: str
    marca: str | None = None
    modelo_ou_sku: str | None = None
    condicao: str
    preco_centavos: int
    status: str
    bairro_aproximado: str | None = None
    cidade: str
    estado: str
    fuzzy_latitude: float
    fuzzy_longitude: float
    distancia_km: float | None = None
    specs: dict[str, str] = Field(default_factory=dict)
    fotos: list[AnuncioPhotoItem] = Field(default_factory=list)
    boost_active_until: datetime | None = None
    views_count: int = 0
    favorites_count: int = 0
    created_at: datetime
    updated_at: datetime


class AnuncioCursorPageResponse(BaseModel):
    items: list[AnuncioResponse]
    next_cursor: str | None = None
    has_more: bool = False
    limit: int


class AnuncioBoostRequest(BaseModel):
    duracao_horas: int = Field(default=24, ge=1, le=168)
    moedas_custo: int = Field(default=20, ge=5, le=500)


class AnuncioBoostResponse(BaseModel):
    anuncio_id: str
    boost_active_until: datetime
    moedas_debitadas: int
    status: str = "BOOST_ATIVO"


class AnuncioStatsResponse(BaseModel):
    anuncio_id: str
    status: str
    views_count: int
    favorites_count: int
    fotos_count: int
    boost_ativo: bool
    boost_active_until: datetime | None = None


class AnuncioFavoriteResponse(BaseModel):
    anuncio_id: str
    user_id: str
    is_favorited: bool
    favorites_count: int


class AnuncioComparadorResponse(BaseModel):
    total_comparados: int
    anuncios: list[AnuncioResponse]
    spec_keys: list[str]
    specs_matrix: dict[str, dict[str, str | None]]
