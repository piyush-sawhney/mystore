"""Editable WhatsApp / SMS message templates.

Overrides live in ``merchants.settings -> message_templates`` as a flat
``{key: text}`` map (body only - the header, link line and app credit are
locked in the assembler). Missing keys fall back to the language presets, so
new templates can ship without a data migration.

The canonical trilingual catalog lives in ``frontend/src/lib/templates.ts``;
this module mirrors the templates the server itself renders (WhatsApp links
built by the API) and uses the same 4-block layout:

    1. Shop header + event label       (locked)
    2. Body & facts                    (merchant-editable)
    3. CTA + isolated URL line         (locked)
    4. App credit footer               (locked)
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any, Literal
from urllib.parse import urlparse

from app.config import Settings, get_settings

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

FooterKind = Literal["digital_parchi", "sent_via", "online_page", "none"]

# Locked Block 4 prefixes. {app_name} / {app_domain} come from Settings.
FOOTER_PREFIXES: dict[str, str] = {
    "digital_parchi": "Digital Parchi via",
    "sent_via": "Sent via",
    "online_page": "Online page on",
}


@dataclass(frozen=True, slots=True)
class ServerTemplate:
    key: str
    default: str
    presets: dict[str, str] | None = None
    mode: Literal["transactional", "raw"] = "raw"
    event_labels: dict[str, str] | None = None
    ref_variable: str | None = None
    ctas: dict[str, str] | None = None
    link_variable: str | None = None
    footer: FooterKind = "none"


# Only the templates the API renders itself need a server-side default.
SERVER_TEMPLATES: dict[str, ServerTemplate] = {
    template.key: template
    for template in (
        ServerTemplate(
            key="khata_reminder",
            default=(
                "Hi {customer_name}, a gentle reminder from our shop.\n"
                "• Pending due: *{due_amount}*\n"
                "{upi_or_store_note}\n"
                "Please ignore if already paid."
            ),
            presets={
                "en": (
                    "Hi {customer_name}, a gentle reminder from our shop.\n"
                    "• Pending due: *{due_amount}*\n"
                    "{upi_or_store_note}\n"
                    "Please ignore if already paid."
                ),
                "hinglish": (
                    "Namaste {customer_name}, hamari dukaan se ek chhota reminder.\n"
                    "• Pending due: *{due_amount}*\n"
                    "{upi_or_store_note}\n"
                    "Agar payment ho gaya hai toh kripya ignore karein."
                ),
                "hi": (
                    "नमस्ते {customer_name}, हमारी दुकान से एक विनम्र रिमाइंडर।\n"
                    "• बकाया राशि: *{due_amount}*\n"
                    "{upi_or_store_note}\n"
                    "यदि भुगतान हो चुका है तो कृपया अनदेखा करें।"
                ),
            },
            mode="transactional",
            event_labels={
                "en": "Khata Reminder",
                "hinglish": "Khata Reminder",
                "hi": "खाता रिमाइंडर",
            },
            footer="sent_via",
        ),
        ServerTemplate(
            key="recurring_bill",
            default=(
                "Hi {customer_name}, your recurring bill is ready.\n"
                "• Bill: *{period_label}*\n"
                "• Total: *{total}*"
            ),
            presets={
                "en": (
                    "Hi {customer_name}, your recurring bill is ready.\n"
                    "• Bill: *{period_label}*\n"
                    "• Total: *{total}*"
                ),
                "hinglish": (
                    "Namaste {customer_name}, aapka recurring bill taiyaar hai.\n"
                    "• Bill: *{period_label}*\n"
                    "• Total: *{total}*"
                ),
                "hi": (
                    "नमस्ते {customer_name}, आपका रिकरिंग बिल तैयार है।\n"
                    "• बिल: *{period_label}*\n"
                    "• कुल राशि: *{total}*"
                ),
            },
            mode="transactional",
            event_labels={
                "en": "Recurring Bill",
                "hinglish": "Recurring Bill",
                "hi": "रिकरिंग बिल",
            },
            ctas={
                "en": "View slip & pay via UPI:",
                "hinglish": "Bill dekhein aur UPI se pay karein:",
                "hi": "बिल देखें और UPI से पेमेंट करें:",
            },
            link_variable="parchi_url",
            footer="digital_parchi",
        ),
        ServerTemplate(
            key="staff_invite",
            default=(
                "Hi! You've been added to *{shop_name}* as {role_label}. "
                "Tap below to set up your login:\n{invite_url}"
            ),
            presets={
                "en": (
                    "Hi! You've been added to *{shop_name}* as {role_label}. "
                    "Tap below to set up your login:\n{invite_url}"
                ),
                "hinglish": (
                    "Namaste! Aapko *{shop_name}* mein {role_label} ke roop mein add kiya gaya hai. "
                    "Login setup karne ke liye tap karein:\n{invite_url}"
                ),
                "hi": (
                    "नमस्ते! आपको *{shop_name}* में {role_label} के रूप में जोड़ा गया है। "
                    "लॉगिन सेट करने के लिए टैप करें:\n{invite_url}"
                ),
            },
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

_PLACEHOLDER = re.compile(r"\{(\w+)\}")


def app_domain(settings: Settings) -> str:
    """Host portion of PUBLIC_BASE_URL, no scheme and no trailing slash."""
    raw = (settings.public_base_url or "").strip()
    if not raw:
        return ""
    parsed = urlparse(raw if "://" in raw else f"https://{raw}")
    return (parsed.netloc or parsed.path).strip("/")


def app_credit_line(footer: FooterKind, settings: Settings) -> str:
    if footer == "none":
        return ""
    prefix = FOOTER_PREFIXES[footer]
    domain = app_domain(settings)
    brand = f"{settings.app_name} · {domain}" if domain else settings.app_name
    return f"_{prefix} {brand}_"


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
    """Drop empty optional tokens and collapse runs of whitespace."""
    text = re.sub(r"\(\s*\)|\[\s*\]", "", text)
    text = re.sub(r"[ \t]{2,}", " ", text)
    text = re.sub(r"[ \t]+([.,!?;:])", r"\1", text)
    text = re.sub(r"[ \t]+\n", "\n", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()


def collapse_body_lines(text: str) -> str:
    """Drop lines that became empty after interpolation and collapse blanks."""
    lines = [
        line.replace("\t", " ").rstrip()
        for line in text.replace("\r\n", "\n").replace("\r", "\n").split("\n")
    ]
    return "\n".join(line.strip() for line in lines if line.strip())


def _text(value: Any) -> str:
    return "" if value is None else str(value).strip()


def _fill_template(text: str, variables: dict[str, Any]) -> str:
    return _PLACEHOLDER.sub(lambda m: _text(variables.get(m.group(1))), text)


def _render_body(
    template: ServerTemplate,
    settings: dict[str, Any] | None,
    language: str,
    variables: dict[str, Any],
) -> str:
    override = template_overrides(settings).get(template.key)
    source = override or (template.presets or {}).get(language) or template.default
    filled = _fill_template(source, variables)
    return collapse_body_lines(collapse_template_text(filled))


def render_template(
    settings: dict[str, Any] | None,
    key: str,
    *,
    language: str = "en",
    app_settings: Settings | None = None,
    **variables: Any,
) -> str:
    """Render the 4-block message for a server-side WhatsApp link."""
    template = SERVER_TEMPLATES[key]
    body = _render_body(template, settings, language, variables)

    if template.mode == "raw":
        return body

    branding = app_settings or get_settings()
    blocks: list[str] = []
    shop_name = _text(variables.get("shop_name"))

    event_label = (template.event_labels or {}).get(language) or ""
    ref = _text(variables.get(template.ref_variable)) if template.ref_variable else ""
    event_line = " · ".join(
        part for part in (event_label, f"#{ref}" if ref else "") if part
    )
    header_parts = [f"*{shop_name}*" if shop_name else "", event_line]
    header = "\n".join(part for part in header_parts if part)
    if header:
        blocks.append(header)

    if body:
        blocks.append(body)

    if template.link_variable:
        url = _text(variables.get(template.link_variable))
        if url:
            cta = (template.ctas or {}).get(language) or ""
            blocks.append(f"{cta}\n{url}" if cta else url)

    credit = app_credit_line(template.footer, branding)
    if credit:
        blocks.append(credit)

    return "\n\n".join(blocks)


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
    settings: dict[str, Any] | None,
    updates: dict[str, str],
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
