"""Testes das rotas DaaS (`GET /daas/reports` e `POST /internal/jobs/sync-daas`, ADR-04)."""

from datetime import UTC, datetime

from fastapi.testclient import TestClient

from app.core.config import Settings
from app.main import create_app
from app.repositories.daas import DaasIndicator


def _indicator(
    *,
    category: str = "gpu",
    subject: str = "RTX-3060-12GB",
    sample_k: int = 42,
    sellers: int = 7,
    month: str = "2026-11",
) -> DaasIndicator:
    return DaasIndicator(
        category_slug=category,
        aggregation_level="MODEL",
        subject_key=subject,
        macro_region="BRASIL_CONSOLIDADO",
        reference_month=month,
        sample_k=sample_k,
        distinct_sellers=sellers,
        avg_price_cents=145000,
        median_price_cents=142000,
        reuse_rate_pct=94.5,
        is_synthetic_demo=False,
        synced_at=datetime(2026, 11, 30, 12, 0, tzinfo=UTC),
    )


def test_daas_rejeita_min_k_abaixo_de_30():
    app = create_app(Settings())
    with TestClient(app) as client:
        res = client.get("/api/v1/daas/reports?minK=29")
    assert res.status_code == 422


def test_daas_sem_dados_retorna_aviso_de_volume():
    app = create_app(Settings())
    with TestClient(app) as client:
        res = client.get("/api/v1/daas/reports")
    assert res.status_code == 200
    body = res.json()
    assert body["data"] == []
    assert body["meta"]["minK"] == 30
    assert body["meta"]["minSellers"] == 3
    assert "insuficiente" in body["meta"]["notice"]


def test_daas_filtra_e_nunca_expoe_k_menor_30_ou_poucos_vendedores():
    app = create_app(Settings())
    with TestClient(app) as client:
        app.state.daas.seed(_indicator(category="gpu", sample_k=42, sellers=7))
        app.state.daas.seed(_indicator(category="ram", subject="DDR4-16GB", sample_k=80, sellers=12))
        assert app.state.daas.seed(_indicator(category="cpu", sample_k=29, sellers=5)) is False
        assert app.state.daas.seed(_indicator(category="cpu", sample_k=50, sellers=2)) is False

        res = client.get("/api/v1/daas/reports?category=gpu")
    assert res.status_code == 200
    body = res.json()
    assert len(body["data"]) == 1
    assert body["data"][0]["categorySlug"] == "gpu"
    assert body["data"][0]["sampleK"] == 42


def test_daas_sync_job_exige_token_e_suprime_recortes_menores():
    app_no_token = create_app(Settings())
    with TestClient(app_no_token) as client:
        res = client.post("/api/v1/internal/jobs/sync-daas", json={"referenceMonth": "2026-11"})
    assert res.status_code == 503

    app = create_app(Settings(internal_job_token="segredo-daas"))
    with TestClient(app) as client:
        bad = client.post(
            "/api/v1/internal/jobs/sync-daas",
            headers={"X-Internal-Token": "errado"},
            json={"referenceMonth": "2026-11"},
        )
        assert bad.status_code == 401

        app.state.daas.pending_sync_candidates = [
            _indicator(category="gpu", sample_k=35, sellers=4, month="2026-11"),
            _indicator(category="cpu", sample_k=12, sellers=4, month="2026-11"),
            _indicator(category="ram", sample_k=40, sellers=2, month="2026-11"),
        ]
        ok = client.post(
            "/api/v1/internal/jobs/sync-daas",
            headers={"X-Internal-Token": "segredo-daas"},
            json={"referenceMonth": "2026-11"},
        )
        assert ok.status_code == 200
        sync_body = ok.json()
        assert sync_body["syncedSlices"] == 1
        assert sync_body["suppressedSlices"] == 2

        reports = client.get("/api/v1/daas/relatorios?referenceMonth=2026-11")
        assert reports.status_code == 200
        assert len(reports.json()["data"]) == 1
