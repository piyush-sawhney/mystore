from __future__ import annotations

import hashlib
import json
import uuid
from typing import Any

import jwt
from psycopg.types.json import Jsonb
from starlette.datastructures import Headers
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app.config import get_settings
from app.security import decode_access_token

_MUTATING = frozenset({"POST", "PUT", "PATCH", "DELETE"})
_MAX_CAPTURE = 2 * 1024 * 1024


def _json_response(
    status: int,
    payload: dict[str, Any],
    *,
    replayed: bool = False,
    media_type: str = "application/json",
) -> list[Message]:
    body = json.dumps(payload, separators=(",", ":"), default=str).encode("utf-8")
    headers = [
        (b"content-type", media_type.encode()),
        (b"content-length", str(len(body)).encode()),
    ]
    if replayed:
        headers.append((b"idempotency-replayed", b"true"))
    return [
        {"type": "http.response.start", "status": status, "headers": headers},
        {"type": "http.response.body", "body": body},
    ]


class IdempotencyMiddleware:
    """Zero-Redis PostgreSQL idempotency for mutating API requests.

    Activates only when the caller supplies `Idempotency-Key`. The stored key is
    scoped by `(user, method, path, raw key)` so two users can never replay each
    other's responses.
    """

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        method = scope["method"].upper()
        path = scope["path"]
        headers = Headers(scope=scope)
        raw_key = headers.get("idempotency-key")
        if method not in _MUTATING or not raw_key or not path.startswith("/api/"):
            await self.app(scope, receive, send)
            return

        app = scope["app"]
        settings = app.state.settings
        pools = app.state.pools

        user_id: uuid.UUID | None = None
        token = headers.get("authorization", "")
        if token.lower().startswith("bearer "):
            try:
                claims = decode_access_token(token[7:].strip(), settings)
                user_id = uuid.UUID(str(claims["sub"]))
            except (jwt.PyJWTError, KeyError, ValueError):
                user_id = None

        body = b""
        messages: list[Message] = []
        while True:
            message = await receive()
            messages.append(message)
            if message["type"] != "http.request":
                break
            body += message.get("body", b"")
            if not message.get("more_body", False):
                break

        stored_key = hashlib.sha256(
            f"{user_id or '-'}:{method}:{path}:{raw_key}".encode()
        ).hexdigest()
        request_hash = hashlib.sha256(body).hexdigest()

        insert_sql = """
            INSERT INTO api_idempotency_keys
                (idempotency_key, user_id, method, path, request_hash, status)
            VALUES (%s, %s, %s, %s, %s, 'in_progress')
            ON CONFLICT (idempotency_key) DO NOTHING
            RETURNING id
        """
        select_sql = """
            SELECT status, request_hash, response_status, response_body
            FROM api_idempotency_keys
            WHERE idempotency_key = %s
        """

        async with pools.runtime.connection() as conn, conn.transaction():
            row = await (
                await conn.execute(insert_sql, (stored_key, user_id, method, path, request_hash))
            ).fetchone()

            if row is None:
                existing = await (await conn.execute(select_sql, (stored_key,))).fetchone()
                if existing is None:
                    await self.app(scope, self._receive(body, messages), send)
                    return
                if existing["request_hash"] != request_hash:
                    for message in _json_response(
                        422,
                        {
                            "type": f"{get_settings().public_base_url.rstrip('/')}/errors/idempotency_mismatch",
                            "title": "Idempotency key reuse",
                            "status": 422,
                            "detail": "This Idempotency-Key was used with different request data.",
                            "code": "IDEMPOTENCY_KEY_REUSED",
                        },
                        media_type="application/problem+json",
                    ):
                        await send(message)
                    return
                if existing["status"] == "completed" and existing["response_body"] is not None:
                    response = existing["response_body"]
                    payload = response if isinstance(response, dict) else json.loads(response)
                    for message in _json_response(
                        int(existing["response_status"] or 200), payload, replayed=True
                    ):
                        await send(message)
                    return
                if existing["status"] == "in_progress":
                    for message in _json_response(
                        409,
                        {
                            "type": f"{get_settings().public_base_url.rstrip('/')}/errors/idempotency_in_progress",
                            "title": "Request already in progress",
                            "status": 409,
                            "detail": "Retry after the original request finishes.",
                            "code": "IDEMPOTENCY_IN_PROGRESS",
                        },
                        media_type="application/problem+json",
                    ):
                        await send(message)
                    return
                # failed: allow a genuine retry to take ownership of the row.
                await conn.execute(
                    """
                    UPDATE api_idempotency_keys
                       SET status = 'in_progress', request_hash = %s, response_status = NULL,
                           response_body = NULL, updated_at = now()
                     WHERE idempotency_key = %s
                    """,
                    (request_hash, stored_key),
                )

            captured: dict[str, Any] = {"status": 500, "body": None, "is_json": False}
            parts: list[bytes] = []

            async def capture_send(message: Message) -> None:
                if message["type"] == "http.response.start":
                    captured["status"] = int(message["status"])
                    response_headers = Headers(raw=message.get("headers", []))
                    content_type = response_headers.get("content-type", "")
                    captured["is_json"] = "application/json" in content_type
                elif (
                    message["type"] == "http.response.body"
                    and captured["is_json"]
                    and sum(len(p) for p in parts) < _MAX_CAPTURE
                ):
                    parts.append(message.get("body", b""))
                await send(message)

            try:
                await self.app(scope, self._receive(body, messages), capture_send)
            except Exception:
                await conn.execute(
                    """
                    UPDATE api_idempotency_keys
                       SET status = 'failed', updated_at = now()
                     WHERE idempotency_key = %s
                    """,
                    (stored_key,),
                )
                raise

            response_body: dict[str, Any] | None = None
            if captured["is_json"] and 200 <= captured["status"] < 300 and parts:
                try:
                    response_body = json.loads(b"".join(parts))
                except json.JSONDecodeError:
                    response_body = None

            await conn.execute(
                """
                UPDATE api_idempotency_keys
                   SET status = %s,
                       response_status = %s,
                       response_body = %s,
                       updated_at = now()
                 WHERE idempotency_key = %s
                """,
                (
                    "completed" if 200 <= captured["status"] < 500 else "failed",
                    captured["status"],
                    Jsonb(response_body) if response_body is not None else None,
                    stored_key,
                ),
            )

    @staticmethod
    def _receive(body: bytes, messages: list[Message]) -> Receive:
        consumed = False

        async def receive() -> Message:
            nonlocal consumed
            if not consumed:
                consumed = True
                message = messages[0] if messages else {"type": "http.request", "body": body}
                if message["type"] == "http.request":
                    return {"type": "http.request", "body": body, "more_body": False}
                return message
            return {"type": "http.disconnect"}

        return receive
