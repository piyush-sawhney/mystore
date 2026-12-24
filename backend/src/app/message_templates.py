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

from dataclasses import dataclass
from typing import Any

MAX_TEMPLATE_LENGTH = 500

# Every key the settings API accepts, including the client-only ones.
KNOWN_TEMPLATE_KEYS: frozenset[str] = frozenset(
    {
        "storefront_share",
        "storefront_picks_share",
        "order_confirmed",
        "order_declined",
        "order_updated",
        "order_ready",
        "order_cancelled",
        "payment_received",
        "invoice_ready",
        "recurring_bill",
        "khata_reminder",
        "khata_payment_ack",
        "booking_reminder",
        "customer_winback",
        "cust_shop_inquiry",
        "cust_item_inquiry",
        "cust_order_sent",
        "cust_payment_proof",
        "staff_invite",
        "merchant_referral",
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
                "Hi {customer_name}, gentle reminder from {shop_name}: a balance of "
                "{due_amount} is pending on your account. {upi_or_store_note}"
            ),
        ),
        ServerTemplate(
            key="recurring_bill",
            default=(
                "Hi {customer_name}, your {period_label} bill ({total}) from {shop_name} "
                "is ready. View & pay via UPI: {parchi_url}"
            ),
        ),
        ServerTemplate(
            key="staff_invite",
            default="Hi! You've been added to {shop_name} as {role_label}. Tap to join: {invite_url}",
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


def render_template(settings: dict[str, Any] | None, key: str, **variables: Any) -> str:
    text = resolve_template(settings, key)
    for name, value in variables.items():
        text = text.replace("{" + name + "}", str(value))
    return " ".join(text.split())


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
