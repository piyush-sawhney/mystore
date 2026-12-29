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

    # Empty = same-origin/relative links (the tab origin on the frontend).
    # Production deployments set PUBLIC_BASE_URL to their real domain.
    public_base_url: str = ""
    invite_base_url: str = ""
    storefront_media_base_url: str = ""
    frontend_dist: str = "../frontend/dist"

    # Public branding and legal identity, injected into the SPA at runtime so
    # one image serves every stage. These values are visible to every visitor:
    # never put a secret here.
    legal_entity_name: str | None = None
    legal_address: str | None = None
    support_email: str | None = None
    support_phone: str | None = None
    grievance_officer: str | None = None
    grievance_email: str | None = None
    legal_jurisdiction: str | None = None
    # Optional absolute API origin for the SPA; empty means same origin.
    frontend_api_base: str | None = None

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
    # The long-lived refresh token is carried in an HttpOnly cookie so frontend
    # JavaScript (and therefore an XSS payload) can never read it.
    refresh_cookie_name: str = "mystore_refresh"
    refresh_cookie_secure: bool | None = None
    google_client_id: str | None = None
    # Key material for encrypting TOTP secrets at rest. Unset = derive from
    # JWT_SECRET; set it explicitly if you ever rotate the JWT secret.
    mfa_secret_key: str | None = None
    # Field-encryption key for merchant UPI IDs at rest (AES-256-GCM + HMAC
    # blind index). Mandatory in production: losing or rotating it makes
    # stored UPI IDs unreadable, so it must be independent of JWT_SECRET.
    field_encryption_key: str | None = None
    upi_pending_hours: int = 24
    # A pending storefront request keeps its slot for this long before the
    # worker releases the soft hold. Accepting later re-checks capacity.
    booking_hold_ttl_minutes: int = 60
    # Founder alert recipient for fleet-wide anomalies (e.g. UPI-change burst).
    platform_alert_email: str | None = None
    # WebAuthn (passkey) relying-party overrides. Unset = derived from
    # PUBLIC_BASE_URL, which is the correct same-origin PWA deployment.
    webauthn_rp_id: str | None = None
    webauthn_origin: str | None = None

    # Auth throttling. nginx adds a shared per-IP layer; the app adds the
    # per-email limit and keeps enforcing when the API is exposed directly.
    auth_rate_limit_enabled: bool = True
    auth_login_ip_per_minute: int = 20
    auth_login_email_per_minute: int = 5
    auth_register_ip_per_hour: int = 10
    auth_refresh_ip_per_minute: int = 60
    auth_google_ip_per_minute: int = 20
    auth_passkey_ip_per_minute: int = 20
    auth_password_reset_ip_per_hour: int = 5
    auth_password_reset_email_per_hour: int = 3
    auth_verify_resend_ip_per_hour: int = 10
    auth_mfa_ip_per_minute: int = 10
    auth_mfa_user_per_minute: int = 5

    # Breached-password check (Have I Been Pwned k-anonymity range API).
    # Fail-open: a network problem must never block signup or password reset.
    password_breach_check_enabled: bool = True
    password_breach_timeout_seconds: float = 2.0

    # Soft email verification. Keep true in production; test deployments that
    # cannot read the mailbox can disable it.
    email_verification_required: bool = True

    r2_account_id: str | None = None
    r2_access_key_id: str | None = None
    r2_secret_access_key: str | None = None
    r2_bucket: str = "mystore-media"
    r2_public_base_url: str = ""
    r2_presign_ttl_seconds: int = 120
    # Local disk is the default; set MEDIA_STORAGE=r2 (plus the R2 keys above)
    # to switch the same presigned-upload flow to Cloudflare R2.
    media_storage: Literal["local", "r2"] = "local"
    local_media_dir: str = "media"

    vapid_private_key: str | None = None
    vapid_public_key: str | None = None
    vapid_subject: str = "mailto:ops@localhost"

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
    # Founder admin API throttle, per admin user.
    admin_rate_limit_per_minute: int = 120

    # Transactional email (password reset + platform GST receipt). Any SMTP
    # provider works; ZeptoMail/SES just need their host and credentials.
    # Left empty, messages are logged in development and skipped in production.
    smtp_host: str | None = None
    smtp_port: int = 587
    smtp_username: str | None = None
    smtp_password: str | None = None
    smtp_from_email: str = "no-reply@localhost"
    smtp_from_name: str | None = None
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
        field_key = (self.field_encryption_key or "").strip()
        if field_key in weak_secrets or len(field_key.encode()) < 32:
            raise RuntimeError(
                "FIELD_ENCRYPTION_KEY must be set to a random value of at least 32 bytes "
                "in production; it encrypts merchant UPI IDs and must be independent of "
                "JWT_SECRET."
            )

    @property
    def admin_allowed_cidr_list(self) -> list[str]:
        return [entry.strip() for entry in self.admin_allowed_cidrs.split(",") if entry.strip()]

    @property
    def mfa_key_material(self) -> str:
        """Key used to encrypt TOTP secrets; MFA_SECRET_KEY wins over JWT_SECRET."""
        return self.mfa_secret_key or self.jwt_secret

    @property
    def field_key_material(self) -> str:
        """Key material for UPI field encryption; FIELD_ENCRYPTION_KEY wins.

        The JWT fallback exists only so local development works with zero
        setup; production refuses to start without an explicit key.
        """
        return self.field_encryption_key or self.jwt_secret

    @property
    def refresh_cookie_secure_resolved(self) -> bool:
        if self.refresh_cookie_secure is not None:
            return self.refresh_cookie_secure
        return self.app_env == "production" or self.public_base_url.lower().startswith(
            "https://"
        )

    @property
    def webauthn_rp_id_resolved(self) -> str:
        if self.webauthn_rp_id:
            return self.webauthn_rp_id.strip().lower()
        from urllib.parse import urlparse

        return (urlparse(self.public_base_url).hostname or "localhost").lower()

    @property
    def webauthn_origin_resolved(self) -> str:
        if self.webauthn_origin:
            return self.webauthn_origin.strip().rstrip("/")
        from urllib.parse import urlparse

        parsed = urlparse(self.public_base_url)
        origin = f"{parsed.scheme}://{parsed.netloc}"
        return origin.rstrip("/") if parsed.netloc else "http://localhost:5173"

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
