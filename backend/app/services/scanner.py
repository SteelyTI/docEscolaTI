"""Cliente adaptador para o microserviço Scanner IA (`steely-scraper`) com Circuit Breaker (ADR-12)."""

from __future__ import annotations

import logging
import time
from collections import deque
from collections.abc import Callable
from dataclasses import dataclass, field, replace
from typing import Any

import httpx

from app.core.config import Settings

logger = logging.getLogger(__name__)

_CATEGORY_LABELS: dict[str, str] = {
    "gpu": "Placa de vídeo",
    "cpu": "Processador",
    "motherboard": "Placa-mãe",
    "ram": "Memória RAM",
    "psu": "Fonte",
    "storage": "Armazenamento",
    "cpu_cooler": "Cooler",
    "case_fan": "Ventoinha",
    "case_chassis": "Gabinete",
}


def map_category(raw: str | None) -> str:
    if not raw:
        return "Hardware"
    key = raw.strip().lower()
    return _CATEGORY_LABELS.get(key, raw.strip())


@dataclass(frozen=True)
class ScannerSuggestion:
    titulo: str
    categoria: str
    especificacoes: list[str] = field(default_factory=list)


@dataclass(frozen=True)
class ScannerCandidate:
    titulo: str
    categoria: str
    score: float
    especificacoes: list[str] = field(default_factory=list)


@dataclass(frozen=True)
class ScannerResult:
    decision_band: str
    confidence: float = 0.0
    sugestao: ScannerSuggestion | None = None
    candidates: list[ScannerCandidate] = field(default_factory=list)
    categoria: str | None = None
    categoria_confianca: float | None = None
    orientacao: str | None = None
    debug_reason: str | None = None
    upstream_status: int | None = None
    elapsed_ms: int | None = None


