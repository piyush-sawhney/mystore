"""Promote staged UPI changes whose 24-hour cooling-off has elapsed.

Activation itself is a SECURITY DEFINER call (the worker has no direct
grants on merchant_finance_profiles); this job only adds the owner alerts.
The worker process receives FIELD_ENCRYPTION_KEY like the API, so it can
decrypt the just-activated ciphertext for the notification email.
"""

from __future__ import annotations

import logging
from typing import Any

from psycopg import AsyncConnection

from app.config import Settings
from app.email import send_email, upi_change_email
from app.field_crypto import UpiDecryptError, decrypt_upi_id
from app.security import mask_upi_id
from app.worker.jobs.push import dispatch_push

logger = logging.getLogger("app.worker.upi")


async def activate_pending_upis(conn: AsyncConnection, settings: Settings) -> dict[str, Any]:
    rows = await (
        await conn.execute("SELECT * FROM app.activate_due_pending_upis()")
    ).fetchall()
    activated = 0
    for row in rows:
        merchant_id = row["merchant_id"]
        new_upi: str | None = None
        if row["new_ciphertext"] and row["new_nonce"]:
            try:
                new_upi = decrypt_upi_id(
                    bytes(row["new_ciphertext"]), bytes(row["new_nonce"]), merchant_id, settings
                )
            except UpiDecryptError:
                logger.warning("upi.activation_unreadable", extra={"merchant_id": str(merchant_id)})
        owner_rows = await (
            await conn.execute(
                """
                SELECT user_id FROM merchant_members
                 WHERE merchant_id = %s AND role = 'owner' AND is_active = true
                """,
                (merchant_id,),
            )
        ).fetchall()
        owner_ids = [owner["user_id"] for owner in owner_rows]
        await dispatch_push(
            conn,
            settings,
            merchant_id=merchant_id,
            user_ids=owner_ids,
            category="upi_changed",
            payload={
                "title": "New UPI ID active",
                "body": (
                    f"Customers now pay {mask_upi_id(new_upi)}. "
                    "The old UPI ID no longer receives payments."
                ),
                "url": "/app/settings?section=payments-gst",
                "tag": "upi-activated",
            },
        )
        if owner_ids and new_upi:
            email_rows = await (
                await conn.execute(
                    "SELECT primary_email AS email FROM users WHERE id = ANY(%s)",
                    (owner_ids,),
                )
            ).fetchall()
            subject, text = upi_change_email(
                settings, kind="activated", old_upi=None, new_upi=new_upi
            )
            for email_row in email_rows:
                if email_row["email"]:
                    await send_email(settings, to=email_row["email"], subject=subject, text=text)
        activated += 1
    return {"activated": activated}
