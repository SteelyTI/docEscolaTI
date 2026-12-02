"""Testes do adaptador `POST /api/v1/scanner/analyze` e Circuit Breaker (ADR-12)."""

import io

import httpx
import pytest
from PIL import Image

from app.core.config import Settings
from app.services.scanner import ScannerClient
from tests.scenario import BUYER, SELLER, Scenario


def _imagem() -> bytes:
    buffer = io.BytesIO()
    Image.new("RGB", (64, 48), (40, 120, 200)).save(buffer, "PNG")
    return buffer.getvalue()


def _upload_foto(s: Scenario, user: str = SELLER) -> str:
    res = s.client.post(
        "/api/v1/media",
        headers=s.headers(user),
        files={"file": ("gpu.webp", _imagem(), "image/webp")},
    )
    assert res.status_code == 201, res.text
    return res.json()["mediaId"]


@pytest.fixture
def s() -> Scenario:
    return Scenario()


def test_scanner_sem_url_retorna_circuit_open_fallback(s: Scenario):
    media_id = _upload_foto(s)
    res = s.client.post(
        "/api/v1/scanner/analyze",
        headers=s.headers(SELLER),
        json={"mediaIds": [media_id]},
    )
    assert res.status_code == 200
    assert res.json()["decisionBand"] == "CIRCUIT_OPEN_FALLBACK"


def test_scanner_recusa_media_de_outro_usuario_ou_inexistente(s: Scenario):
    media_id = _upload_foto(s, user=SELLER)
    res = s.client.post(
        "/api/v1/scanner/analyze",
        headers=s.headers(BUYER),
        json={"mediaIds": [media_id, "nao-existe"]},
    )
    assert res.status_code == 422
    assert res.json()["code"] == "VALIDATION_ERROR"


def test_scanner_traduz_auto_l5(s: Scenario):
    media_id = _upload_foto(s)

    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.path == "/api/v1/scan_url"
        return httpx.Response(
            200,
            json={
                "listing_draft": {
                    "titulo": "NVIDIA GeForce RTX 3060 12GB",
                    "categoria": "gpu",
                    "specs": {"VRAM": "12 GB GDDR6", "Interface": "PCIe 4.0"},
                },
                "vision_scan": {
                    "detections": [
                        {"category": "gpu", "model_name": "RTX 3060 12GB", "confidence": 0.93}
                    ]
                },
            },
        )

    s.app.state.scanner_client = ScannerClient(
        Settings(scanner_api_url="http://scanner.local"),
        transport=httpx.MockTransport(handler),
    )
    res = s.client.post(
        "/api/v1/scanner/analyze",
        headers=s.headers(SELLER),
        json={"mediaIds": [media_id]},
    )
    assert res.status_code == 200
    body = res.json()
    assert body["decisionBand"] == "AUTO_L5"
    assert body["confidence"] == 0.93
    assert body["sugestao"]["titulo"] == "NVIDIA GeForce RTX 3060 12GB"
    assert body["sugestao"]["categoria"] == "Placa de vídeo"
    assert "VRAM: 12 GB GDDR6" in body["sugestao"]["especificacoes"]


def test_scanner_traduz_top3_e_manual_curation(s: Scenario):
    media_id = _upload_foto(s)

    def handler_top3(_: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={
                "vision_scan": {
                    "detections": [
                        {
                            "category": "cpu",
                            "confidence": 0.64,
                            "top_candidates": [
                                {"category": "cpu", "model_name": "Ryzen 5 5600", "score": 0.64},
                                {"category": "cpu", "model_name": "Ryzen 5 5600X", "score": 0.58},
                                {"category": "cpu", "model_name": "Ryzen 5 5500", "score": 0.41},
                            ],
                        }
                    ]
                }
            },
        )

    s.app.state.scanner_client = ScannerClient(
        Settings(scanner_api_url="http://scanner.local"),
        transport=httpx.MockTransport(handler_top3),
    )
    res = s.client.post(
        "/api/v1/scanner/analyze",
        headers=s.headers(SELLER),
        json={"mediaIds": [media_id]},
    )
    assert res.status_code == 200
    body = res.json()
    assert body["decisionBand"] == "TOP3_HYPOTHESES"
    assert len(body["candidates"]) == 3
    assert body["candidates"][0]["categoria"] == "Processador"

    def handler_low(_: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={"vision_scan": {"detections": [{"category": "ram", "confidence": 0.35}]}},
        )

    s.app.state.scanner_client = ScannerClient(
        Settings(scanner_api_url="http://scanner.local"),
        transport=httpx.MockTransport(handler_low),
    )
    res2 = s.client.post(
        "/api/v1/scanner/analyze",
        headers=s.headers(SELLER),
        json={"mediaIds": [media_id]},
    )
    assert res2.status_code == 200
    body2 = res2.json()
    assert body2["decisionBand"] == "MANUAL_CURATION"
    assert body2["categoria"] == "Memória RAM"


def test_scanner_circuit_breaker_abre_apos_3_falhas(s: Scenario):
    media_id = _upload_foto(s)
    calls = 0

    def handler(_: httpx.Request) -> httpx.Response:
        nonlocal calls
        calls += 1
        return httpx.Response(503, json={"detail": "GPU busy"})

    s.app.state.scanner_client = ScannerClient(
        Settings(scanner_api_url="http://scanner.local"),
        transport=httpx.MockTransport(handler),
    )
    for _ in range(4):
        res = s.client.post(
            "/api/v1/scanner/analyze",
            headers=s.headers(SELLER),
            json={"mediaIds": [media_id]},
        )
        assert res.status_code == 200
        assert res.json()["decisionBand"] == "CIRCUIT_OPEN_FALLBACK"

    assert calls == 3


