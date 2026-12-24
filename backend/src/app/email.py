"""Transactional email: password reset and the platform GST receipt.

The product deliberately sends almost nothing by email (WhatsApp/SMS deep
links and Web Push are free), so this module is a thin SMTP client rather than
a provider SDK. ZeptoMail, SES, Postmark and friends all speak SMTP.
"""

from __future__ import annotations

import asyncio
import smtplib
from email.message import EmailMessage
from email.utils import formataddr
from typing import Any

import structlog

from app.config import Settings
from app.security import format_inr

logger = structlog.get_logger("app.email")


def smtp_configured(settings: Settings) -> bool:
    return bool(settings.smtp_host)


def _deliver(settings: Settings, message: EmailMessage) -> None:
    if settings.smtp_ssl:
        server: smtplib.SMTP = smtplib.SMTP_SSL(
            settings.smtp_host or "",
            settings.smtp_port,
            timeout=settings.smtp_timeout_seconds,
        )
    else:
        server = smtplib.SMTP(
            settings.smtp_host or "",
            settings.smtp_port,
            timeout=settings.smtp_timeout_seconds,
        )
    with server:
        server.ehlo()
        if settings.smtp_starttls and not settings.smtp_ssl:
            server.starttls()
            server.ehlo()
        if settings.smtp_username and settings.smtp_password:
            server.login(settings.smtp_username, settings.smtp_password)
        server.send_message(message)


async def send_email(
    settings: Settings,
    *,
    to: str,
    subject: str,
    text: str,
) -> bool:
    """Send one plain-text email. Returns False when it could not be sent."""
    message = EmailMessage()
    message["From"] = formataddr(
        (settings.smtp_from_name or settings.app_name, settings.smtp_from_email)
    )
    message["To"] = to
    message["Subject"] = subject
    message.set_content(text)

    if not smtp_configured(settings):
        if settings.app_env == "production":
            logger.warning("email.smtp_not_configured", subject=subject)
        else:
            logger.info("email.dev_preview", to=to, subject=subject, text=text)
        return False

    try:
        await asyncio.to_thread(_deliver, settings, message)
    except (OSError, smtplib.SMTPException) as exc:
        logger.warning("email.send_failed", subject=subject, error=str(exc))
        return False
    logger.info("email.sent", subject=subject)
    return True


def password_reset_email(settings: Settings, *, reset_url: str) -> tuple[str, str]:
    subject = f"Reset your {settings.app_name} password"
    text = (
        f"Use this link to reset your {settings.app_name} password "
        f"(valid for 15 minutes):\n\n{reset_url}\n\n"
        "If you did not ask for this, you can ignore this email."
    )
    return subject, text


def invoice_email(settings: Settings, invoice: dict[str, Any]) -> tuple[str, str]:
    number = invoice.get("platform_invoice_number") or "receipt"
    gross = int(invoice.get("gross_amount_paise") or 0)
    taxable = int(invoice.get("taxable_amount_paise") or 0)
    cgst = int(invoice.get("cgst_paise") or 0)
    sgst = int(invoice.get("sgst_paise") or 0)
    igst = int(invoice.get("igst_paise") or 0)
    gst_lines = []
    if cgst or sgst:
        gst_lines.append(f"CGST {format_inr(cgst)} + SGST {format_inr(sgst)}")
    if igst:
        gst_lines.append(f"IGST {format_inr(igst)}")
    gst_text = " · ".join(gst_lines) if gst_lines else "No GST"
    subject = f"Your {settings.app_name} receipt {number}"
    text = (
        f"Thanks for your payment of {format_inr(gross)}.\n\n"
        f"Invoice: {number}\n"
        f"Taxable value: {format_inr(taxable)}\n"
        f"{gst_text}\n"
        f"SAC 998314 - software subscription.\n\n"
        f"View or download the full GST invoice in {settings.app_name} -> Billing.\n\n"
        f"{settings.app_name}"
    )
    return subject, text
