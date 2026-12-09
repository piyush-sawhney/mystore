"""Environment configuration for the black-box API suite."""

from __future__ import annotations

from functools import lru_cache
from typing import Literal

from pydantic_settings import BaseSettings, SettingsConfigDict

TestEnv = Literal["local", "dev", "test", "prod"]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    test_env: TestEnv = "local"
    api_base_url: str = "http://localhost:8000"
    web_base_url: str = "http://localhost:5173"
    admin_base_url: str | None = None
    http_timeout_seconds: float = 10.0
    http2: bool = False
    # FastAPI runs dependency teardown (the DB commit) after sending the
    # response; a short pause keeps black-box read-after-write assertions sane.
    write_settle_seconds: float = 0.05

    canary_email: str | None = None
    canary_password: str | None = None
    canary_refresh_token: str | None = None
    canary_slug: str | None = None
    admin_api_token: str | None = None
    webhook_test_secret: str | None = None

    @property
    def is_prod(self) -> bool:
        return self.test_env == "prod"


@lru_cache
def get_settings() -> Settings:
    return Settings()
