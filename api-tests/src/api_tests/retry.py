"""Polling helper for read-after-write assertions."""

from __future__ import annotations

import time
from collections.abc import Callable


def eventually[T](
    fn: Callable[[], T],
    *,
    timeout: float = 3.0,
    interval: float = 0.05,
) -> T:
    """Retry `fn` until it returns a truthy value or the timeout expires."""
    deadline = time.monotonic() + timeout
    last_error: Exception | None = None
    while time.monotonic() < deadline:
        try:
            result = fn()
        except AssertionError as exc:
            last_error = exc
        else:
            if result:
                return result
        time.sleep(interval)
    if last_error is not None:
        raise last_error
    raise AssertionError(f"condition not met within {timeout}s")
