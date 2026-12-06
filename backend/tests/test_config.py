import pytest
from pydantic import ValidationError

from app.core.config import Settings

BASE = {
    "database_url": "postgresql://user:pw@127.0.0.1:5432/db",
    "session_secret": "x" * 48,
    "app_env": "production",
}


def build(**overrides):
    return Settings(_env_file=None, **{**BASE, **overrides})


def test_production_requires_https_by_default():
    with pytest.raises(ValidationError, match="HTTPS"):
        build(allowed_origins="http://192.168.1.20")


def test_production_https_origin_keeps_secure_cookies():
    settings = build(allowed_origins="https://aiclub.example.org")
    assert settings.secure_cookies is True


@pytest.mark.parametrize("origin", ["http://192.168.1.20", "http://10.0.0.5:8080", "http://localhost", "http://aiclub.local"])
def test_lan_mode_allows_private_http_and_disables_secure_cookies(origin):
    settings = build(allowed_origins=origin, allow_insecure_http=True)
    assert settings.secure_cookies is False


@pytest.mark.parametrize("origin", ["http://aiclub.example.org", "http://8.8.8.8"])
def test_lan_mode_rejects_public_http_origins(origin):
    with pytest.raises(ValidationError, match="private-network"):
        build(allowed_origins=origin, allow_insecure_http=True)
