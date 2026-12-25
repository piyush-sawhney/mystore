from __future__ import annotations

import uuid
from typing import Any

from pydantic import BaseModel, EmailStr, Field, field_validator

from app.security import normalize_phone


class RegisterRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)
    full_name: str = Field(min_length=1, max_length=120)
    phone: str | None = None
    accepted_terms_version: str | None = Field(default=None, max_length=20)
    accepted_privacy_version: str | None = Field(default=None, max_length=20)

    @field_validator("phone")
    @classmethod
    def _phone(cls, value: str | None) -> str | None:
        return normalize_phone(value) if value else None


class LoginRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=1, max_length=128)
    device_label: str | None = Field(default=None, max_length=120)


class GoogleLoginRequest(BaseModel):
    id_token: str = Field(min_length=10)
    device_label: str | None = Field(default=None, max_length=120)


class RefreshRequest(BaseModel):
    # Optional: the browser sends the HttpOnly cookie instead. Kept for
    # non-browser clients and for rolling deployments.
    refresh_token: str | None = Field(default=None, min_length=10, max_length=200)
    device_label: str | None = Field(default=None, max_length=120)


class ForgotPasswordRequest(BaseModel):
    email: EmailStr


class ResetPasswordRequest(BaseModel):
    token: str = Field(min_length=10, max_length=200)
    new_password: str = Field(min_length=8, max_length=128)


class VerifyEmailRequest(BaseModel):
    token: str = Field(min_length=10, max_length=200)


class UserOut(BaseModel):
    id: uuid.UUID
    full_name: str
    email: str | None
    email_verified: bool = False
    is_platform_admin: bool
    mfa_enabled: bool = False
    has_passkey: bool = False

    @classmethod
    def from_row(cls, row: dict[str, Any]) -> UserOut:
        return cls(
            id=row["id"],
            full_name=row["full_name"],
            email=row.get("primary_email"),
            email_verified=row.get("email_verified_at") is not None,
            is_platform_admin=bool(row.get("is_platform_admin")),
            mfa_enabled=row.get("totp_enabled_at") is not None,
            has_passkey=bool(row.get("has_passkey", False)),
        )


class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"  # noqa: S105 - OAuth token type label
    expires_in: int
    user: UserOut


class SessionOut(BaseModel):
    id: uuid.UUID
    device_label: str | None = None
    mfa_verified: bool = False
    current: bool = False
    created_at: Any = None
    last_used_at: Any = None
    expires_at: Any = None


class SessionListResponse(BaseModel):
    sessions: list[SessionOut]


class MembershipOut(BaseModel):
    merchant_id: uuid.UUID
    slug: str
    display_name: str
    role: str
    status: str
    permissions: list[str]


class MeResponse(BaseModel):
    user: UserOut
    memberships: list[MembershipOut]
    session_mfa_verified: bool = False


class MfaVerifyRequest(BaseModel):
    challenge_token: str = Field(min_length=10, max_length=4000)
    code: str = Field(min_length=6, max_length=20)
    device_label: str | None = Field(default=None, max_length=120)


class MfaChallengeResponse(BaseModel):
    """Returned by /login and /google instead of tokens when MFA is on."""

    mfa_required: bool = True
    challenge_token: str
    expires_in: int


class MfaSetupResponse(BaseModel):
    secret: str
    otpauth_uri: str


class MfaEnableRequest(BaseModel):
    code: str = Field(min_length=6, max_length=20)
    password: str | None = Field(default=None, max_length=128)


class MfaEnableResponse(BaseModel):
    recovery_codes: list[str]


class MfaDisableRequest(BaseModel):
    code: str = Field(min_length=6, max_length=20)
    password: str | None = Field(default=None, max_length=128)


class PushKeys(BaseModel):
    p256dh: str = Field(min_length=10)
    auth: str = Field(min_length=5)


class PushSubscriptionRequest(BaseModel):
    endpoint: str = Field(min_length=10, max_length=2048)
    keys: PushKeys
    device_label: str | None = Field(default=None, max_length=120)


class MessageResponse(BaseModel):
    message: str


class PasskeyOptionsResponse(BaseModel):
    challenge_id: uuid.UUID
    options: dict[str, Any]


class PasskeyRegisterVerifyRequest(BaseModel):
    challenge_id: uuid.UUID
    credential: dict[str, Any]
    name: str | None = Field(default=None, max_length=80)
    # Step-up proof for sessions that are no longer fresh. Accounts without a
    # password (Google-only) rely on a fresh or MFA-verified session instead.
    password: str | None = Field(default=None, max_length=128)


class PasskeyLoginRequest(BaseModel):
    challenge_id: uuid.UUID
    credential: dict[str, Any]
    device_label: str | None = Field(default=None, max_length=120)


class PasskeyOut(BaseModel):
    id: uuid.UUID
    name: str | None = None
    created_at: Any = None
    last_used_at: Any = None


class PasskeyListResponse(BaseModel):
    credentials: list[PasskeyOut]
