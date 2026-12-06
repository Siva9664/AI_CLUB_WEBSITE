"""Sheets tests: Google is replaced by httpx.MockTransport; nothing leaves the machine."""

import json

import httpx
import pytest

from app.services.sheets import service


class FakeGoogle:
    def __init__(self):
        self.calls: list[dict] = []
        self.script: list[int] = []  # status codes consumed first, then 200
        self.values: list[list[str]] = []  # returned by GET (the "live sheet")

    def handler(self, request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content) if request.content else {}
        self.calls.append({"method": request.method, "path": request.url.raw_path.decode(), "body": body,
                           "auth": request.headers.get("authorization")})
        if self.script:
            code = self.script.pop(0)
            if code != 200:
                return httpx.Response(code, json={"error": {"message": "x"}})
        if request.method == "GET":
            return httpx.Response(200, json={"values": self.values})
        return httpx.Response(200, json={})

    def written_rows(self) -> list[list[str]]:
        out = []
        for call in self.calls:
            for chunk in call["body"].get("data", []):
                out.extend(chunk["values"])
        return out

    def data_rows(self) -> list[list[str]]:
        return [r for r in self.written_rows() if r and r[0] not in ("user_id", "group_id")]


@pytest.fixture
def google(monkeypatch):
    fake = FakeGoogle()

    async def token() -> str:
        return "fake-token"

    async def no_sleep(_: float) -> None:
        return None

    monkeypatch.setitem(service.HOOKS, "transport", httpx.MockTransport(fake.handler))
    monkeypatch.setitem(service.HOOKS, "token", token)
    monkeypatch.setitem(service.HOOKS, "sleep", no_sleep)
    return fake


@pytest.fixture
def configured(monkeypatch, tmp_path):
    key = tmp_path / "key.json"
    key.write_text("{}")
    monkeypatch.setenv("GOOGLE_SHEETS_ENABLED", "true")
    monkeypatch.setenv("GOOGLE_SHEETS_SPREADSHEET_ID", "sheet-id-abcdef")
    monkeypatch.setenv("GOOGLE_SERVICE_ACCOUNT_FILE", str(key))
    monkeypatch.delenv("GOOGLE_SHEETS_WORKSHEET", raising=False)


@pytest.fixture
async def signed_in(make_user, client):
    """signed_in(role_key, **kwargs) -> (client, user, password), each with its own cookie jar."""
    from app.main import app

    api_client = type(client)
    opened: list[httpx.AsyncClient] = []

    async def factory(role_key: str = "student", **kwargs):
        user, password = make_user(role_key, **kwargs)
        http = httpx.AsyncClient(transport=httpx.ASGITransport(app=app, client=("127.0.0.1", 50000)), base_url="http://testserver")
        opened.append(http)
        api = api_client(http)
        await api.login(user["member_id"], password)
        return api, user, password

    yield factory
    for http in opened:
        await http.aclose()
