"""Rota adaptadora do Scanner IA (`POST /scanner/analyze`, ADR-01, ADR-12)."""

from typing import Any

from fastapi import APIRouter, Request
from pydantic import Field

from app.api.deps import User
from app.core.errors import ProblemError
from app.core.schemas import CamelModel, RequestModel
from app.services.scanner import ScannerClient, ScannerResult

router = APIRouter(prefix="/scanner", tags=["scanner"])


class ScannerAnalyzeIn(RequestModel):
    media_ids: list[str] = Field(min_length=1, max_length=6)


class ScannerSuggestionOut(CamelModel):
    titulo: str
    categoria: str
    especificacoes: list[str] = Field(default_factory=list)


class ScannerCandidateOut(CamelModel):
    titulo: str
    categoria: str
    score: float
    especificacoes: list[str] = Field(default_factory=list)


class ScannerAnalyzeOut(CamelModel):
    decision_band: str
    confidence: float = 0.0
    sugestao: ScannerSuggestionOut | None = None
    candidates: list[ScannerCandidateOut] = Field(default_factory=list)
    categoria: str | None = None
    categoria_confianca: float | None = None
    marca: str | None = None
    marca_confianca: float | None = None
    orientacao: str | None = None
    debug_reason: str | None = None
    upstream_status: int | None = None
    elapsed_ms: int | None = None
    debug_details: dict[str, Any] | None = None


def _client(request: Request) -> ScannerClient:
    existing = getattr(request.app.state, "scanner_client", None)
    if existing is None:
        existing = ScannerClient(request.app.state.settings)
        request.app.state.scanner_client = existing
    return existing


def _out(result: ScannerResult) -> ScannerAnalyzeOut:
    return ScannerAnalyzeOut(
        decision_band=result.decision_band,
        confidence=result.confidence,
        sugestao=(
            ScannerSuggestionOut(
                titulo=result.sugestao.titulo,
                categoria=result.sugestao.categoria,
                especificacoes=list(result.sugestao.especificacoes),
            )
            if result.sugestao
            else None
        ),
        candidates=[
            ScannerCandidateOut(
                titulo=c.titulo,
                categoria=c.categoria,
                score=c.score,
                especificacoes=list(c.especificacoes),
            )
            for c in result.candidates
        ],
        categoria=result.categoria,
        categoria_confianca=result.categoria_confianca,
        marca=result.marca,
        marca_confianca=result.marca_confianca,
        orientacao=result.orientacao,
        debug_reason=result.debug_reason,
        upstream_status=result.upstream_status,
        elapsed_ms=result.elapsed_ms,
        debug_details=result.debug_details,
    )


@router.post(
    "/analyze",
    response_model=ScannerAnalyzeOut,
    summary="Analisa fotos pré-enviadas com o Scanner IA",
    description="Encaminha a foto para o microserviço DirectML/CUDA (`steely-scraper`) respeitando "
    "timeout de até 10 s e Circuit Breaker (ADR-12), devolvendo `AUTO_L5`, `TOP3_HYPOTHESES`, "
    "`MANUAL_CURATION`, `LOW_QUALITY_RECAPTURE` ou `CIRCUIT_OPEN_FALLBACK`.",
)
async def analyze_media(body: ScannerAnalyzeIn, request: Request, user: User) -> ScannerAnalyzeOut:
    urls = await request.app.state.listings.media_urls_for(user.id, body.media_ids)
    if not urls:
        raise ProblemError(
            422, "VALIDATION_ERROR", "Nenhuma foto válida encontrada para análise."
        )
    result = await _client(request).analyze(urls)
    return _out(result)