class ScannerCircuitBreaker:
    """Abre por `open_seconds` após `failure_threshold` falhas em `window_seconds` (ADR-12)."""

    def __init__(
        self,
        *,
        failure_threshold: int = 3,
        window_seconds: float = 60.0,
        open_seconds: float = 60.0,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self.failure_threshold = failure_threshold
        self.window_seconds = window_seconds
        self.open_seconds = open_seconds
        self._clock = clock
        self._failures: deque[float] = deque()
        self._opened_until: float = 0.0

    def is_open(self) -> bool:
        now = self._clock()
        return now < self._opened_until

    def record_success(self) -> None:
        self._failures.clear()
        self._opened_until = 0.0

    def record_failure(self) -> None:
        now = self._clock()
        self._failures.append(now)
        cutoff = now - self.window_seconds
        while self._failures and self._failures[0] < cutoff:
            self._failures.popleft()
        if len(self._failures) >= self.failure_threshold:
            self._opened_until = now + self.open_seconds
            self._failures.clear()


def _extract_specs(item: dict[str, Any]) -> list[str]:
    specs = item.get("especificacoes") or item.get("specs")
    if isinstance(specs, list):
        return [str(s) for s in specs if s]
    if isinstance(specs, dict):
        return [f"{k}: {v}" for k, v in specs.items() if v is not None and str(v).strip()]
    return []


def _translate_payload(data: dict[str, Any]) -> ScannerResult:
    if data.get("low_quality"):
        return ScannerResult(
            decision_band="LOW_QUALITY_RECAPTURE",
            confidence=0.0,
            orientacao=str(
                data.get("orientacao")
                or data.get("detail")
                or "A foto não ficou nítida ou a peça está muito distante. Tire outra."
            ),
        )

    vision = data.get("vision_scan") if isinstance(data.get("vision_scan"), dict) else data
    detections = vision.get("detections") if isinstance(vision.get("detections"), list) else []
    drafts = data.get("individual_drafts") if isinstance(data.get("individual_drafts"), list) else []
    main_draft = data.get("listing_draft") if isinstance(data.get("listing_draft"), dict) else None

    if not detections and main_draft is None:
        return ScannerResult(decision_band="MANUAL_CURATION", confidence=0.0)

    primary = detections[0] if detections and isinstance(detections[0], dict) else {}
    raw_conf = primary.get("confidence", data.get("confidence", 0.0))
    try:
        confidence = max(0.0, min(1.0, float(raw_conf or 0.0)))
    except (TypeError, ValueError):
        confidence = 0.0

    raw_cat = (
        primary.get("category")
        or primary.get("label")
        or (main_draft or {}).get("categoria")
        or data.get("category")
    )
    categoria = map_category(str(raw_cat) if raw_cat else None)
    titulo = str(
        (main_draft or {}).get("titulo")
        or primary.get("model_name")
        or primary.get("titulo")
        or primary.get("name")
        or categoria
    ).strip()
    specs = _extract_specs(main_draft or primary)

    if confidence >= 0.80:
        return ScannerResult(
            decision_band="AUTO_L5",
            confidence=round(confidence, 4),
            sugestao=ScannerSuggestion(titulo=titulo, categoria=categoria, especificacoes=specs),
        )

    if confidence >= 0.50:
        candidates: list[ScannerCandidate] = []
        raw_cands = primary.get("top_candidates") or primary.get("candidates") or []
        if isinstance(raw_cands, list) and raw_cands:
            for c in raw_cands[:3]:
                if not isinstance(c, dict):
                    continue
                c_cat = map_category(str(c.get("category") or raw_cat or ""))
                c_title = str(c.get("model_name") or c.get("titulo") or c.get("name") or c_cat)
                c_score = float(c.get("score", c.get("confidence", confidence)))
                candidates.append(
                    ScannerCandidate(
                        titulo=c_title,
                        categoria=c_cat,
                        score=round(max(0.0, min(1.0, c_score)), 4),
                        especificacoes=_extract_specs(c) or specs,
                    )
                )
        if not candidates:
            source_items = drafts[:3] if drafts else [primary]
            for item in source_items:
                if not isinstance(item, dict):
                    continue
                i_cat = map_category(str(item.get("categoria") or item.get("category") or raw_cat or ""))
                i_title = str(
                    item.get("titulo") or item.get("model_name") or item.get("name") or titulo
                )
                i_score = float(item.get("confidence", confidence))
                candidates.append(
                    ScannerCandidate(
                        titulo=i_title,
                        categoria=i_cat,
                        score=round(max(0.0, min(1.0, i_score)), 4),
                        especificacoes=_extract_specs(item) or specs,
                    )
                )
        return ScannerResult(
            decision_band="TOP3_HYPOTHESES",
            confidence=round(confidence, 4),
            candidates=candidates[:3],
        )

    return ScannerResult(
        decision_band="MANUAL_CURATION",
        confidence=round(confidence, 4),
        categoria=categoria if raw_cat else None,
        categoria_confianca=round(confidence, 4) if raw_cat else None,
    )


class ScannerClient:
    """Adaptador HTTP assíncrono para o endpoint `/api/v1/scan_url` do `steely-scraper`."""

    def __init__(
        self,
        settings: Settings,
        *,
        transport: httpx.AsyncBaseTransport | None = None,
        breaker: ScannerCircuitBreaker | None = None,
    ) -> None:
        self.base_url = settings.scanner_api_url.strip().rstrip("/")
        self.token = settings.scanner_api_token.strip()
        self.timeout_seconds = settings.scanner_timeout_seconds
        self.transport = transport
        self.breaker = breaker or ScannerCircuitBreaker(
            failure_threshold=settings.scanner_cb_failure_threshold,
            window_seconds=settings.scanner_cb_window_seconds,
            open_seconds=settings.scanner_cb_open_seconds,
        )

    async def analyze(self, image_urls: list[str]) -> ScannerResult:
        if not self.base_url:
            logger.info("Scanner IA sem URL configurada; retornando CIRCUIT_OPEN_FALLBACK.")
            return ScannerResult(
                decision_band="CIRCUIT_OPEN_FALLBACK",
                confidence=0.0,
                debug_reason="missing_scanner_url",
            )
        if not image_urls:
            logger.info("Scanner IA sem URLs de imagem; retornando CIRCUIT_OPEN_FALLBACK.")
            return ScannerResult(
                decision_band="CIRCUIT_OPEN_FALLBACK",
                confidence=0.0,
                debug_reason="missing_image_urls",
            )
        if self.breaker.is_open():
            logger.warning("Scanner IA com Circuit Breaker aberto; retornando CIRCUIT_OPEN_FALLBACK.")
            return ScannerResult(
                decision_band="CIRCUIT_OPEN_FALLBACK",
                confidence=0.0,
                debug_reason="circuit_breaker_open",
            )

        headers: dict[str, str] = {}
        if self.token:
            headers["Authorization"] = f"Bearer {self.token}"
            headers["X-API-Key"] = self.token
            headers["X-Steely-Auth"] = self.token

        payload = {"image_url": image_urls[0], "return_listing_draft": True}
        started = time.perf_counter()
        logger.info(
            "Scanner IA: enviando imagem para %s/api/v1/scan_url (timeout=%.1fs, token_configured=%s)",
            self.base_url,
            self.timeout_seconds,
            bool(self.token),
        )
        try:
            async with httpx.AsyncClient(
                timeout=self.timeout_seconds, transport=self.transport
            ) as client:
                response = await client.post(
                    f"{self.base_url}/api/v1/scan_url",
                    json=payload,
                    headers=headers,
                )
        except httpx.TimeoutException as exc:
            elapsed_ms = int((time.perf_counter() - started) * 1000)
            logger.warning("Scanner IA timeout após %d ms (%s); usando fallback manual.", elapsed_ms, exc)
            self.breaker.record_failure()
            return ScannerResult(
                decision_band="CIRCUIT_OPEN_FALLBACK",
                confidence=0.0,
                debug_reason=f"timeout_after_{self.timeout_seconds:.1f}s",
                elapsed_ms=elapsed_ms,
            )
        except httpx.HTTPError as exc:
            elapsed_ms = int((time.perf_counter() - started) * 1000)
            logger.warning("Scanner IA indisponível após %d ms (%s); usando fallback manual.", elapsed_ms, exc)
            self.breaker.record_failure()
            return ScannerResult(
                decision_band="CIRCUIT_OPEN_FALLBACK",
                confidence=0.0,
                debug_reason=f"network_error:{type(exc).__name__}",
                elapsed_ms=elapsed_ms,
            )

        elapsed_ms = int((time.perf_counter() - started) * 1000)
        if response.status_code in (401, 403):
            logger.warning(
                "Scanner IA recusou autenticação (HTTP %s em %d ms, token_configured=%s): verifique SCANNER_API_TOKEN.",
                response.status_code,
                elapsed_ms,
                bool(self.token),
            )
            return ScannerResult(
                decision_band="CIRCUIT_OPEN_FALLBACK",
                confidence=0.0,
                debug_reason=f"auth_rejected_{response.status_code}",
                upstream_status=response.status_code,
                elapsed_ms=elapsed_ms,
            )

        if response.status_code == 429 or response.status_code >= 500:
            logger.warning("Scanner IA retornou HTTP %s em %d ms; usando fallback manual.", response.status_code, elapsed_ms)
            self.breaker.record_failure()
            return ScannerResult(
                decision_band="CIRCUIT_OPEN_FALLBACK",
                confidence=0.0,
                debug_reason=f"upstream_http_{response.status_code}",
                upstream_status=response.status_code,
                elapsed_ms=elapsed_ms,
            )

        if response.status_code >= 400:
            logger.warning("Scanner IA recusou payload (HTTP %s em %d ms).", response.status_code, elapsed_ms)
            return ScannerResult(
                decision_band="MANUAL_CURATION",
                confidence=0.0,
                debug_reason=f"upstream_payload_rejected_{response.status_code}",
                upstream_status=response.status_code,
                elapsed_ms=elapsed_ms,
            )

        self.breaker.record_success()
        try:
            data = response.json()
        except ValueError:
            return ScannerResult(
                decision_band="CIRCUIT_OPEN_FALLBACK",
                confidence=0.0,
                debug_reason="invalid_upstream_json",
                upstream_status=response.status_code,
                elapsed_ms=elapsed_ms,
            )

        result = _translate_payload(data if isinstance(data, dict) else {})
        logger.info(
            "Scanner IA concluído em %d ms: band=%s confidence=%.2f",
            elapsed_ms,
            result.decision_band,
            result.confidence,
        )
        return replace(
            result,
            debug_reason="ok",
            upstream_status=response.status_code,
            elapsed_ms=elapsed_ms,
        )
