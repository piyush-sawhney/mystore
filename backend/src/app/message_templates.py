"""Editable WhatsApp / SMS message templates.

Overrides live in ``merchants.settings -> message_templates`` as a flat
``{key: text}`` map (body only - the branding footer is locked in the frontend
``templates.ts``). Missing keys fall back to the language presets, so new
templates can ship without a data migration.

The canonical catalog with en/hinglish/hi presets lives in
``frontend/src/lib/templates.ts``; this module only mirrors the templates the
server itself renders (WhatsApp links built by the API). Keep the shared
defaults in sync - see ``docs/reference/message-templates.md``.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any

MAX_TEMPLATE_LENGTH = 500

# Every key the settings API accepts, including the client-only ones.
KNOWN_TEMPLATE_KEYS: frozenset[str] = frozenset(
    {
        "storefront_share",
        "storefront_picks_share",
        "order_accepted",
        "order_updated",
        "order_ready",
        "order_cancelled",
        "payment_received",
        "invoice_ready",
        "recurring_bill",
        "khata_reminder",
        "khata_payment_ack",
        "booking_reminder",
        "booking_rescheduled",
        "customer_winback",
        "cust_shop_inquiry",
        "cust_item_inquiry",
        "cust_order_sent",
        "cust_payment_proof",
        "staff_invite",
        # Platform -> merchant alert (not one of the 19 customer messages).
        "new_order_alert",
    }
)


@dataclass(frozen=True, slots=True)
class ServerTemplate:
    key: str
    default: str


# Only the templates the API renders itself need a server-side default.
SERVER_TEMPLATES: dict[str, ServerTemplate] = {
    template.key: template
    for template in (
        ServerTemplate(
            key="khata_reminder",
            default=(
                "Hi {customer_name}, gentle reminder from *{shop_name}* — *{due_amount}* "
                "is pending on your credit.\n{upi_or_store_note}\nPlease ignore if already paid."
            ),
        ),
        ServerTemplate(
            key="recurring_bill",
            default=(
                "Hi {customer_name}, your {period_label} bill from *{shop_name}* is ready.\n"
                "Total: *{total}*\n\nView slip & pay via UPI:\n{parchi_url}"
            ),
        ),
        ServerTemplate(
            key="staff_invite",
            default=(
                "Hi! You've been added to *{shop_name}* as {role_label}. "
                "Tap below to set up your login:\n{invite_url}"
            ),
        ),
        ServerTemplate(
            key="new_order_alert",
            default="New order {order_number} from {customer_name} for {amount}.",
        ),
    )
}

DEFAULT_TEMPLATES: dict[str, str] = {
    key: template.default for key, template in SERVER_TEMPLATES.items()
}


def template_overrides(settings: dict[str, Any] | None) -> dict[str, str]:
    raw = (settings or {}).get("message_templates")
    if not isinstance(raw, dict):
        return {}
    return {
        str(key): str(value).strip()
        for key, value in raw.items()
        if key in KNOWN_TEMPLATE_KEYS and isinstance(value, str) and value.strip()
    }


def resolve_template(settings: dict[str, Any] | None, key: str) -> str:
    return template_overrides(settings).get(key) or DEFAULT_TEMPLATES[key]


def collapse_template_text(text: str) -> str:
    """Drop empty optional lines so multiline presets stay clean.

    Mirrors the frontend ``collapseTemplateText``: removes empty ``()``/``[]``,
    collapses 3+ newlines, trims trailing spaces per line, and strips
    leading/trailing blank lines. Newlines are preserved (URLs sit on their
    own line for WhatsApp link previews).
    """
    text = re.sub(r"\(\s*\)|\[\s*\]", "", text)
    text = re.sub(r"[ \t]{2,}", " ", text)
    text = re.sub(r"[ \t]+([.,!?;:])", r"\1", text)
    text = re.sub(r"[ \t]+\n", "\n", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()


def render_template(settings: dict[str, Any] | None, key: str, **variables: Any) -> str:
    text = resolve_template(settings, key)
    for name, value in variables.items():
        text = text.replace("{" + name + "}", "" if value is None else str(value))
    return collapse_template_text(text)


# ---------------------------------------------------------------------------
# VAPID Web Push (platform -> merchant) - mirrors PUSH_TEMPLATES in
# frontend/src/lib/templates.ts. Unlocked on every plan (3-knob model);
# prices/credits always come from billing_plans / platform_billing_config,
# never hardcoded here.
# ---------------------------------------------------------------------------
PUSH_TEMPLATES: dict[str, str] = {
    "push_new_order": "New order from {customer_name} ({total}) — tap to review",
    "push_payment_claim": "{customer_name} marked {amount} paid on #{order_no} — verify UPI",
    "push_daily_summary": (
        "Today: {cash_in} across {orders_count} bills · {pending_orders} orders pending "
        "· {khata_pending} pending in Khata{tomorrow_bookings_note}"
    ),
    "push_task_due": "Reminder: {task_title}",
    "push_task_assigned": "{assigned_by} assigned you a task: {task_title}",
    "push_trial_bonus_unlocked": (
        "90 extra free days unlocked! You completed {bonus_orders} orders — keep growing"
    ),
    "push_trial_ending": (
        "{days_left} days left in your free trial · {orders} orders ({gmv}) handled "
        "— continue for {renewal_price}"
    ),
    "push_order_limit_approaching": (
        "{orders_used} of {orders_limit} free quarterly orders used "
        "— upgrade anytime for unlimited bills"
    ),
    "push_renewal_nudge": (
        "Your shop page stays live — renew in 1 tap ({renewal_price}) "
        "for unlimited orders & seats"
    ),
}


def render_push_template(key: str, **variables: Any) -> str:
    text = PUSH_TEMPLATES[key]
    for name, value in variables.items():
        text = text.replace("{" + name + "}", "" if value is None else str(value))
    return collapse_template_text(text)


def merge_template_overrides(
    settings: dict[str, Any] | None, updates: dict[str, str]
) -> dict[str, Any]:
    """Return a new settings map with template overrides applied.

    An empty string removes the override, restoring the preset.
    """
    unknown = sorted(set(updates) - KNOWN_TEMPLATE_KEYS)
    if unknown:
        raise ValueError(f"unknown message template(s): {', '.join(unknown)}")
    merged = dict(settings or {})
    overrides = template_overrides(settings)
    for key, text in updates.items():
        cleaned = text.strip()
        if len(cleaned) > MAX_TEMPLATE_LENGTH:
            raise ValueError(f"{key} is longer than {MAX_TEMPLATE_LENGTH} characters")
        if cleaned and cleaned != DEFAULT_TEMPLATES.get(key):
            overrides[key] = cleaned
        else:
            overrides.pop(key, None)
    if overrides:
        merged["message_templates"] = overrides
    else:
        merged.pop("message_templates", None)
    return merged
