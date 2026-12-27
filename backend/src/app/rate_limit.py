"""Small in-process rate limiter for the expensive auth endpoints.

nginx adds a shared per-IP layer in front of the app (see
``infra/nginx.conf``); this limiter adds per-email and per-route limits that
nginx cannot see, and keeps working when the app is exposed directly.

State is deliberately in memory: the deployment runs one small API process,
and a PostgreSQL round-trip on every login attempt would cost more than it
saves. If the API is ever scaled to several replicas, move the counters into
PostgreSQL or Redis behind the same ``retry_after`` interface.
"""

from __future__ import annotations

import asyncio
import math
import time
from collections import deque
from contextlib import suppress

from fastapi import Request

from app.auth_audit import record_auth_event
from app.errors import AppError


class SlidingWindowLimiter:
    """Per-key sliding window: at most ``limit`` hits per ``window_seconds``."""

    def __init__(self, max_keys: int = 20_000) -> None:
        self._hits: dict[str, deque[float]] = {}
        self._lock = asyncio.Lock()
        self._max_keys = max_keys

    async def retry_after(
        self,
        key: str,
        *,
        limit: int,
        window_seconds: int,
        now: float | None = None,
    ) -> int:
        """Record one attempt.

        Returns ``0`` when the attempt is allowed, otherwise the number of
        seconds to wait before the oldest hit leaves the window.
        """
        if limit <= 0:
            return 0
        async with self._lock:
            current = time.monotonic() if now is None else now
            hits = self._hits.get(key)
            if hits is None:
                if len(self._hits) >= self._max_keys:
                    self._prune(current, window_seconds)
                hits = deque()
                self._hits[key] = hits
            cutoff = current - window_seconds
            while hits and hits[0] <= cutoff:
                hits.popleft()
            if len(hits) >= limit:
                return max(1, math.ceil(hits[0] + window_seconds - current))
            hits.append(current)
            return 0

    def _prune(self, now: float, window_seconds: int) -> None:
        stale = [key for key, hits in self._hits.items() if not hits or hits[-1] <= now - window_seconds]
        for key in stale:
            del self._hits[key]
        # Still full means every key is active; drop the oldest quarter so a
        # spoofed-key flood can never grow memory without bound.
        if len(self._hits) >= self._max_keys:
            ordered = sorted(self._hits, key=lambda key: self._hits[key][-1])
            for key in ordered[: max(1, self._max_keys // 4)]:
                del self._hits[key]


_limiter = SlidingWindowLimiter()


def client_ip(request: Request) -> str:
    """Peer address, already resolved from X-Forwarded-For by uvicorn."""
    return request.client.host if request.client else "unknown"


def rate_limited(retry_after: int) -> AppError:
    return AppError(
        429,
        "RATE_LIMITED",
        "Too many attempts",
        "Please wait a moment before trying again.",
        extra={"retry_after": retry_after},
        headers={"Retry-After": str(retry_after)},
    )


# One auth event per blocked IP/scope per minute: a flood of blocked
# requests must never turn into a flood of audit rows.
_rate_limit_audit_seen: dict[str, float] = {}


async def _record_rate_limit(request: Request, scope: str) -> None:
    now = time.monotonic()
    key = f"{scope}:{client_ip(request)}"
    last = _rate_limit_audit_seen.get(key)
    if last is not None and now - last < 60:
        return
    if len(_rate_limit_audit_seen) > 5000:
        ordered = sorted(_rate_limit_audit_seen, key=_rate_limit_audit_seen.__getitem__)
        for stale in ordered[: len(ordered) // 4]:
            _rate_limit_audit_seen.pop(stale, None)
    _rate_limit_audit_seen[key] = now
    with suppress(Exception):  # auditing must never mask the 429
        await record_auth_event(
            request.app.state.pools.runtime,
            event="rate_limited",
            client_ip=client_ip(request),
            user_agent=request.headers.get("user-agent"),
            metadata={"scope": scope},
        )


async def enforce_admin_rate_limit(request: Request, user_id: str) -> None:
    """Cap founder-admin API traffic per admin user.

    The admin surface is powerful and low-volume; a generous per-minute cap
    still blunts a runaway script or a stolen token being hammered.
    """
    settings = request.app.state.settings
    if settings.app_env == "test":
        return
    retry_after = await _limiter.retry_after(
        f"admin:{user_id}",
        limit=settings.admin_rate_limit_per_minute,
        window_seconds=60,
    )
    if retry_after:
        await _record_rate_limit(request, "admin")
        raise rate_limited(retry_after)


async def enforce_mfa_rate_limit(request: Request, user_id: str | None = None) -> None:
    """Throttle authenticator-code attempts by IP (and by user when known)."""
    settings = request.app.state.settings
    if not settings.auth_rate_limit_enabled or settings.app_env == "test":
        return
    ip = client_ip(request)
    checks = [(f"mfa:ip:{ip}", settings.auth_mfa_ip_per_minute, 60)]
    if user_id:
        checks.append((f"mfa:user:{user_id}", settings.auth_mfa_user_per_minute, 60))
    retry_after = 0
    for key, limit, window in checks:
        retry_after = max(
            retry_after,
            await _limiter.retry_after(key, limit=limit, window_seconds=window),
        )
    if retry_after:
        await _record_rate_limit(request, "mfa")
        raise rate_limited(retry_after)


async def enforce_auth_rate_limit(
    request: Request,
    scope: str,
    *,
    email: str | None = None,
) -> None:
    """Apply the configured IP (and email) limits for one auth action."""
    settings = request.app.state.settings
    # Tests create many accounts from one client address; the limiter itself
    # is covered by unit tests, so skip it in the test environment.
    if not settings.auth_rate_limit_enabled or settings.app_env == "test":
        return

    ip = client_ip(request)
    checks: list[tuple[str, int, int]] = []
    if scope == "login":
        checks.append((f"login:ip:{ip}", settings.auth_login_ip_per_minute, 60))
        if email:
            checks.append(
                (
                    f"login:email:{email.strip().lower()}",
                    settings.auth_login_email_per_minute,
                    60,
                )
            )
    elif scope == "register":
        checks.append((f"register:ip:{ip}", settings.auth_register_ip_per_hour, 3600))
    elif scope == "refresh":
        checks.append((f"refresh:ip:{ip}", settings.auth_refresh_ip_per_minute, 60))
    elif scope == "google":
        checks.append((f"google:ip:{ip}", settings.auth_google_ip_per_minute, 60))
    elif scope == "passkey":
        checks.append((f"passkey:ip:{ip}", settings.auth_passkey_ip_per_minute, 60))
    elif scope == "password_reset":
        checks.append(
            (
                f"password-reset:ip:{ip}",
                settings.auth_password_reset_ip_per_hour,
                3600,
            )
        )
        if email:
            checks.append(
                (
                    f"password-reset:email:{email.strip().lower()}",
                    settings.auth_password_reset_email_per_hour,
                    3600,
                )
            )
    elif scope == "password_reset_submit":
        checks.append((f"password-reset-submit:ip:{ip}", 10, 60))
    elif scope == "verify_resend":
        checks.append(
            (f"verify-resend:ip:{ip}", settings.auth_verify_resend_ip_per_hour, 3600)
        )
    elif scope == "verify_submit":
        checks.append((f"verify-submit:ip:{ip}", 20, 60))
    else:  # pragma: no cover - programming error, not user input
        raise ValueError(f"unknown auth rate-limit scope: {scope}")

    retry_after = 0
    for key, limit, window in checks:
        retry_after = max(
            retry_after,
            await _limiter.retry_after(key, limit=limit, window_seconds=window),
        )
    if retry_after:
        await _record_rate_limit(request, scope)
        raise rate_limited(retry_after)
