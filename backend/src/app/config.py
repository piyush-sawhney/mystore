from __future__ import annotations

from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    app_env: Literal["development", "test", "production"] = "development"
    app_name: str = "MyStore"
    api_prefix: str = "/api/v1"
    log_level: str = "INFO"

    public_base_url: str = "https://app.in"
    invite_base_url: str = "https://app.in/join"
    storefront_media_base_url: str = "https://media.app.in"
    frontend_dist: str = "../frontend/dist"

    database_url_runtime: str = "postgresql://app_runtime:app_runtime@localhost:6432/mystore"
    database_url_admin: str = "postgresql://app_admin:app_admin@localhost:6432/mystore"
    database_url_worker: str = "postgresql://app_worker:app_worker@localhost:6432/mystore"
    db_pool_min: int = 1
    db_pool_max: int = 10
    db_pool_timeout_seconds: float = 10.0

    jwt_secret: str = "dev-only-change-me-use-at-least-32-bytes"  # noqa: S105 - env override
    jwt_algorithm: str = "HS256"
    access_token_ttl_seconds: int = 15 * 60
    refresh_token_ttl_seconds: int = 30 * 24 * 60 * 60
    google_client_id: str | None = None

    r2_account_id: str | None = None
    r2_access_key_id: str | None = None
    r2_secret_access_key: str | None = None
    r2_bucket: str = "mystore-media"
    r2_public_base_url: str = "https://media.app.in"
    r2_presign_ttl_seconds: int = 120
    # Local disk is the default; set MEDIA_STORAGE=r2 (plus the R2 keys above)
    # to switch the same presigned-upload flow to Cloudflare R2.
    media_storage: Literal["local", "r2"] = "local"
    local_media_dir: str = "media"

    vapid_private_key: str | None = None
    vapid_public_key: str | None = None
    vapid_subject: str = "mailto:ops@app.in"

    razorpay_key_id: str | None = None
    razorpay_key_secret: str | None = None
    razorpay_webhook_secret: str | None = None

    platform_state_code: str = "07"
    platform_gst_enabled: bool = False
    platform_legal_name: str | None = None
    platform_gstin: str | None = None
    platform_billing_address: str | None = None

    cors_origins: str = "http://localhost:5173"
    idempotency_ttl_hours: int = 24
    admin_host: str | None = None
    admin_allowed_cidrs: str = ""

    @property
    def cors_origin_list(self) -> list[str]:
        return [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]

    @property
    def admin_allowed_cidr_list(self) -> list[str]:
        return [entry.strip() for entry in self.admin_allowed_cidrs.split(",") if entry.strip()]

    @property
    def media_base_url(self) -> str:
        if self.media_storage == "r2":
            return (self.r2_public_base_url or self.storefront_media_base_url).rstrip("/")
        return "/media"

    @property
    def local_media_path(self) -> Path:
        """Absolute local media root (backend/media by default)."""
        path = Path(self.local_media_dir)
        if not path.is_absolute():
            path = Path(__file__).resolve().parents[2] / path
        return path


@lru_cache
def get_settings() -> Settings:
    return Settings()
