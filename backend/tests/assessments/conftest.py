"""Fixtures and helpers for the assessment engine tests."""

import os
from datetime import UTC, datetime, timedelta

import httpx
import pytest

from app.services.assessments import clock


def pytest_configure(config):
    config.addinivalue_line("markers", "slow: waits in real time (run with RUN_SLOW=1)")


def pytest_collection_modifyitems(config, items):
    if os.environ.get("RUN_SLOW") == "1":
        return
    skip = pytest.mark.skip(reason="real-time test; set RUN_SLOW=1 to run")
    for item in items:
        if "slow" in item.keywords:
            item.add_marker(skip)


@pytest.fixture
def frozen():
    """Freeze the engine clock; returns a controller with .set(dt), .advance(seconds) and .now."""

    class Controller:
        def __init__(self):
            self.now = datetime.now(UTC).replace(microsecond=0)
            clock.freeze(self.now)

        def set(self, value: datetime) -> datetime:
            self.now = value
            clock.freeze(value)
            return value

        def advance(self, seconds: float) -> datetime:
            return self.set(self.now + timedelta(seconds=seconds))

    controller = Controller()
    yield controller
    clock.unfreeze()


@pytest.fixture
async def signed_in(make_user, client):
    """signed_in(role_key, **make_user_kwargs) -> (api_client, user); each call has its own cookie jar."""
    from app.main import app

    api_client = type(client)
    opened: list[httpx.AsyncClient] = []

    async def factory(role_key: str = "student", **kwargs):
        user, password = make_user(role_key, **kwargs)
        http = httpx.AsyncClient(transport=httpx.ASGITransport(app=app, client=("127.0.0.1", 50000)), base_url="http://testserver")
        opened.append(http)
        api = api_client(http)
        await api.login(user["member_id"], password)
        return api, user

    yield factory
    for http in opened:
        await http.aclose()


@pytest.fixture
async def manager(signed_in):
    api, user = await signed_in("assessment_manager")
    return api
