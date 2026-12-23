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
    refresh_token: str = Field(min_length=10)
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

    @classmethod
    def from_row(cls, row: dict[str, Any]) -> UserOut:
        return cls(
            id=row["id"],
            full_name=row["full_name"],
            email=row.get("primary_email"),
            email_verified=row.get("email_verified_at") is not None,
            is_platform_admin=bool(row.get("is_platform_admin")),
        )


class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"  # noqa: S105 - OAuth token type label
    expires_in: int
    refresh_token: str
    user: UserOut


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


class PushKeys(BaseModel):
    p256dh: str = Field(min_length=10)
    auth: str = Field(min_length=5)


class PushSubscriptionRequest(BaseModel):
    endpoint: str = Field(min_length=10, max_length=2048)
    keys: PushKeys
    device_label: str | None = Field(default=None, max_length=120)


class MessageResponse(BaseModel):
    message: str
