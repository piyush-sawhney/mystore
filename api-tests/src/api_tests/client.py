"""HTTP transport for the suite: auth, prod write firewall, trace capture."""

from __future__ import annotations

import time
from collections.abc import Callable, Iterable
from typing import Any

import httpx

from .config import Settings, get_settings

WRITE_METHODS = frozenset({"POST", "PUT", "PATCH", "DELETE"})

# Even in production sanity mode, the synthetic canary may rotate its own
# refresh token. Nothing else may mutate state.
PROD_WRITE_ALLOWLIST: frozenset[tuple[str, str]] = frozenset(
    {("POST", "/api/v1/auth/refresh")}
)

RequestKwargs = dict[str, Any]


class ApiError(AssertionError):
    """A non-expected HTTP response, with enough context to debug from CI."""


class ApiClient:
    """Small wrapper over httpx.Client with a hard production write guard.

    Every test talks to the app through this class - never through imports of
    the application package and never through the database.
    """

    def __init__(
        self,
        settings: Settings | None = None,
        *,
        base_url: str | None = None,
        token: str | None = None,
        run_id: str = "local",
    ) -> None:
        self.settings = settings or get_settings()
        self.base_url = (base_url or self.settings.api_base_url).rstrip("/")
        self.token = token
        self.run_id = run_id
        self.last_request: httpx.Request | None = None
        self.last_response: httpx.Response | None = None
        self._client = httpx.Client(
            base_url=self.base_url,
            timeout=httpx.Timeout(self.settings.http_timeout_seconds),
            follow_redirects=False,
            http2=self.settings.http2,
            headers={
                "Accept": "application/json",
                "User-Agent": f"mystore-api-tests/{run_id}",
            },
            event_hooks={
                "request": [self._on_request],
                "response": [self._on_response],
            },
        )

    # -- transport firewall -------------------------------------------------
    def write_allowed(self, method: str, path: str) -> bool:
        method = method.upper()
        if method not in WRITE_METHODS:
            return True
        if not self.settings.is_prod:
            return True
        return (method, path) in PROD_WRITE_ALLOWLIST

    def _on_request(self, request: httpx.Request) -> None:
        if not self.write_allowed(request.method, request.url.path):
            raise RuntimeError(
                "Production write blocked by the API test transport firewall: "
                f"{request.method} {request.url.path}"
            )
        self.last_request = request

    def _on_response(self, response: httpx.Response) -> None:
        self.last_response = response

    # -- lifecycle ----------------------------------------------------------
    def fork(self, token: str | None = None) -> ApiClient:
        return ApiClient(
            self.settings,
            base_url=self.base_url,
            token=token,
            run_id=self.run_id,
        )

    def close(self) -> None:
        self._client.close()

    def __enter__(self) -> ApiClient:
        return self

    def __exit__(self, *exc_info: object) -> None:
        self.close()

    # -- requests -----------------------------------------------------------
    def request(
        self,
        method: str,
        path: str,
        *,
        expected: int | Iterable[int] | None = None,
        token: str | None = None,
        headers: dict[str, str] | None = None,
        **kwargs: RequestKwargs,
    ) -> httpx.Response:
        method = method.upper()
        request_headers = dict(headers or {})
        bearer = token if token is not None else self.token
        if bearer:
            request_headers["Authorization"] = f"Bearer {bearer}"
        request_headers.setdefault("X-Test-Run-Id", self.run_id)

        started = time.perf_counter()
        response = self._client.request(
            method, path, headers=request_headers, **kwargs
        )
        elapsed_ms = (time.perf_counter() - started) * 1000
        if method in WRITE_METHODS and response.status_code < 500:
            # The server may still be committing the transaction that this
            # response was generated from (FastAPI dependency teardown runs
            # after the response is sent). Give it a beat before the next read.
            time.sleep(self.settings.write_settle_seconds)
        if expected is not None and response.status_code not in _status_set(expected):
            raise ApiError(self._describe(response, elapsed_ms))
        return response

    def get(self, path: str, **kwargs: RequestKwargs) -> httpx.Response:
        return self.request("GET", path, **kwargs)

    def post(self, path: str, **kwargs: RequestKwargs) -> httpx.Response:
        return self.request("POST", path, **kwargs)

    def put(self, path: str, **kwargs: RequestKwargs) -> httpx.Response:
        return self.request("PUT", path, **kwargs)

    def patch(self, path: str, **kwargs: RequestKwargs) -> httpx.Response:
        return self.request("PATCH", path, **kwargs)

    def delete(self, path: str, **kwargs: RequestKwargs) -> httpx.Response:
        return self.request("DELETE", path, **kwargs)

    def wait_for_status(
        self,
        method: str,
        path: str,
        expected: int | Iterable[int],
        *,
        timeout: float = 3.0,
        interval: float = 0.05,
        **kwargs: RequestKwargs,
    ) -> httpx.Response:
        """Poll a read endpoint until it reflects a just-committed write.

        FastAPI runs dependency teardown (the transaction commit) after the
        response is sent, so a client can briefly observe the pre-write state.
        """
        deadline = time.monotonic() + timeout
        while True:
            response = self.request(method, path, expected=None, **kwargs)
            if response.status_code in _status_set(expected):
                return response
            if time.monotonic() >= deadline:
                raise ApiError(self._describe(response, 0))
            time.sleep(interval)

    def wait_for(
        self,
        method: str,
        path: str,
        predicate: Callable[[Any], bool],
        *,
        timeout: float = 5.0,
        interval: float = 0.1,
        **kwargs: RequestKwargs,
    ) -> httpx.Response:
        """Poll a read endpoint until its JSON body satisfies ``predicate``.

        Same commit-after-response hazard as :meth:`wait_for_status`, for
        assertions on body fields that a just-committed write updates
        (e.g. an order's ``payment_status`` after recording a payment).
        Returns the last response on timeout so the caller's assertion
        reports the observed state.
        """
        deadline = time.monotonic() + timeout
        while True:
            response = self.request(method, path, expected=None, **kwargs)
            if response.status_code == 200 and predicate(response.json()):
                return response
            if time.monotonic() >= deadline:
                return response
            time.sleep(interval)

    # -- diagnostics --------------------------------------------------------
    @staticmethod
    def _describe(response: httpx.Response, elapsed_ms: float) -> str:
        request = response.request
        request_body = request.content[:1000] if request.content else b""
        response_body = response.text[:2500]
        return (
            f"Unexpected HTTP {response.status_code} for "
            f"{request.method} {request.url} ({elapsed_ms:.0f} ms)\n"
            f"request body: {request_body!r}\n"
            f"response body: {response_body}"
        )


def _status_set(expected: int | Iterable[int]) -> set[int]:
    return {expected} if isinstance(expected, int) else set(expected)
