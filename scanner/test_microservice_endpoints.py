"""
Automated Integration & Unit Tests for Steely Scanner IA Microservice
Covers:
1. Health & DirectML GPU verification (/health)
2. Authentication security (/auth)
3. Scan pipeline with in-memory stream (/scan & /scan_sample)
4. Audit history (/history)
5. Queue saturation guard & HTTP 429 backoff policy
"""

import io
import pytest
from PIL import Image
from fastapi.testclient import TestClient

from live_scanner_server import app, MAX_GPU_QUEUE, _active_and_pending_requests
import live_scanner_server

client = TestClient(app)


def test_health_endpoint():
    """Validates real-time health check, DirectML execution provider and queue metadata."""
    response = client.get("/health")
    assert response.status_code == 200
    data = response.json()
    assert data["status"] in ("healthy", "degraded")
    assert data["all_specialists_online"] is True
    assert "DmlExecutionProvider" in data["execution_provider"]
    assert "queue" in data
    assert data["queue"]["max_queue_capacity"] == MAX_GPU_QUEUE
    assert data["queue"]["gpu_concurrency_limit"] == 2
    assert "specialists" in data
    assert data["specialists"]["stage1_detector_yolo"] is True
    assert data["specialists"]["v4_gpu_specialist"] is True


def test_auth_security():
    """Validates password challenge and Bearer token generation."""
    # 1. Invalid password
    bad_resp = client.post("/auth", json={"password": "wrong_password_123"})
    assert bad_resp.status_code == 401

    # 2. Valid password
    good_resp = client.post("/auth", json={"password": "steely2026"})
    assert good_resp.status_code == 200
    token = good_resp.json().get("token")
    assert token is not None and len(token) >= 16


def test_unauthorized_endpoints():
    """Ensures protected endpoints reject requests without x-steely-auth."""
    r_hist = client.get("/history")
    assert r_hist.status_code == 401

    r_sample = client.get("/scan_sample")
    assert r_sample.status_code == 401


def test_history_endpoint():
    """Verifies retrieval of persistent scan audit history."""
    auth_resp = client.post("/auth", json={"password": "steely2026"})
    token = auth_resp.json()["token"]

    r = client.get("/history", headers={"x-steely-auth": token})
    assert r.status_code == 200
    data = r.json()
    assert "history" in data
    assert isinstance(data["history"], list)


def test_scan_sample_flow():
    """Tests sample scanning through GPU queue lease."""
    auth_resp = client.post("/auth", json={"password": "steely2026"})
    token = auth_resp.json()["token"]

    r = client.get("/scan_sample?sample_type=gpu&conf_threshold=0.35", headers={"x-steely-auth": token})
    assert r.status_code == 200
    res = r.json()
    assert "classified_components" in res
    assert "total_latency_ms" in res
    assert "cross_component_validation" in res


def test_scan_in_memory_upload():
    """Tests multipart/form-data upload using an in-memory synthetic test image."""
    auth_resp = client.post("/auth", json={"password": "steely2026"})
    token = auth_resp.json()["token"]

    # Generate synthetic image in memory
    img = Image.new("RGB", (640, 640), color=(50, 60, 70))
    buf = io.BytesIO()
    img.save(buf, format="JPEG")
    buf.seek(0)

    files = {"file": ("test_synth.jpg", buf, "image/jpeg")}
    r = client.post("/scan?conf_threshold=0.35", headers={"x-steely-auth": token}, files=files)
    assert r.status_code == 200
    res = r.json()
    assert "classified_components" in res
    assert res["total_latency_ms"] < 5000.0  # Cold-start test allowance (interactive target: 2.0s, burst/cold SLA: 5.0s)


def test_scan_to_listing_endpoint():
    """Verifies that /scan_to_listing transforms scan detections into a public.ofertas draft."""
    auth_resp = client.post("/auth", json={"password": "steely2026"})
    token = auth_resp.json()["token"]

    img = Image.new("RGB", (300, 300), color=(100, 100, 100))
    buf = io.BytesIO()
    img.save(buf, format="JPEG")
    buf.seek(0)
    files = {"file": ("listing_test.jpg", buf, "image/jpeg")}

    r = client.post("/scan_to_listing?conf_threshold=0.35", headers={"x-steely-auth": token}, files=files)
    assert r.status_code == 200
    res = r.json()
    assert "success" in res
    if res["success"]:
        assert "draft_listing" in res
        draft = res["draft_listing"]
        assert "titulo" in draft
        assert "categoria" in draft
        assert "marca" in draft
        assert "modelo_ou_sku" in draft
        assert "descricao" in draft
        assert "scanner_verified" in draft
        assert draft["scanner_verified"] is True


def test_queue_backlog_http_429():
    """Verifies that exceeding MAX_GPU_QUEUE triggers HTTP 429 with Retry-After header."""
    auth_resp = client.post("/auth", json={"password": "steely2026"})
    token = auth_resp.json()["token"]

    # Artificially saturate queue to MAX_GPU_QUEUE
    orig_val = live_scanner_server._active_and_pending_requests
    live_scanner_server._active_and_pending_requests = MAX_GPU_QUEUE

    try:
        img = Image.new("RGB", (100, 100), color=(0, 0, 0))
        buf = io.BytesIO()
        img.save(buf, format="JPEG")
        buf.seek(0)
        files = {"file": ("overflow.jpg", buf, "image/jpeg")}

        r = client.post("/scan", headers={"x-steely-auth": token}, files=files)
        assert r.status_code == 429
        assert "Retry-After" in r.headers
        assert r.headers["Retry-After"] == "3"
        assert "queue is full" in r.json()["detail"]
    finally:
        # Restore normal counter
        live_scanner_server._active_and_pending_requests = orig_val


def test_api_v1_scan_url_base64_and_bearer_auth():
    """Verifies /api/v1/scan_url with Base64 payload and standard Authorization: Bearer header."""
    import base64

    img = Image.new("RGB", (320, 320), color=(80, 90, 100))
    buf = io.BytesIO()
    img.save(buf, format="JPEG")
    b64_img = base64.b64encode(buf.getvalue()).decode("ascii")

    r = client.post(
        "/api/v1/scan_url",
        headers={"Authorization": "Bearer steely2026"},
        json={
            "image_base64": f"data:image/jpeg;base64,{b64_img}",
            "conf_threshold": 0.35,
            "return_listing_draft": True,
        },
    )
    assert r.status_code == 200
    data = r.json()
    assert data.get("success") is True
    assert "draft_listing" in data
    assert "vision_scan" in data
    assert "classified_components" in data["vision_scan"]


if __name__ == "__main__":
    pytest.main(["-v", __file__])
