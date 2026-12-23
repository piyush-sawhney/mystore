from __future__ import annotations

import json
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

    # Auth throttling. nginx adds a shared per-IP layer; the app adds the
    # per-email limit and keeps enforcing when the API is exposed directly.
    auth_rate_limit_enabled: bool = True
    auth_login_ip_per_minute: int = 20
    auth_login_email_per_minute: int = 5
    auth_register_ip_per_hour: int = 10
    auth_refresh_ip_per_minute: int = 60
    auth_google_ip_per_minute: int = 20
    auth_password_reset_ip_per_hour: int = 5
    auth_password_reset_email_per_hour: int = 3
    auth_verify_resend_ip_per_hour: int = 10

    # Soft email verification. Keep true in production; test deployments that
    # cannot read the mailbox can disable it.
    email_verification_required: bool = True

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
    # JSON map of "<plan_code>:<billing_interval>" to Razorpay Plan IDs, e.g.
    # {"solo:quarterly": "plan_...", "shop_pro:yearly": "plan_..."}.
    # Test and live accounts have different Plan IDs, so this is per deployment.
    razorpay_plan_ids: str | None = None
    # Billing cycles for an AutoPay mandate (quarterly = 4/year).
    razorpay_subscription_total_count: int = 120
    # The 3-knob plan is one-time checkout; AutoPay code is kept dormant.
    razorpay_autopay_enabled: bool = False

    platform_state_code: str = "07"
    platform_gst_enabled: bool = False
    platform_legal_name: str | None = None
    platform_gstin: str | None = None
    platform_billing_address: str | None = None

    cors_origins: str = "http://localhost:5173"
    idempotency_ttl_hours: int = 24
    admin_host: str | None = None
    admin_allowed_cidrs: str = ""

    # Transactional email (password reset + platform GST receipt). Any SMTP
    # provider works; ZeptoMail/SES just need their host and credentials.
    # Left empty, messages are logged in development and skipped in production.
    smtp_host: str | None = None
    smtp_port: int = 587
    smtp_username: str | None = None
    smtp_password: str | None = None
    smtp_from_email: str = "no-reply@app.in"
    smtp_from_name: str = "MyStore"
    smtp_starttls: bool = True
    smtp_ssl: bool = False
    smtp_timeout_seconds: float = 15.0

    @property
    def cors_origin_list(self) -> list[str]:
        return [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]

    def ensure_production_safe(self) -> None:
        """Crash at startup instead of running production with dev defaults."""
        if self.app_env != "production":
            return
        weak_secrets = {
            "",
            "secret",
            "change-me",
            "dev-only-change-me-use-at-least-32-bytes",
        }
        if self.jwt_secret.strip() in weak_secrets or len(self.jwt_secret.encode()) < 32:
            raise RuntimeError(
                "JWT_SECRET must be a random value of at least 32 bytes in production "
                "(the development default is not allowed)."
            )

    @property
    def admin_allowed_cidr_list(self) -> list[str]:
        return [entry.strip() for entry in self.admin_allowed_cidrs.split(",") if entry.strip()]

    @property
    def razorpay_plan_map(self) -> dict[str, str]:
        """Parsed ``RAZORPAY_PLAN_IDS``; malformed input disables AutoPay."""
        if not self.razorpay_plan_ids:
            return {}
        try:
            raw = json.loads(self.razorpay_plan_ids)
        except json.JSONDecodeError:
            return {}
        if not isinstance(raw, dict):
            return {}
        return {
            str(key): str(value)
            for key, value in raw.items()
            if isinstance(value, str) and value.startswith("plan_")
        }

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
