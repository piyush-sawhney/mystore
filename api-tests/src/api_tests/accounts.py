"""Shared account/identity helpers for the fixtures and tests."""

from __future__ import annotations

import uuid
from dataclasses import dataclass

from .client import ApiClient
from .contracts import TokenResponse

PASSWORD = "S3cure-pass!"


@dataclass(slots=True)
class Account:
    user_id: str
    email: str
    password: str
    tokens: TokenResponse
    client: ApiClient
    merchant_id: str | None = None
    slug: str | None = None
    display_name: str | None = None


def unique_phone() -> str:
    return "+9198" + str(uuid.uuid4().int)[:8]


def unique_slug(prefix: str = "shop") -> str:
    return f"{prefix}-{uuid.uuid4().hex[:12]}"
