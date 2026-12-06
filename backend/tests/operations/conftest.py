"""Fixtures for the operations tests: isolated storage root and independent signed-in clients."""

import httpx
import pytest


@pytest.fixture(autouse=True)
def private_storage(tmp_path, monkeypatch):
    from app.core.config import settings

    monkeypatch.setattr(settings, "storage_root", tmp_path / "storage")
    return tmp_path / "storage"


@pytest.fixture
async def signed_in(make_user, client):
    """signed_in(role_key, **make_user_kwargs) -> (client, user, password); each call uses its own cookie jar."""
    from app.main import app

    api_client = type(client)
    opened: list[httpx.AsyncClient] = []

    async def factory(role_key: str = "student", **kwargs):
        user, password = make_user(role_key, **kwargs)
        http = httpx.AsyncClient(transport=httpx.ASGITransport(app=app, client=("127.0.0.1", 50000)), base_url="http://testserver")
        opened.append(http)
        api = api_client(http)
        if kwargs.get("status", "active") == "active" and not kwargs.get("must_change_password"):
            await api.login(user["member_id"], password)
        return api, user, password

    yield factory
    for http in opened:
        await http.aclose()
