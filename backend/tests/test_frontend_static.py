"""Optional SPA serving (FRONTEND_DIST) used on hosts without Nginx, e.g. Windows."""

import httpx
import pytest
from fastapi import FastAPI

from app.frontend_static import mount_frontend


@pytest.fixture
def dist(tmp_path):
    root = tmp_path / "dist"
    (root / "assets").mkdir(parents=True)
    (root / "index.html").write_text("<!doctype html><title>SIET AI Club</title>")
    (root / "assets" / "app-1a2b.js").write_text("console.log(1)")
    (root / "robots.txt").write_text("User-agent: *")
    (tmp_path / "secret.txt").write_text("outside the build")
    return root


async def _client(dist):
    app = FastAPI()

    @app.get("/api/v1/ping")
    async def ping():
        return {"ping": "pong"}

    mount_frontend(app, dist)
    return httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://testserver")


async def test_spa_routes_assets_and_api_precedence(dist):
    async with await _client(dist) as client:
        home = await client.get("/")
        assert home.status_code == 200 and "SIET AI Club" in home.text
        assert home.headers["cache-control"] == "no-cache" and "frame-ancestors 'none'" in home.headers["content-security-policy"]
        route = await client.get("/student/assessments/123")
        assert route.status_code == 200 and "SIET AI Club" in route.text
        asset = await client.get("/assets/app-1a2b.js")
        assert asset.text == "console.log(1)" and "immutable" in asset.headers["cache-control"]
        assert (await client.get("/robots.txt")).text == "User-agent: *"
        assert (await client.get("/api/v1/ping")).json() == {"ping": "pong"}
        assert (await client.get("/api/v1/missing")).status_code == 404


@pytest.mark.parametrize("path", ["/../secret.txt", "/%2e%2e/secret.txt", "/assets/../../secret.txt", "/..%2fsecret.txt"])
async def test_paths_cannot_escape_the_build_directory(dist, path):
    async with await _client(dist) as client:
        response = await client.get(path)
        assert "outside the build" not in response.text


def test_missing_build_is_reported(tmp_path):
    with pytest.raises(RuntimeError, match="index.html"):
        mount_frontend(FastAPI(), tmp_path / "nowhere")
