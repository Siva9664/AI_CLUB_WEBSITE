"""Fixtures for the content track. All data created here is synthetic test data."""

import pytest


@pytest.fixture(autouse=True)
def isolated_storage(tmp_path, monkeypatch):
    from app.core.config import settings

    monkeypatch.setattr(settings, "storage_root", tmp_path / "storage")
    monkeypatch.setattr(settings, "chat_provider", "faq")
    return tmp_path / "storage"


@pytest.fixture
async def editor(client, make_user):
    user, password = make_user("content_editor")
    await client.login(user["member_id"], password)
    return user


@pytest.fixture
def login_as(make_user):
    async def run(client, role_key: str = "content_editor", **kwargs):
        user, password = make_user(role_key, **kwargs)
        await client.login(user["member_id"], password)
        return user

    return run


@pytest.fixture
async def new_client(client):
    """Factory for an additional independent client (separate cookie jar)."""
    import httpx

    from app.main import app

    opened = []

    async def make():
        http = httpx.AsyncClient(transport=httpx.ASGITransport(app=app, client=("127.0.0.1", 50001)), base_url="http://testserver")
        opened.append(http)
        return type(client)(http)

    yield make
    for http in opened:
        await http.aclose()
