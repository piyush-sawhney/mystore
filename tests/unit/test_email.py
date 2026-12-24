from __future__ import annotations

from email.utils import parseaddr
from unittest.mock import AsyncMock

import pytest

from app import email
from app.config import Settings


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("sender_name", "expected_name"),
    [(None, "Shop Name"), ("", "Shop Name"), ("Custom Sender", "Custom Sender")],
)
async def test_email_sender_uses_app_name_unless_overridden(
    monkeypatch: pytest.MonkeyPatch,
    sender_name: str | None,
    expected_name: str,
) -> None:
    settings = Settings(
        app_env="test",
        app_name="Shop Name",
        smtp_host="smtp.example.com",
        smtp_from_email="no-reply@example.com",
        smtp_from_name=sender_name,
    )
    to_thread = AsyncMock()
    monkeypatch.setattr(email.asyncio, "to_thread", to_thread)

    sent = await email.send_email(
        settings,
        to="customer@example.com",
        subject="Test",
        text="Test email",
    )

    assert sent
    message = to_thread.await_args.args[2]
    assert parseaddr(message["From"])[0] == expected_name
