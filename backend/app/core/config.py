from functools import lru_cache
from typing import Annotated

from pydantic import AliasChoices, Field, field_validator, model_validator
from pydantic_settings import NoDecode
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=(".env.development", ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    app_name: str = "AI Club API"
    app_env: Annotated[
        str,
        Field(pattern=r"^(development|test|staging|production)$", validation_alias=AliasChoices("APP_ENV", "NODE_ENV")),
    ] = "development"
    api_v1_prefix: str = "/api/v1"
    database_url: str
    session_secret: Annotated[
        str,
        Field(min_length=32, validation_alias=AliasChoices("SESSION_SECRET", "SECRET_KEY")),
    ]
    allowed_origins: Annotated[list[str], NoDecode, Field(min_length=1)] = [
        "http://127.0.0.1:5174",
        "http://localhost:5174",
    ]
    db_pool_size: Annotated[int, Field(ge=1, le=50)] = 5
    db_max_overflow: Annotated[int, Field(ge=0, le=100)] = 5
    db_pool_timeout_seconds: Annotated[int, Field(ge=1, le=120)] = 10
    db_pool_recycle_seconds: Annotated[int, Field(ge=60, le=86400)] = 1800
    session_cookie_name: str = "aiclub_session"
    csrf_cookie_name: str = "aiclub_csrf"
    trust_proxy_headers: bool = False

    @field_validator("database_url")
    @classmethod
    def require_postgresql(cls, value: str) -> str:
        value = value.strip()
        if value.startswith("postgresql://"):
            value = value.replace("postgresql://", "postgresql+psycopg://", 1)
        if not value.startswith("postgresql+psycopg://"):
            raise ValueError("DATABASE_URL must use PostgreSQL with the psycopg driver")
        return value

    @field_validator("allowed_origins", mode="before")
    @classmethod
    def parse_and_restrict_origins(cls, values: list[str] | str) -> list[str]:
        if isinstance(values, str):
            values = values.split(",")
        origins = [origin.strip().rstrip("/") for origin in values if origin.strip()]
        if not origins or "*" in origins:
            raise ValueError("ALLOWED_ORIGINS must list one or more explicit origins")
        if any(not (origin.startswith("https://") or origin.startswith("http://localhost") or origin.startswith("http://127.0.0.1")) for origin in origins):
            raise ValueError("Each allowed origin must be an HTTP localhost or HTTPS origin")
        return origins

    @model_validator(mode="after")
    def production_guardrails(self) -> "Settings":
        if self.app_env == "production" and self.session_secret.lower().startswith(("replace-", "change-me", "changeme")):
            raise ValueError("SESSION_SECRET must be replaced before production startup")
        return self

    @property
    def secure_cookies(self) -> bool:
        return self.app_env in {"staging", "production"}


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()


settings = get_settings()
