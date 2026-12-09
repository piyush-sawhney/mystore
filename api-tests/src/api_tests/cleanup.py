"""LIFO cleanup registry for resources created by a test.

The public API has no "delete merchant" endpoint by design, so cleanup reverses
what it can (archive items, cancel orders, revoke invites, deactivate staff,
logout sessions) and leaves the isolated synthetic merchant behind.
"""

from __future__ import annotations

import logging
from collections.abc import Callable
from typing import Any

logger = logging.getLogger(__name__)


class CleanupRegistry:
    def __init__(self) -> None:
        self._callbacks: list[tuple[Callable[..., Any], tuple[Any, ...], dict[str, Any]]] = []

    def add(self, callback: Callable[..., Any], *args: Any, **kwargs: Any) -> None:
        self._callbacks.append((callback, args, kwargs))

    def run(self) -> None:
        while self._callbacks:
            callback, args, kwargs = self._callbacks.pop()
            try:
                callback(*args, **kwargs)
            except Exception:  # noqa: BLE001 - cleanup must never mask a test result
                logger.warning("cleanup step failed", exc_info=True)

    def __len__(self) -> int:
        return len(self._callbacks)
