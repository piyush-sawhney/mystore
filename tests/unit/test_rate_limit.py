"""Sliding-window limiter and the production settings guard."""

from __future__ import annotations

import asyncio

import pytest

from app.config import Settings
from app.rate_limit import SlidingWindowLimiter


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


def test_production_rejects_the_development_jwt_secret() -> None:
    settings = Settings(app_env="production")
    with pytest.raises(RuntimeError, match="JWT_SECRET"):
        settings.ensure_production_safe()


def test_production_rejects_a_short_jwt_secret() -> None:
    settings = Settings(app_env="production", jwt_secret="too-short")
    with pytest.raises(RuntimeError, match="JWT_SECRET"):
        settings.ensure_production_safe()


def test_production_accepts_a_long_random_jwt_secret() -> None:
    settings = Settings(app_env="production", jwt_secret="x" * 64)
    settings.ensure_production_safe()


def test_development_keeps_the_convenient_default() -> None:
    Settings(app_env="development").ensure_production_safe()
