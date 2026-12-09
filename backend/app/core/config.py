import ipaddress
import os
from functools import lru_cache
from pathlib import Path
from typing import Annotated
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

from pydantic import AliasChoices, Field, field_validator, model_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parents[2]
REPO_ROOT = BACKEND_DIR.parent


def _is_private_host(origin: str) -> bool:
    host = urlsplit(origin).hostname or ""
    if host == "localhost" or host.endswith((".local", ".lan", ".internal", ".home.arpa")):
        return True
    try:
        address = ipaddress.ip_address(host)
    except ValueError:
        return False
    return address.is_private or address.is_loopback or address.is_link_local


def normalise_database_url(value: str) -> str:
    """A PostgreSQL URL for SQLAlchemy's psycopg driver. Accepts the forms hosted providers hand out
    (postgres://, postgresql://) and asks for TLS (sslmode=require) on any host that is not local or private."""
    value = value.strip()
    for prefix in ("postgres://", "postgresql://"):
        if value.startswith(prefix):
            value = "postgresql+psycopg://" + value[len(prefix) :]
    if not value.startswith("postgresql+psycopg://"):
        raise ValueError("DATABASE_URL must use PostgreSQL with the psycopg driver")
    parts = urlsplit(value)
    query = dict(parse_qsl(parts.query, keep_blank_values=True))
    host = parts.hostname or ""
    # Single-label names (a Docker service such as "db") are local too.
    if "." in host and "sslmode" not in query and not _is_private_host(f"http://{host}"):
        query["sslmode"] = "require"
        value = urlunsplit(parts._replace(query=urlencode(query)))
    return value


PLACEHOLDER_MARKERS = (
    "changeme",
    "replaceme",
    "replacewith",
    "placeholder",
    "example",
    "yoursecret",
    "secretkey",
    "notused",
    "insecure",
    "default",
    "longrandomsecret",
)


def is_placeholder_secret(value: str) -> bool:
    """True for documentation placeholders (e.g. the .env.example value) and obviously low-variety secrets."""
    folded = "".join(ch for ch in value.lower() if ch.isalnum())
    return any(marker in folded for marker in PLACEHOLDER_MARKERS) or len(set(value)) < 10


