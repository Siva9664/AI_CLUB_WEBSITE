import pytest
from pydantic import ValidationError

from app.core.config import Settings

BASE = {
    "database_url": "postgresql://user:pw@127.0.0.1:5432/db",
    "session_secret": "9f2c4e7a1b8d3f6e0a5c2b9d4e7f1a3c8b6d0e2f5a9c7b1d",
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


@pytest.mark.parametrize("value", ["", "   "])
def test_empty_frontend_dist_means_not_served(value):
    assert build(app_env="development", allowed_origins="http://127.0.0.1:5174", frontend_dist=value).frontend_dist is None


def test_relative_frontend_dist_is_anchored_to_the_repository():
    from app.core.config import REPO_ROOT

    settings = build(app_env="development", allowed_origins="http://127.0.0.1:5174", frontend_dist="frontend/dist")
    assert settings.frontend_dist == (REPO_ROOT / "frontend" / "dist").resolve()


@pytest.mark.parametrize(
    "secret",
    [
        "CHANGE_ME_long_random_secret_at_least_32_chars",  # the .env.example value
        "replace-with-a-long-random-session-secret-value",
        "changeme-changeme-changeme-changeme-changeme",
        "x" * 48,
    ],
)
def test_production_rejects_placeholder_session_secrets(secret):
    with pytest.raises(ValidationError, match="SESSION_SECRET"):
        build(session_secret=secret, allowed_origins="https://club.example.org")


def test_env_example_secret_is_rejected_in_production():
    from app.core.config import REPO_ROOT, is_placeholder_secret

    line = next(line for line in (REPO_ROOT / ".env.example").read_text().splitlines() if line.startswith("SESSION_SECRET="))
    assert is_placeholder_secret(line.split("=", 1)[1])
