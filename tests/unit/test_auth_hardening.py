"""Auth hardening helpers: cookies, password policy, audit input validation."""

from __future__ import annotations

import hashlib

import pytest

from app.auth_audit import _valid_ip
from app.config import Settings
from app.domains.auth.schemas import RefreshRequest, TokenResponse
from app.errors import AppError
from app.password_policy import breached_password_count, ensure_password_allowed

SECRET = "x" * 64


def test_token_response_never_exposes_the_refresh_token() -> None:
    assert "refresh_token" not in TokenResponse.model_fields


def test_refresh_request_allows_cookie_only_calls() -> None:
    assert RefreshRequest().refresh_token is None
    assert RefreshRequest(refresh_token="r" * 20).refresh_token == "r" * 20


def test_refresh_cookie_secure_defaults() -> None:
    production = Settings(
        jwt_secret=SECRET, app_env="production", public_base_url="https://shop.example"
    )
    assert production.refresh_cookie_secure_resolved is True

    https_dev = Settings(
        jwt_secret=SECRET, app_env="development", public_base_url="https://shop.example"
    )
    assert https_dev.refresh_cookie_secure_resolved is True

    local = Settings(
        jwt_secret=SECRET, app_env="development", public_base_url="http://localhost:8000"
    )
    assert local.refresh_cookie_secure_resolved is False

    explicit = Settings(
        jwt_secret=SECRET, app_env="production", refresh_cookie_secure=False
    )
    assert explicit.refresh_cookie_secure_resolved is False


@pytest.mark.asyncio
async def test_password_cannot_be_the_email() -> None:
    settings = Settings(jwt_secret=SECRET)
    with pytest.raises(AppError) as caught:
        await ensure_password_allowed(
            "owner@example.com", settings, email="owner@example.com"
        )
    assert caught.value.code == "PASSWORD_TOO_WEAK"

    with pytest.raises(AppError) as caught_local:
        await ensure_password_allowed("owner", settings, email="owner@example.com")
    assert caught_local.value.code == "PASSWORD_TOO_WEAK"


@pytest.mark.asyncio
async def test_breached_password_is_rejected(monkeypatch: pytest.MonkeyPatch) -> None:
    settings = Settings(jwt_secret=SECRET)
    monkeypatch.setattr(
        "app.password_policy.breached_password_count",
        lambda password, timeout=2.0: 42,
    )
    with pytest.raises(AppError) as caught:
        await ensure_password_allowed("hunter2hunter2", settings)
    assert caught.value.code == "PASSWORD_BREACHED"


@pytest.mark.asyncio
async def test_breach_lookup_failure_fails_open(monkeypatch: pytest.MonkeyPatch) -> None:
    settings = Settings(jwt_secret=SECRET)
    monkeypatch.setattr(
        "app.password_policy.breached_password_count",
        lambda password, timeout=2.0: None,
    )
    await ensure_password_allowed("hunter2hunter2", settings)


@pytest.mark.asyncio
async def test_breach_check_can_be_disabled(monkeypatch: pytest.MonkeyPatch) -> None:
    called = []
    settings = Settings(jwt_secret=SECRET, password_breach_check_enabled=False)
    monkeypatch.setattr(
        "app.password_policy.breached_password_count",
        lambda password, timeout=2.0: called.append(password) or 99,
    )
    await ensure_password_allowed("hunter2hunter2", settings)
    assert called == []


def test_breach_count_matches_sha1_suffix(monkeypatch: pytest.MonkeyPatch) -> None:
    digest = hashlib.sha1(b"password").hexdigest().upper()  # noqa: S324
    prefix, suffix = digest[:5], digest[5:]
    monkeypatch.setattr(
        "app.password_policy._lookup_range",
        lambda wanted, timeout: {suffix: 123} if wanted == prefix else {},
    )
    assert breached_password_count("password") == 123
    assert breached_password_count("not-password") == 0


def test_audit_ip_validation() -> None:
    assert _valid_ip("203.0.113.5") == "203.0.113.5"
    assert _valid_ip("2001:db8::1") == "2001:db8::1"
    assert _valid_ip("not-an-ip") is None
    assert _valid_ip("") is None
    assert _valid_ip(None) is None