class Settings(BaseSettings):
    """Runtime configuration: process environment first, then exactly one env
    file — ENV_FILE if set (production: /etc/ai-club/production.env), otherwise
    the repository-root .env.development shared with the frontend tooling."""

    model_config = SettingsConfigDict(
        env_file=os.environ.get("ENV_FILE") or REPO_ROOT / ".env.development",
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    app_name: str = "SIET AI Club API"
    app_env: Annotated[
        str,
        Field(pattern=r"^(development|test|staging|production)$", validation_alias=AliasChoices("APP_ENV", "NODE_ENV")),
    ] = "development"
    api_v1_prefix: str = "/api/v1"
    # DATABASE_URL (POSTGRES_URL is what Vercel's and Neon's integrations set). ONLINE_DATABASE_URL, when set,
    # takes precedence: a hosted PostgreSQL (Neon, Supabase, Vercel Postgres, ...) is used if available and the
    # local DATABASE_URL otherwise.
    database_url: str = Field(default="", validation_alias=AliasChoices("DATABASE_URL", "POSTGRES_URL"))
    online_database_url: str | None = Field(default=None, validation_alias=AliasChoices("ONLINE_DATABASE_URL"))
    # Serverless hosting (Vercel sets VERCEL=1): no connection pool is kept between invocations.
    serverless: bool = Field(default=False, validation_alias=AliasChoices("SERVERLESS", "VERCEL"))
    # Prepared statements and the startup time-zone option do not survive transaction-pooling proxies
    # (PgBouncer, Supavisor, Neon "-pooler" hosts). Detected from the URL unless set explicitly.
    db_prepared_statements: bool | None = Field(default=None, validation_alias=AliasChoices("DB_PREPARED_STATEMENTS"))
    session_secret: Annotated[
        str,
        Field(min_length=32, validation_alias=AliasChoices("SESSION_SECRET", "SECRET_KEY")),
    ]
    allowed_origins: Annotated[list[str], NoDecode, Field(min_length=1)] = [
        "http://127.0.0.1:5174",
        "http://localhost:5174",
    ]
    db_pool_size: Annotated[int, Field(ge=1, le=80)] = 15
    db_max_overflow: Annotated[int, Field(ge=0, le=100)] = 15
    db_pool_timeout_seconds: Annotated[int, Field(ge=1, le=120)] = 30
    db_pool_recycle_seconds: Annotated[int, Field(ge=60, le=86400)] = 1800
    session_cookie_name: str = "aiclub_session"
    csrf_cookie_name: str = "aiclub_csrf"
    session_days: Annotated[int, Field(ge=1, le=90)] = 30
    # LAN-only installations without a domain/certificate. Permits plain-HTTP origins in
    # production only for private, loopback or *.local hosts, and drops the Secure cookie flag
    # (browsers refuse Secure cookies over HTTP). Never enable for an Internet-facing site.
    allow_insecure_http: bool = Field(default=False, validation_alias=AliasChoices("ALLOW_INSECURE_HTTP"))
    # Behind Nginx: honour its X-Request-Start stamp (the moment the request reached the server), so a
    # request that waited in the socket queue of a busy worker is still judged at its arrival time (access
    # codes). Nginx overwrites any client-sent value; enable only when every request passes through Nginx.
    trust_edge_request_start: bool = Field(default=False, validation_alias=AliasChoices("TRUST_EDGE_REQUEST_START"))

    # Only one process may run scheduled work: "fastapi" (the worker service) or "none".
    jobs_owner: str = Field(default="fastapi", validation_alias=AliasChoices("JOBS_OWNER"))
    run_jobs: bool = Field(default=False, validation_alias=AliasChoices("RUN_JOBS"))

    storage_root: Path = Field(default=REPO_ROOT / "server" / "uploads", validation_alias=AliasChoices("STORAGE_ROOT"))
    max_image_bytes: int = 10 * 1024 * 1024
    max_document_bytes: int = 25 * 1024 * 1024
    max_video_bytes: int = 200 * 1024 * 1024

    # Optional: serve the built React app from FastAPI (Windows / hosts without Nginx).
    frontend_dist: Path | None = Field(default=None, validation_alias=AliasChoices("FRONTEND_DIST"))

    public_site_url: str = Field(default="http://127.0.0.1:5174", validation_alias=AliasChoices("PUBLIC_SITE_URL"))

    smtp_host: str | None = None
    smtp_port: int = 587
    smtp_username: str | None = None
    smtp_password: str | None = None
    smtp_starttls: bool = True
    smtp_from: str | None = None
    email_delivery_enabled: bool = False

    # News: published articles older than this many days are archived (never deleted).
    news_archive_days: Annotated[int, Field(ge=7, le=3650)] = Field(default=90, validation_alias=AliasChoices("NEWS_ARCHIVE_DAYS"))
    # Secret for /api/v1/internal/cron/news (Vercel Cron sends it as "Authorization: Bearer ..."; CRON_SECRET is
    # the name Vercel uses). Unset: the endpoint does not exist (404). At least 32 characters.
    news_cron_secret: str | None = Field(default=None, validation_alias=AliasChoices("NEWS_CRON_SECRET", "CRON_SECRET"))

    chat_provider: str = Field(default="faq", validation_alias=AliasChoices("CHAT_PROVIDER"))
    chat_model: str | None = None
    openai_api_key: str | None = None
    anthropic_api_key: str | None = None
    gemini_api_key: str | None = None
    local_llm_url: str | None = None

    # News reports. The headline digest needs no external service; a narrative report is written by an LLM only when
    # NEWS_REPORT_PROVIDER names a provider whose key/URL above is set ("none" by default). Narrative reports are never
    # published without an administrator's approval; on any provider failure the digest is used instead.
    news_report_provider: str = Field(default="none", validation_alias=AliasChoices("NEWS_REPORT_PROVIDER"))
    news_report_model: str | None = Field(default=None, validation_alias=AliasChoices("NEWS_REPORT_MODEL"))
    news_report_timeout_seconds: Annotated[int, Field(ge=5, le=300)] = Field(default=60, validation_alias=AliasChoices("NEWS_REPORT_TIMEOUT_SECONDS"))
    news_report_max_output_tokens: Annotated[int, Field(ge=256, le=8000)] = Field(
        default=2500, validation_alias=AliasChoices("NEWS_REPORT_MAX_OUTPUT_TOKENS")
    )
    news_report_max_input_articles: Annotated[int, Field(ge=5, le=120)] = Field(
        default=40, validation_alias=AliasChoices("NEWS_REPORT_MAX_INPUT_ARTICLES")
    )
    # Cost ceiling: provider calls allowed in any 24 hours (each attempt counts); beyond it the digest is used.
    news_report_daily_llm_calls: Annotated[int, Field(ge=0, le=500)] = Field(default=20, validation_alias=AliasChoices("NEWS_REPORT_DAILY_LLM_CALLS"))
    news_report_retries: Annotated[int, Field(ge=0, le=3)] = Field(default=1, validation_alias=AliasChoices("NEWS_REPORT_RETRIES"))

    # News illustrations. Off unless NEWS_IMAGE_PROVIDER names a provider whose key is set AND NEWS_IMAGE_MODEL is
    # chosen explicitly (no default model: the model decides the price). Articles without artwork show a designed
    # category cover. Only new articles are illustrated; older ones only with NEWS_IMAGE_BACKFILL=true, which should be
    # set after the cost of a small sample has been checked (scripts: `python -m app.services.news.illustrations sample`).
    news_image_provider: str = Field(default="none", validation_alias=AliasChoices("NEWS_IMAGE_PROVIDER"))
    news_image_model: str | None = Field(default=None, validation_alias=AliasChoices("NEWS_IMAGE_MODEL"))
    news_image_quality: str = Field(default="low", validation_alias=AliasChoices("NEWS_IMAGE_QUALITY"))
    news_image_size: str = Field(default="1536x1024", validation_alias=AliasChoices("NEWS_IMAGE_SIZE"))
    news_image_timeout_seconds: Annotated[int, Field(ge=10, le=300)] = Field(default=120, validation_alias=AliasChoices("NEWS_IMAGE_TIMEOUT_SECONDS"))
    # Cost ceiling: generation attempts allowed in any 24 hours, and per background run.
    news_image_daily_limit: Annotated[int, Field(ge=0, le=1000)] = Field(default=20, validation_alias=AliasChoices("NEWS_IMAGE_DAILY_LIMIT"))
    news_image_batch: Annotated[int, Field(ge=1, le=20)] = Field(default=3, validation_alias=AliasChoices("NEWS_IMAGE_BATCH"))
    news_image_backfill: bool = Field(default=False, validation_alias=AliasChoices("NEWS_IMAGE_BACKFILL"))
    # "New" articles: published within this many days (older ones wait for the backfill).
    news_image_new_days: Annotated[int, Field(ge=1, le=30)] = Field(default=2, validation_alias=AliasChoices("NEWS_IMAGE_NEW_DAYS"))

    @field_validator("database_url", "online_database_url")
    @classmethod
    def require_postgresql(cls, value: str | None) -> str | None:
        if value is None or not value.strip():
            return None if value is None else ""
        return normalise_database_url(value)

    @model_validator(mode="after")
    def choose_database(self) -> "Settings":
        if self.online_database_url:
            self.database_url = self.online_database_url
        if not self.database_url:
            raise ValueError("DATABASE_URL (or ONLINE_DATABASE_URL for a hosted PostgreSQL) must be set")
        return self

    @field_validator("frontend_dist", mode="before")
    @classmethod
    def empty_frontend_dist_is_off(cls, value):
        return None if value is None or (isinstance(value, str) and not value.strip()) else value

    @field_validator("frontend_dist", mode="after")
    @classmethod
    def anchor_frontend_dist(cls, value: Path | None) -> Path | None:
        return None if value is None else (value if value.is_absolute() else (REPO_ROOT / value).resolve())

    @field_validator("storage_root", mode="after")
    @classmethod
    def anchor_storage_root(cls, value: Path) -> Path:
        # Relative paths (e.g. ./server/data/local-storage) are relative to the repository root,
        # matching the legacy Express service, regardless of the process working directory.
        return value if value.is_absolute() else (REPO_ROOT / value).resolve()

    @field_validator("allowed_origins", mode="before")
    @classmethod
    def parse_and_restrict_origins(cls, values: list[str] | str) -> list[str]:
        if isinstance(values, str):
            values = values.split(",")
        origins = [origin.strip().rstrip("/") for origin in values if origin.strip()]
        if not origins or "*" in origins:
            raise ValueError("ALLOWED_ORIGINS must list one or more explicit origins")
        if any(not origin.startswith(("https://", "http://")) for origin in origins):
            raise ValueError("Each allowed origin must be an explicit HTTP(S) origin")
        return origins

    @field_validator("news_cron_secret", mode="after")
    @classmethod
    def strong_cron_secret(cls, value: str | None) -> str | None:
        if value is None or not value.strip():
            return None
        if len(value) < 32 or is_placeholder_secret(value):
            raise ValueError("NEWS_CRON_SECRET/CRON_SECRET must be a random value of at least 32 characters (openssl rand -hex 32)")
        return value

    @model_validator(mode="after")
    def production_guardrails(self) -> "Settings":
        if self.app_env == "production":
            if is_placeholder_secret(self.session_secret):
                raise ValueError(
                    "SESSION_SECRET must be replaced with a long random value before production startup (for example: openssl rand -hex 32)"
                )
            insecure = [origin for origin in self.allowed_origins if origin.startswith("http://")]
            if insecure and not self.allow_insecure_http:
                raise ValueError("Production ALLOWED_ORIGINS must use HTTPS (set ALLOW_INSECURE_HTTP=true only for a LAN-only install)")
            if insecure and not all(_is_private_host(origin) for origin in insecure):
                raise ValueError("ALLOW_INSECURE_HTTP only permits private-network, loopback or .local origins")
        return self

    @property
    def secure_cookies(self) -> bool:
        return self.app_env in {"staging", "production"} and not self.allow_insecure_http

    @property
    def using_online_database(self) -> bool:
        return bool(self.online_database_url)

    @property
    def database_behind_pooler(self) -> bool:
        parts = urlsplit(self.database_url)
        return "-pooler" in (parts.hostname or "") or "pooler." in (parts.hostname or "") or parts.port == 6543

    @property
    def use_prepared_statements(self) -> bool:
        return self.db_prepared_statements if self.db_prepared_statements is not None else not self.database_behind_pooler

    @property
    def sync_database_url(self) -> str:
        return self.database_url

    @property
    def libpq_database_url(self) -> str:
        return self.database_url.replace("postgresql+psycopg://", "postgresql://", 1)


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()


settings = get_settings()
