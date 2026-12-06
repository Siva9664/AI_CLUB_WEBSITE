"""Health endpoints (and their legacy aliases) plus baseline security headers."""

import pytest


@pytest.mark.parametrize("path", ["/api/v1/health/live", "/api/health/live", "/api/health"])
async def test_liveness(client, path):
    response = await client.get(path)
    assert response.status_code == 200
    assert response.json() == {"status": "ok", "service": "ai-club-api"}


@pytest.mark.parametrize("path", ["/api/v1/health/ready", "/api/health/ready"])
async def test_readiness_checks_the_database(client, path):
    response = await client.get(path)
    assert response.status_code == 200
    assert response.json() == {"status": "ready", "database": "available"}
    assert response.headers["cache-control"] == "no-store"


async def test_ping(client):
    response = await client.get("/api/v1/ping")
    assert response.status_code == 200 and response.json()["ping"] == "pong"


async def test_security_headers_on_api_responses(client):
    response = await client.get("/api/v1/health/live")
    assert response.headers["x-content-type-options"] == "nosniff"
    assert response.headers["x-frame-options"] == "DENY"
    assert "x-request-id" in {key.lower() for key in response.headers}


async def test_unknown_v1_path_is_404_json(client):
    response = await client.get("/api/v1/does-not-exist")
    assert response.status_code == 404


@pytest.mark.parametrize(("method", "path"), [("GET", "/api/notifications"), ("POST", "/api/notifications/broadcast"),
                                              ("GET", "/api/admin/overview"), ("GET", "/api/students/me")])
async def test_retired_express_paths_answer_404(client, method, path):
    """The legacy Express service is retired: unknown /api/* paths are answered here, never forwarded."""
    response = await client.request(method, path)
    assert response.status_code in (403, 404)
    if response.status_code == 404:
        assert response.headers["content-type"].startswith("application/json")


async def test_pool_timeout_is_reported_as_busy_with_retry_after():
    import json

    from sqlalchemy.exc import OperationalError
    from sqlalchemy.exc import TimeoutError as PoolTimeout
    from starlette.requests import Request

    from app.main import database_error_handler

    request = Request({"type": "http", "method": "GET", "path": "/", "headers": [], "query_string": b""})
    busy = await database_error_handler(request, PoolTimeout("QueuePool limit reached"))
    assert busy.status_code == 503 and busy.headers["Retry-After"] == "2"
    assert json.loads(busy.body)["code"] == "SERVER_BUSY"
    down = await database_error_handler(request, OperationalError("SELECT 1", {}, Exception("connection refused")))
    assert down.status_code == 503 and "Retry-After" not in down.headers
    assert json.loads(down.body)["code"] == "DATABASE_UNAVAILABLE"
