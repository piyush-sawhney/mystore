"""Runtime platform controls shared by API and worker code."""

from __future__ import annotations

from typing import Any


async def platform_upi_on_bills_enabled(conn: Any) -> bool:
    """Whether UPI QR/links may be generated on bills and reminders.

    The switch lives in the database so every API/worker instance sees a
    change immediately. Missing row means enabled (fail-safe to existing
    behaviour on a fresh database before the migration is applied).
    """
    row = await (
        await conn.execute("SELECT app.platform_upi_on_bills_enabled() AS enabled")
    ).fetchone()
    return bool(row["enabled"]) if row else True
