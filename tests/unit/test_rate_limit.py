"""Sliding-window limiter and the production settings guard."""

from __future__ import annotations

import asyncio
from types import SimpleNamespace

import pytest
from starlette.requests import Request

from app.config import Settings
from app.errors import AppError
from app.rate_limit import SlidingWindowLimiter, enforce_admin_rate_limit


def _retry_after(
    limiter: SlidingWindowLimiter,
    key: str,
    *,
    limit: int,
    window_seconds: int,
    now: float | None = None,
) -> int:
    return asyncio.run(limiter.retry_after(key, limit=limit, window_seconds=window_seconds, now=now))


def test_allows_up_to_the_limit_then_reports_retry_after() -> None:
    limiter = SlidingWindowLimiter()
    for _ in range(3):
        assert _retry_after(limiter, "k", limit=3, window_seconds=60, now=100.0) == 0

    assert _retry_after(limiter, "k", limit=3, window_seconds=60, now=100.0) == 60

    # Halfway through the window the oldest hit still has 30s left.
    assert _retry_after(limiter, "k", limit=3, window_seconds=60, now=130.0) == 30


def test_window_slides_and_keys_are_independent() -> None:
    limiter = SlidingWindowLimiter()
    assert _retry_after(limiter, "a", limit=1, window_seconds=60, now=0.0) == 0
    assert _retry_after(limiter, "a", limit=1, window_seconds=60, now=1.0) == 59
    assert _retry_after(limiter, "b", limit=1, window_seconds=60, now=1.0) == 0
    assert _retry_after(limiter, "a", limit=1, window_seconds=60, now=61.0) == 0


def test_zero_limit_disables_the_check() -> None:
    limiter = SlidingWindowLimiter()
    for _ in range(100):
        assert _retry_after(limiter, "k", limit=0, window_seconds=60) == 0


def test_key_flood_is_bounded() -> None:
    limiter = SlidingWindowLimiter(max_keys=10)
    for index in range(100):
        _retry_after(limiter, f"k{index}", limit=5, window_seconds=60, now=float(index))
    assert len(limiter._hits) <= 10  # noqa: SLF001 - the bound is the behaviour under test


def _admin_request(*, app_env: str = "development", limit: int = 2) -> Request:
    app = SimpleNamespace(
        state=SimpleNamespace(
            settings=Settings(app_env=app_env, admin_rate_limit_per_minute=limit)
        )
    )
    return Request({"type": "http", "app": app, "client": ("127.0.0.1", 4321), "headers": []})


def test_admin_rate_limit_caps_each_user_separately() -> None:
    request = _admin_request(limit=2)

    async def run() -> None:
        await enforce_admin_rate_limit(request, "unit-admin-a")
        await enforce_admin_rate_limit(request, "unit-admin-a")
        with pytest.raises(AppError) as caught:
            await enforce_admin_rate_limit(request, "unit-admin-a")
        assert caught.value.status_code == 429
        assert caught.value.code == "RATE_LIMITED"
        # Another admin user has an independent counter.
        await enforce_admin_rate_limit(request, "unit-admin-b")

    asyncio.run(run())


def test_admin_rate_limit_is_skipped_in_the_test_environment() -> None:
    request = _admin_request(app_env="test", limit=1)

    async def run() -> None:
        await enforce_admin_rate_limit(request, "unit-admin-env")
        await enforce_admin_rate_limit(request, "unit-admin-env")

    asyncio.run(run())


def test_production_rejects_the_development_jwt_secret() -> None:
    settings = Settings(app_env="production")
    with pytest.raises(RuntimeError, match="JWT_SECRET"):
        settings.ensure_production_safe()


def test_production_rejects_a_short_jwt_secret() -> None:
    settings = Settings(app_env="production", jwt_secret="too-short")
    with pytest.raises(RuntimeError, match="JWT_SECRET"):
        settings.ensure_production_safe()


def test_production_accepts_a_long_random_jwt_secret() -> None:
    settings = Settings(
        app_env="production",
        jwt_secret="x" * 64,
        field_encryption_key="y" * 64,
    )
    settings.ensure_production_safe()


def test_production_rejects_missing_field_encryption_key() -> None:
    settings = Settings(app_env="production", jwt_secret="x" * 64)
    with pytest.raises(RuntimeError, match="FIELD_ENCRYPTION_KEY"):
        settings.ensure_production_safe()


def test_development_keeps_the_convenient_default() -> None:
    Settings(app_env="development").ensure_production_safe()
