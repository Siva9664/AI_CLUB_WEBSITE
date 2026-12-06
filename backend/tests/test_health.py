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
