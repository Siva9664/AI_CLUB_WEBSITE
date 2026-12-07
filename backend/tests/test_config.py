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


# Hosted ("online") PostgreSQL and serverless hosting.
LOCAL = "postgresql://user:pw@127.0.0.1:5432/db"


def hosted(**overrides):
    return build(allowed_origins="https://aiclub.example.org", **overrides)


def test_online_database_url_is_used_when_available():
    settings = hosted(database_url=LOCAL, online_database_url="postgres://u:p@ep-cool-1.eu-central-1.aws.neon.tech/club")
    assert settings.database_url == "postgresql+psycopg://u:p@ep-cool-1.eu-central-1.aws.neon.tech/club?sslmode=require"
    assert settings.using_online_database is True


@pytest.mark.parametrize("value", [None, "", "  "])
def test_local_database_is_used_without_an_online_one(value):
    settings = hosted(database_url=LOCAL, online_database_url=value)
    assert settings.database_url == "postgresql+psycopg://user:pw@127.0.0.1:5432/db"
    assert settings.using_online_database is False


def test_postgres_url_from_hosting_integrations_is_accepted():
    settings = Settings(
        _env_file=None,
        POSTGRES_URL="postgresql://u:p@db.example.supabase.co:5432/postgres?sslmode=verify-full",
        session_secret=BASE["session_secret"],
        app_env="development",
    )
    assert settings.database_url == "postgresql+psycopg://u:p@db.example.supabase.co:5432/postgres?sslmode=verify-full"


def test_a_database_url_is_required():
    with pytest.raises(ValidationError, match="DATABASE_URL"):
        Settings(_env_file=None, session_secret=BASE["session_secret"], app_env="development", database_url="")


@pytest.mark.parametrize("host", ["127.0.0.1", "localhost", "192.168.1.5", "db"])
def test_tls_is_not_forced_on_local_hosts(host):
    assert "sslmode" not in hosted(database_url=f"postgresql://u:p@{host}:5432/club").database_url


def test_non_postgres_urls_are_rejected():
    with pytest.raises(ValidationError, match="PostgreSQL"):
        hosted(online_database_url="mysql://u:p@db.example.com/club")


@pytest.mark.parametrize(
    ("url", "explicit", "prepared"),
    [
        ("postgresql://u:p@ep-cool-1-pooler.eu-central-1.aws.neon.tech/club", None, False),
        ("postgresql://u:p@aws-0-ap-south-1.pooler.supabase.com:6543/postgres", None, False),
        ("postgresql://u:p@ep-cool-1.eu-central-1.aws.neon.tech/club", None, True),
        ("postgresql://u:p@ep-cool-1-pooler.eu-central-1.aws.neon.tech/club", True, True),
    ],
)
def test_prepared_statements_are_off_behind_a_transaction_pooler(url, explicit, prepared):
    assert hosted(online_database_url=url, db_prepared_statements=explicit).use_prepared_statements is prepared


def test_engine_options_for_serverless_and_pooled_connections():
    from sqlalchemy.pool import NullPool

    from app.core.database import engine_options

    config = hosted()
    server = engine_options(config)
    assert server["pool_size"] == config.db_pool_size and server["connect_args"] == {"options": "-c timezone=UTC"}
    serverless = engine_options(hosted(serverless=True, online_database_url="postgresql://u:p@ep-1-pooler.x.neon.tech/club"))
    assert serverless["poolclass"] is NullPool and "pool_size" not in serverless
    assert serverless["connect_args"] == {"prepare_threshold": None}


def test_the_test_suite_never_uses_an_online_database():
    from app.core.config import settings

    assert settings.using_online_database is False
    assert "/aiclub_pytest_" in settings.database_url
