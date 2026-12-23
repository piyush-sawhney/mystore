from __future__ import annotations

import logging
from typing import Any

import structlog
from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from psycopg import errors as pg_errors
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.config import get_settings


class AppError(Exception):
    """RFC 9457 problem detail with a stable machine-readable code."""

    def __init__(
        self,
        status_code: int,
        code: str,
        title: str,
        detail: str,
        *,
        extra: dict[str, Any] | None = None,
        headers: dict[str, str] | None = None,
    ) -> None:
        super().__init__(detail)
        self.status_code = status_code
        self.code = code
        self.title = title
        self.detail = detail
        self.extra = extra or {}
        self.headers = headers or {}


def problem_response(
    request: Request,
    *,
    status_code: int,
    code: str,
    title: str,
    detail: str,
    extra: dict[str, Any] | None = None,
    headers: dict[str, str] | None = None,
) -> JSONResponse:
    settings = getattr(request.app.state, "settings", None) or get_settings()
    payload: dict[str, Any] = {
        "type": f"{settings.public_base_url.rstrip('/')}/errors/{code.lower()}",
        "title": title,
        "status": status_code,
        "detail": detail,
        "instance": request.url.path,
        "code": code,
    }
    if extra:
        payload.update(extra)
    response_headers = {"X-Request-ID": getattr(request.state, "request_id", "")}
    if headers:
        response_headers.update(headers)
    return JSONResponse(
        status_code=status_code,
        content=payload,
        media_type="application/problem+json",
        headers=response_headers,
    )


def _json_safe(value: Any) -> Any:
    """Make Pydantic/FastAPI validation errors JSON-serializable.

    `exc.errors()` can embed exception objects (for example a `ValueError`
    raised by a model validator) in `ctx`, which `JSONResponse` cannot encode.
    """
    if isinstance(value, dict):
        return {str(key): _json_safe(item) for key, item in value.items()}
    if isinstance(value, (list, tuple)):
        return [_json_safe(item) for item in value]
    if value is None or isinstance(value, (str, int, float, bool)):
        return value
    return str(value)


def register_exception_handlers(app: FastAPI) -> None:
    logger = structlog.get_logger("app.errors")

    @app.exception_handler(AppError)
    async def _app_error(request: Request, exc: AppError) -> JSONResponse:
        return problem_response(
            request,
            status_code=exc.status_code,
            code=exc.code,
            title=exc.title,
            detail=exc.detail,
            extra=exc.extra,
            headers=exc.headers,
        )

    @app.exception_handler(RequestValidationError)
    async def _validation_error(request: Request, exc: RequestValidationError) -> JSONResponse:
        return problem_response(
            request,
            status_code=422,
            code="VALIDATION_ERROR",
            title="Request validation failed",
            detail="One or more fields are invalid.",
            extra={"errors": _json_safe(exc.errors())},
        )

    @app.exception_handler(StarletteHTTPException)
    async def _http_error(request: Request, exc: StarletteHTTPException) -> JSONResponse:
        return problem_response(
            request,
            status_code=exc.status_code,
            code=f"HTTP_{exc.status_code}",
            title="Request failed",
            detail=str(exc.detail),
        )

    @app.exception_handler(pg_errors.UniqueViolation)
    async def _unique_violation(request: Request, exc: pg_errors.UniqueViolation) -> JSONResponse:
        logger.info("db.unique_violation", constraint=getattr(exc.diag, "constraint_name", None))
        return problem_response(
            request,
            status_code=409,
            code="CONFLICT",
            title="Resource already exists",
            detail="A resource with the same unique value already exists.",
        )

    @app.exception_handler(Exception)
    async def _unhandled(request: Request, exc: Exception) -> JSONResponse:
        logger.exception("request.unhandled", request_id=getattr(request.state, "request_id", None))
        return problem_response(
            request,
            status_code=500,
            code="INTERNAL_ERROR",
            title="Internal server error",
            detail="Something went wrong. Please try again.",
        )


def configure_logging(level: str = "INFO") -> None:
    logging.basicConfig(level=level.upper(), format="%(message)s")
    structlog.configure(
        processors=[
            structlog.contextvars.merge_contextvars,
            structlog.processors.add_log_level,
            structlog.processors.TimeStamper(fmt="iso", utc=True),
            structlog.processors.StackInfoRenderer(),
            structlog.processors.format_exc_info,
            structlog.processors.JSONRenderer(),
        ],
        wrapper_class=structlog.make_filtering_bound_logger(
            getattr(logging, level.upper(), logging.INFO)
        ),
        logger_factory=structlog.PrintLoggerFactory(),
        cache_logger_on_first_use=True,
    )
