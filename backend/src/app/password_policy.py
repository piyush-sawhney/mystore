"""Password policy helpers.

Follows NIST SP 800-63B: long passwords are fine, no composition rules, and
passwords found in known breaches are rejected. The breach lookup uses the
Have I Been Pwned range API (k-anonymity): only the first five hex characters
of the SHA-1 hash leave the server, never the password itself.
"""

from __future__ import annotations

import asyncio
import hashlib
import threading
import time
import urllib.request

from app.config import Settings
from app.errors import AppError

_HIBP_RANGE_URL = "https://api.pwnedpasswords.com/range/"
_CACHE_TTL_SECONDS = 6 * 60 * 60
_cache: dict[str, tuple[float, dict[str, int]]] = {}
_cache_lock = threading.Lock()


def _fetch_range(prefix: str, timeout: float) -> dict[str, int]:
    request = urllib.request.Request(  # noqa: S310 - fixed https endpoint
        _HIBP_RANGE_URL + prefix,
        headers={
            "Add-Padding": "true",
            "User-Agent": "MyStore-password-check",
        },
    )
    with urllib.request.urlopen(request, timeout=timeout) as response:  # noqa: S310
        body = response.read().decode("ascii", errors="replace")
    suffixes: dict[str, int] = {}
    for line in body.splitlines():
        suffix, _, count = line.partition(":")
        if not suffix:
            continue
        try:
            suffixes[suffix.strip().upper()] = int(count or 0)
        except ValueError:
            continue
    return suffixes


def _lookup_range(prefix: str, timeout: float) -> dict[str, int] | None:
    now = time.monotonic()
    with _cache_lock:
        cached = _cache.get(prefix)
        if cached and cached[0] > now:
            return cached[1]
    try:
        suffixes = _fetch_range(prefix, timeout)
    except Exception:  # noqa: BLE001 - network trouble must not block signup
        return None
    with _cache_lock:
        _cache[prefix] = (now + _CACHE_TTL_SECONDS, suffixes)
    return suffixes


def breached_password_count(password: str, *, timeout: float = 2.0) -> int | None:
    """Number of known breaches for this password, or None when unavailable."""
    digest = hashlib.sha1(password.encode("utf-8")).hexdigest().upper()  # noqa: S324 - HIBP protocol
    prefix, suffix = digest[:5], digest[5:]
    suffixes = _lookup_range(prefix, timeout)
    if suffixes is None:
        return None
    return suffixes.get(suffix, 0)


async def ensure_password_allowed(
    password: str, settings: Settings, *, email: str | None = None
) -> None:
    """Raise AppError when the password is trivially guessable or breached."""
    candidate = password.strip().lower()
    if email:
        normalized = email.strip().lower()
        local = normalized.split("@", 1)[0]
        if candidate and candidate in {normalized, local}:
            raise AppError(
                400,
                "PASSWORD_TOO_WEAK",
                "Choose a stronger password",
                "Your password cannot be your email address.",
            )
    if not settings.password_breach_check_enabled or settings.app_env == "test":
        return
    count = await asyncio.to_thread(
        breached_password_count,
        password,
        timeout=settings.password_breach_timeout_seconds,
    )
    if count:
        raise AppError(
            400,
            "PASSWORD_BREACHED",
            "Choose a different password",
            "This password has appeared in known data breaches. "
            "Pick one you have not used elsewhere.",
        )