def test_scanner_traduz_classified_components_com_ocr_e_marca_parcial(s: Scenario):
    media_id = _upload_foto(s)

    def handler_auto(_: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={
                "draft_listing": {"titulo": "Processador AMD Ryzen 5 5600X"},
                "pricing_intelligence": {"suggested_price_brl": 650.0},
                "vision_scan": {
                    "classified_components": [
                        {
                            "detected_class": "cpu",
                            "detector_confidence": 0.91,
                            "hierarchy_prediction": {
                                "L1_category": {"prediction": "cpu", "confidence": 0.95},
                                "L2_brand": {"prediction": "AMD", "confidence": 0.89},
                                "L3_generation": {"prediction": "Zen 3", "confidence": 0.82},
                                "L4_tier": {"prediction": "Ryzen 5", "confidence": 0.84},
                                "L5_top3_hypotheses": [
                                    {"sku": "Ryzen 5 5600X", "brand": "AMD", "confidence": 0.88},
                                    {"sku": "Ryzen 5 5600", "brand": "AMD", "confidence": 0.72},
                                ],
                                "ocr_verification": {"corrected_text": "RYZEN 5 5600X", "status": "matched"},
                            },
                        }
                    ]
                },
            },
        )

    s.app.state.scanner_client = ScannerClient(
        Settings(scanner_api_url="http://scanner.local"),
        transport=httpx.MockTransport(handler_auto),
    )
    res = s.client.post(
        "/api/v1/scanner/analyze",
        headers=s.headers(SELLER),
        json={"mediaIds": [media_id]},
    )
    assert res.status_code == 200
    body = res.json()
    assert body["decisionBand"] == "AUTO_L5"
    assert body["marca"] == "AMD"
    assert body["marcaConfianca"] == 0.89
    assert body["categoria"] == "Processador"
    assert body["debugDetails"]["ocr"]["corrected_text"] == "RYZEN 5 5600X"
    assert len(body["debugDetails"]["topHypotheses"]) == 2

    def handler_partial(_: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={
                "vision_scan": {
                    "classified_components": [
                        {
                            "detected_class": "cpu",
                            "detector_confidence": 0.62,
                            "hierarchy_prediction": {
                                "L1_category": {"prediction": "cpu", "confidence": 0.81},
                                "L2_brand": {"prediction": "AMD", "confidence": 0.74},
                                "L3_generation": {"prediction": "unknown", "confidence": 0.2},
                                "L4_tier": {"prediction": "unknown", "confidence": 0.2},
                                "L5_top3_hypotheses": [
                                    {"sku": "Ryzen 5 3600", "brand": "AMD", "confidence": 0.38},
                                ],
                                "ocr_verification": {"corrected_text": "AMD RYZEN", "status": "partial"},
                            },
                        }
                    ]
                }
            },
        )

    s.app.state.scanner_client = ScannerClient(
        Settings(scanner_api_url="http://scanner.local"),
        transport=httpx.MockTransport(handler_partial),
    )
    res2 = s.client.post(
        "/api/v1/scanner/analyze",
        headers=s.headers(SELLER),
        json={"mediaIds": [media_id]},
    )
    assert res2.status_code == 200
    body2 = res2.json()
    assert body2["decisionBand"] == "MANUAL_CURATION"
    assert body2["categoria"] == "Processador"
    assert body2["categoriaConfianca"] == 0.81
    assert body2["marca"] == "AMD"
    assert body2["marcaConfianca"] == 0.74
    assert body2["debugDetails"]["ocr"]["corrected_text"] == "AMD RYZEN"


def test_scanner_usa_joint_score_e_similarity_score_das_hipoteses_l5(s: Scenario):
    media_id = _upload_foto(s)

    def handler_top3(_: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={
                "vision_scan": {
                    "classified_components": [
                        {
                            "detected_class": "gpu",
                            "detector_confidence": 0.99,
                            "hierarchy_prediction": {
                                "L1_category": {"prediction": "gpu", "confidence": 1.0},
                                "L2_brand": {"prediction": "ASROCK", "confidence": 0.78},
                                "L3_generation": {"prediction": "RX 7000", "confidence": 0.45},
                                "L4_tier": {"prediction": "Challenger", "confidence": 0.65},
                                "L5_top3_hypotheses": [
                                    {"sku": "ASROCK-RX7600-CHALLENGER", "joint_score": 0.71, "similarity_score": 0.68},
                                    {"sku": "ASROCK-RX6600-CHALLENGER", "joint_score": 0.64, "similarity_score": 0.61},
                                ],
                            },
                        }
                    ]
                }
            },
        )

    s.app.state.scanner_client = ScannerClient(
        Settings(scanner_api_url="http://scanner.local"),
        transport=httpx.MockTransport(handler_top3),
    )
    res = s.client.post(
        "/api/v1/scanner/analyze",
        headers=s.headers(SELLER),
        json={"mediaIds": [media_id]},
    )
    assert res.status_code == 200
    body = res.json()
    assert body["decisionBand"] == "TOP3_HYPOTHESES"
    assert body["confidence"] == 0.71
    assert body["debugDetails"]["topHypotheses"][0]["jointScore"] == 0.71
    assert body["debugDetails"]["topHypotheses"][0]["similarityScore"] == 0.68
