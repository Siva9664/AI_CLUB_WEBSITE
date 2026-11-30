from pydantic_settings import BaseSettings, SettingsConfigDict
from typing import Annotated
from pydantic import Field

class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8")
    # Application settings
    PROJECT_NAME: str = "AI Club Backend"
    API_V1_STR: str = "/api/v1"
    # Database
    DATABASE_URL: Annotated[str, Field(env="DATABASE_URL")]
    # Secret key for session cookies
    SECRET_KEY: Annotated[str, Field(env="SECRET_KEY")]
    # Session settings
    SESSION_COOKIE_NAME: str = "session_id"
    SESSION_MAX_AGE: int = 60 * 60 * 24 * 7  # 1 week
    SESSION_IDLE_TIMEOUT: int = 60 * 30  # 30 minutes
    SESSION_ABSOLUTE_TIMEOUT: int = 60 * 60 * 12  # 12 hours

settings = Settings()
