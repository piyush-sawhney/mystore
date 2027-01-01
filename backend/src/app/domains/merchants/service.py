from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import jwt
import structlog
from psycopg import AsyncConnection, sql
from psycopg import errors as pg_errors
from psycopg.types.json import Jsonb

from app.config import Settings
from app.config import get_settings as get_app_settings
from app.content_policy import check_text_fields
from app.db.context import auth_transaction, tenant_transaction, worker_transaction
from app.deps import WorkspaceContext, appointments_enabled
from app.domains.auth.passkeys import passkey_stepup_options, verify_passkey_assertion
from app.domains.auth.service import (
    consume_totp_code,
    verify_account_password_strict,
)
from app.domains.billing.entitlements import (
    require_feature,
    resolve_effective_entitlements,
)
from app.domains.bookings.service import ensure_default_resource
from app.email import send_email, upi_change_email
from app.email_verification import require_verified_email
from app.errors import AppError
from app.field_crypto import (
    encrypt_upi_id,
    upi_blind_index,
)
from app.message_templates import (
    merge_template_overrides,
    render_template,
    template_overrides,
)
from app.middleware.rbac import role_label
from app.security import (
    UPI_STEPUP_TTL_SECONDS,
    build_whatsapp_share_url,
    create_stepup_token,
    decode_stepup_token,
    is_reserved_slug,
    is_valid_slug,
    mask_upi_id,
    new_invite_token,
    new_refresh_token,
    new_uuid7,
    sha256_hex,
    slug_candidate,
    validate_upi_id,
)
from app.worker.jobs.push import dispatch_push, notify_merchant_members

logger = structlog.get_logger("app.merchants_upi")

_JSON_COLUMNS = frozenset({"feature_flags", "settings", "order_notes", "links", "weekly_hours"})

# The post-UPI-change reminder is shown on the first 6 app opens after a
# change, then disappears until the UPI ID changes again.
UPI_NOTICE_MAX_VIEWS = 6
_MERCHANT_FIELDS = frozenset(
    {
        "display_name",
        "timezone",
        "feature_flags",
        "settings",
        "google_review_url",
        "daily_summary_push_enabled",
    }
)
_STOREFRONT_FIELDS = frozenset(
    {
        "is_live",
        "contact_name",
        "tagline",
        "description",
        "logo_key",
        "icon_192_key",
        "icon_512_key",
        "icon_maskable_key",
        "banner_key",
        "pinned_notice",
        "shop_notice",
        "storefront_layout",
        "storefront_accent",
        "whatsapp_number",
        "location_label",
        "full_address",
        "maps_url",
        "show_full_address",
        "address_display",
        "show_hours",
        "show_upi_qr",
        "fulfillment_modes",
        "service_area",
        "order_notes",
        "links",
        "weekly_hours",
        "away_until",
        "away_note",
    }
)
_STOREFRONT_PUBLIC_TEXT_FIELDS = frozenset(
    {
        "contact_name",
        "tagline",
        "description",
        "pinned_notice",
        "shop_notice",
        "location_label",
        "full_address",
        "service_area",
        "order_notes",
        "away_note",
    }
)
_FINANCE_FIELDS = frozenset(
    {
        "upi_id",
        "upi_payee_name",
        "legal_name",
        "billing_address",
        "gst_enabled",
        "gstin",
        "state_code",
        "invoice_prefix",
    }
)


def _value(column: str, value: Any) -> Any:
    if column in _JSON_COLUMNS:
        return Jsonb(value)
    return value


# Shop setup guide ("tutorial") state lives in merchants.settings so it
# survives sign-out/sign-in and device changes; it is only cleared once the
# owner marks it done (active=false), never by local session state.
_SETUP_GUIDE_CHOICES: dict[str, frozenset[str]] = {
    "hours": frozenset({"skipped"}),
    "payments": frozenset({"skipped"}),
    "share": frozenset({"shared", "skipped"}),
}


def clean_setup_guide_patch(raw: Any) -> dict[str, Any]:
    """Keep only recognised setup-guide keys/values from a settings patch."""
    if not isinstance(raw, dict):
        return {}
    cleaned: dict[str, Any] = {}
    if isinstance(raw.get("active"), bool):
        cleaned["active"] = raw["active"]
    for key, allowed in _SETUP_GUIDE_CHOICES.items():
        if raw.get(key) in allowed:
            cleaned[key] = raw[key]
    return cleaned


def merge_setup_guide(settings: dict[str, Any] | None, patch: Any) -> dict[str, Any]:
    """Return settings with a sanitised setup_guide patch merged in.

    Choosing "I shared it" or "Skip" on the share step finishes the guide, so
    those share choices always deactivate it even if the caller only sent the
    share choice.
    """
    merged = dict(settings or {})
    cleaned = clean_setup_guide_patch(patch)
    if cleaned:
        guide = dict(merged.get("setup_guide") or {}) if isinstance(
            merged.get("setup_guide"), dict
        ) else {}
        guide.update(cleaned)
        if guide.get("share") in ("shared", "skipped"):
            guide["active"] = False
        merged["setup_guide"] = guide
    return merged


async def _update_row(
    conn: AsyncConnection,
    table: str,
    *,
    key_column: str,
    key_value: Any,
    values: dict[str, Any],
) -> None:
    if not values:
        return
    assignments = [
        sql.SQL("{} = {}").format(sql.Identifier(column), sql.Placeholder())
        for column in values
    ]
    query = sql.SQL("UPDATE {} SET {} WHERE {} = {}").format(
        sql.Identifier(table),
        sql.SQL(", ").join(assignments),
        sql.Identifier(key_column),
        sql.Placeholder(),
    )
    params = [_value(column, value) for column, value in values.items()]
    params.append(key_value)
    await conn.execute(query, params)


def _serialize_entitlements(subscription: dict[str, Any], seats: int) -> dict[str, Any]:
    return resolve_effective_entitlements(
        subscription, active_seats_count=seats
    ).as_dict()


# ---------------------------------------------------------------------------
# Onboarding.
# ---------------------------------------------------------------------------
async def _onboarding_core(
    pool: Any,
    *,
    user_id: uuid.UUID,
    display_name: str,
    whatsapp_number: str,
    slug: str | None,
) -> uuid.UUID:
    attempts = 1 if slug else 20
    last_error: Exception | None = None
    for attempt in range(attempts):
        candidate = slug or slug_candidate(display_name, attempt)
        if is_reserved_slug(candidate) or not is_valid_slug(candidate):
            if slug:
                raise AppError(
                    422, "SLUG_UNAVAILABLE", "Slug unavailable", "Choose a different slug."
                )
            continue
        merchant_id = new_uuid7()
        try:
            async with auth_transaction(pool, user_id=user_id) as conn:
                await conn.execute(
                    "SELECT app.create_merchant_onboarding(%s, %s, %s, %s, %s)",
                    (user_id, merchant_id, display_name.strip(), candidate, whatsapp_number),
                )
            async with tenant_transaction(
                pool, user_id=user_id, merchant_id=merchant_id
            ) as conn:
                await conn.execute(
                    "UPDATE merchant_legal_acceptances SET merchant_id = %s "
                    "WHERE user_id = %s AND merchant_id IS NULL",
                    (merchant_id, user_id),
                )
            return merchant_id
        except (pg_errors.UniqueViolation, pg_errors.RaiseException) as exc:
            last_error = exc
            if slug:
                raise AppError(
                    409, "SLUG_TAKEN", "Slug already taken", "Choose a different slug."
                ) from exc
            continue
    raise AppError(
        409,
        "SLUG_GENERATION_FAILED",
        "Could not generate a slug",
        "Pass an explicit slug.",
    ) from last_error


async def create_onboarding(
    pool: Any,
    *,
    user_id: uuid.UUID,
    display_name: str,
    whatsapp_number: str,
    slug: str | None,
    offers: str | None = None,
    subscriptions: bool | None = None,
    appointments: bool | None = None,
    service_modes: list[str] | None = None,
    product_modes: list[str] | None = None,
    collect_customer_address: bool | None = None,
    collect_customer_gst: bool | None = None,
    accepts_bookings: bool | None = None,
    weekly_hours: dict[str, Any] | list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    check_text_fields({"display_name": display_name})
    merchant_id = await _onboarding_core(
        pool,
        user_id=user_id,
        display_name=display_name,
        whatsapp_number=whatsapp_number,
        slug=slug,
    )
    async with tenant_transaction(pool, user_id=user_id, merchant_id=merchant_id) as conn:
        if weekly_hours is not None:
            await conn.execute(
                "UPDATE merchant_storefronts SET weekly_hours = %s WHERE merchant_id = %s",
                (Jsonb(weekly_hours), merchant_id),
            )
        flags_update: dict[str, bool] = {}
        if offers is not None:
            modes = set(service_modes or [])
            product_modes_set = set(product_modes or [])
            sells_products = offers in ("products", "products_services")
            sells_services = offers in ("products_services", "services")
            flags_update["products"] = sells_products
            flags_update["services"] = sells_services
            # Appointments are service-only; falling back to the legacy
            # service_modes keeps older onboarding clients working.
            flags_update["slots"] = (
                sells_services
                and (appointments if appointments is not None else "slots" in modes)
            )
            # Subscriptions are orthogonal to fulfilment: a products-only
            # dairy gets weekly plans just like a service gets monthly ones.
            flags_update["plans"] = (
                subscriptions
                if subscriptions is not None
                else "plans" in modes or "plans" in product_modes_set
            )
        if collect_customer_address is not None:
            flags_update["customer_address"] = bool(collect_customer_address)
        if collect_customer_gst is not None:
            flags_update["customer_gst"] = bool(collect_customer_gst)
        if accepts_bookings is not None:
            # Legacy single question still wins when both are sent.
            flags_update["slots"] = bool(accepts_bookings)
        if flags_update:
            flags_row = await (
                await conn.execute(
                    "SELECT feature_flags FROM merchants WHERE id = %s FOR UPDATE",
                    (merchant_id,),
                )
            ).fetchone()
            flags = dict((flags_row or {}).get("feature_flags") or {})
            flags.update(flags_update)
            await conn.execute(
                "UPDATE merchants SET feature_flags = %s WHERE id = %s",
                (Jsonb(flags), merchant_id),
            )
            if flags.get("slots"):
                # Materialize the solo schedule pool right away so the
                # Schedule page and first slot item have somewhere to book.
                await ensure_default_resource(conn, merchant_id)
        # Start the shop setup guide server-side so it survives sign-out,
        # sign-in and device changes until the owner marks it done.
        settings_row = await (
            await conn.execute(
                "SELECT settings FROM merchants WHERE id = %s FOR UPDATE",
                (merchant_id,),
            )
        ).fetchone()
        await conn.execute(
            "UPDATE merchants SET settings = %s WHERE id = %s",
            (
                Jsonb(merge_setup_guide((settings_row or {}).get("settings"), {"active": True})),
                merchant_id,
            ),
        )
        merchant = await (
            await conn.execute(
                "SELECT id, slug, display_name FROM merchants WHERE id = %s", (merchant_id,)
            )
        ).fetchone()
        storefront = await (
            await conn.execute(
                "SELECT * FROM merchant_storefronts WHERE merchant_id = %s", (merchant_id,)
            )
        ).fetchone()
        subscription = await (
            await conn.execute(
                "SELECT * FROM merchant_subscriptions WHERE merchant_id = %s", (merchant_id,)
            )
        ).fetchone()
    return {
        "merchant_id": merchant_id,
        "slug": merchant["slug"],
        "display_name": merchant["display_name"],
        "role": "owner",
        "storefront": dict(storefront or {}),
        "entitlements": _serialize_entitlements(subscription or {}, 1),
    }


# ---------------------------------------------------------------------------
# Settings.
# ---------------------------------------------------------------------------

def _finance_payload(
    row: dict[str, Any],
    settings: Settings,
    merchant_id: uuid.UUID,
    *,
    upi_notice_kind: str | None = None,
) -> dict[str, Any]:
    """Owner-facing finance view: decrypted active UPI, never ciphertext.

    The stored row still carries ciphertext/nonce/blind-index columns; this
    projection is the only shape allowed to leave the service.
    """
    from app.field_crypto import decrypt_upi_from_row

    active_upi = decrypt_upi_from_row(row, merchant_id, settings)
    unreadable = bool(row.get("upi_ciphertext")) and active_upi is None
    pending_upi = decrypt_upi_from_row(
        {
            "upi_ciphertext": row.get("pending_upi_ciphertext"),
            "upi_nonce": row.get("pending_upi_nonce"),
        },
        merchant_id,
        settings,
    )
    if unreadable:
        status = "unreadable"
    elif active_upi:
        status = "active"
    elif pending_upi or row.get("pending_activates_at"):
        status = "pending"
    else:
        status = "none"
    notice_count = 0
    if row.get("upi_changed_at") is not None and (
        row.get("upi_notice_viewed_changed_at") == row.get("upi_changed_at")
    ):
        notice_count = int(row.get("upi_notice_view_count") or 0)
    return {
        "merchant_id": row.get("merchant_id"),
        "upi_id": active_upi,
        "upi_payee_name": row.get("upi_payee_name"),
        "upi_status": status,
        "upi_pending_masked": mask_upi_id(pending_upi),
        "upi_pending_activates_at": row.get("pending_activates_at"),
        "upi_locked": bool(row.get("upi_locked")),
        "upi_changed_at": row.get("upi_changed_at"),
        "upi_notice_view_count": notice_count,
        "upi_notice_visible": bool(
            active_upi
            and row.get("upi_changed_at") is not None
            and notice_count < UPI_NOTICE_MAX_VIEWS
        ),
        "upi_notice_kind": upi_notice_kind,
        "upi_qr_paused": bool(row.get("upi_qr_paused")),
        "legal_name": row.get("legal_name"),
        "billing_address": row.get("billing_address"),
        "gst_enabled": row.get("gst_enabled"),
        "gstin": row.get("gstin"),
        "state_code": row.get("state_code"),
        "invoice_prefix": row.get("invoice_prefix"),
        "updated_at": row.get("updated_at"),
    }


async def _finance_row(conn: AsyncConnection, merchant_id: uuid.UUID) -> dict[str, Any]:
    row = await (
        await conn.execute(
            "SELECT * FROM merchant_finance_profiles WHERE merchant_id = %s",
            (merchant_id,),
        )
    ).fetchone()
    return dict(row or {})


async def get_settings(ctx: WorkspaceContext) -> dict[str, Any]:
    storefront = await (
        await ctx.conn.execute(
            "SELECT * FROM merchant_storefronts WHERE merchant_id = %s", (ctx.merchant_id,)
        )
    ).fetchone()
    finance = None
    if "finance_profile.read" in ctx.permissions:
        finance_row = await _finance_row(ctx.conn, ctx.merchant_id)
        if finance_row:
            notice_kind = None
            if finance_row.get("upi_changed_at") is not None:
                audit = await (
                    await ctx.conn.execute(
                        """
                        SELECT action
                          FROM merchant_upi_audit_log
                         WHERE merchant_id = %s
                           AND action IN ('first_set', 'activated', 'backfilled')
                         ORDER BY created_at DESC, id DESC
                         LIMIT 1
                        """,
                        (ctx.merchant_id,),
                    )
                ).fetchone()
                if audit is not None:
                    notice_kind = "added" if audit["action"] == "first_set" else "updated"
            finance = _finance_payload(
                finance_row,
                get_app_settings(),
                ctx.merchant_id,
                upi_notice_kind=notice_kind,
            )
    seats = await (
        await ctx.conn.execute(
            "SELECT count(*) AS c FROM merchant_members WHERE merchant_id = %s AND is_active = true",
            (ctx.merchant_id,),
        )
    ).fetchone()
    return {
        "merchant": ctx.merchant,
        "storefront": dict(storefront) if storefront else None,
        "finance": dict(finance) if finance else None,
        "message_template_overrides": template_overrides(ctx.merchant.get("settings")),
        "entitlements": resolve_effective_entitlements(
            await _subscription(ctx.conn, ctx.merchant_id),
            active_seats_count=int(seats["c"] if seats else 0),
        ).as_dict(),
        "permissions": sorted(ctx.permissions),
    }


async def _subscription(conn: AsyncConnection, merchant_id: uuid.UUID) -> dict[str, Any]:
    row = await (
        await conn.execute(
            "SELECT * FROM merchant_subscriptions WHERE merchant_id = %s", (merchant_id,)
        )
    ).fetchone()
    return dict(row or {})


async def update_settings(ctx: WorkspaceContext, payload: dict[str, Any]) -> dict[str, Any]:
    merchant_payload = payload.get("merchant") or {}
    storefront_payload = payload.get("storefront") or {}
    finance_payload = payload.get("finance") or {}
    templates_payload = payload.get("message_templates") or {}

    if merchant_payload:
        # A patch carrying only setup-guide state is tutorial progress, not a
        # merchant-core edit: managers (who run the shop day to day) may save
        # it with storefront.write so the guide survives across devices.
        guide_only = set(merchant_payload) == {"settings"} and isinstance(
            merchant_payload.get("settings"), dict
        ) and set(merchant_payload["settings"]) <= {"setup_guide"}
        ctx.require("storefront.write" if guide_only else "merchant.core.write")
        values = {
            key: value
            for key, value in merchant_payload.items()
            if value is not None and key in _MERCHANT_FIELDS
        }
        if "feature_flags" in values:
            # Merge so toggling one capability never drops the others.
            current_flags = dict(ctx.merchant.get("feature_flags") or {})
            merged_flags = {**current_flags, **values["feature_flags"]}
            if merged_flags.get("products") is False and merged_flags.get("services") is False:
                raise AppError(
                    422,
                    "OFFER_REQUIRED",
                    "Pick what you sell",
                    "Choose products, services, or both before saving.",
                )
            if appointments_enabled(current_flags) and not appointments_enabled(merged_flags):
                # Turning appointments off is blocked while active slot items
                # exist; with none, slots simply prunes to false below.
                slot_items = await (
                    await ctx.conn.execute(
                        """
                        SELECT name FROM catalog_items
                        WHERE merchant_id = %s AND deleted_at IS NULL
                          AND visibility IN ('public', 'internal')
                          AND timing_mode = 'exact_slot'
                        ORDER BY name
                        LIMIT 4
                        """,
                        (ctx.merchant_id,),
                    )
                ).fetchall()
                if slot_items:
                    names = ", ".join(str(row["name"]) for row in slot_items)
                    raise AppError(
                        422,
                        "APPOINTMENTS_IN_USE",
                        "Appointments still in use",
                        f"Archive these appointment items first, then turn "
                        f"appointments off: {names}.",
                    )
            if not appointments_enabled(merged_flags):
                # Invariant slots ⇒ services: never store slots without services.
                merged_flags["slots"] = False
            values["feature_flags"] = merged_flags
        if "display_name" in values:
            check_text_fields({"display_name": values["display_name"]})
        if "settings" in values:
            # Merge instead of replacing, so a setup-guide patch never drops
            # message-template overrides (and vice versa).
            merged_settings = dict(ctx.merchant.get("settings") or {})
            incoming = values["settings"] if isinstance(values["settings"], dict) else {}
            for key, value in incoming.items():
                if key != "setup_guide":
                    merged_settings[key] = value
            values["settings"] = merge_setup_guide(merged_settings, incoming.get("setup_guide"))
        await _update_row(
            ctx.conn, "merchants", key_column="id", key_value=ctx.merchant_id, values=values
        )
        # get_settings() echoes ctx.merchant, so keep it in sync with the write.
        ctx.merchant.update(values)

    if storefront_payload:
        ctx.require("storefront.write")
        values = {
            key: value
            for key, value in storefront_payload.items()
            if value is not None and key in _STOREFRONT_FIELDS
        }
        check_text_fields(
            {
                key: value
                for key, value in values.items()
                if key in _STOREFRONT_PUBLIC_TEXT_FIELDS
            }
        )
        await _update_row(
            ctx.conn,
            "merchant_storefronts",
            key_column="merchant_id",
            key_value=ctx.merchant_id,
            values=values,
        )

    if finance_payload:
        ctx.require("finance_profile.write")
        settings = get_app_settings()
        current = await _finance_row(ctx.conn, ctx.merchant_id)
        merged = dict(current or {})
        merged.update(
            {
                key: value
                for key, value in finance_payload.items()
                if value is not None and key in _FINANCE_FIELDS
            }
        )
        if merged.get("gst_enabled") and (
            not merged.get("gstin") or not merged.get("legal_name") or not merged.get("state_code")
        ):
            raise AppError(
                422,
                "GST_PROFILE_INCOMPLETE",
                "GST profile incomplete",
                "GSTIN, legal name and state code are required when GST is enabled.",
            )
        values = {
            key: value
            for key, value in finance_payload.items()
            if value is not None and key in _FINANCE_FIELDS and key != "upi_id"
        }
        await _update_row(
            ctx.conn,
            "merchant_finance_profiles",
            key_column="merchant_id",
            key_value=ctx.merchant_id,
            values=values,
        )
        # UPI never rides the generic settings write once one is active:
        # first-time setup still works here, edits require the dedicated
        # step-up endpoint (see change_upi below).
        if finance_payload.get("upi_id"):
            await _apply_upi_via_generic(
                ctx,
                settings,
                current,
                raw_upi_id=str(finance_payload["upi_id"]),
                payee_name=finance_payload.get("upi_payee_name"),
            )

    if templates_payload:
        ctx.require("storefront.write")
        require_feature(ctx.entitlements, "message_templates_edit")
        current = await (
            await ctx.conn.execute(
                "SELECT settings FROM merchants WHERE id = %s", (ctx.merchant_id,)
            )
        ).fetchone()
        try:
            merged_settings = merge_template_overrides(
                current["settings"] if current else None, templates_payload
            )
        except ValueError as exc:
            raise AppError(
                422,
                "MESSAGE_TEMPLATE_INVALID",
                "Invalid message template",
                str(exc),
            ) from exc
        await ctx.conn.execute(
            "UPDATE merchants SET settings = %s WHERE id = %s",
            (Jsonb(merged_settings), ctx.merchant_id),
        )
        # get_settings() echoes ctx.merchant; keep it in sync with the write.
        ctx.merchant["settings"] = merged_settings

    return await get_settings(ctx)


# ---------------------------------------------------------------------------
# UPI payout protection: step-up + cooling-off + alerts.
#
# First-time setup stays instant. Editing an already-active UPI ID requires
# fresh re-authentication (password, TOTP or passkey), stages the new VPA as
# pending for `upi_pending_hours`, alerts the owner with a one-tap cancel
# link, and only then activates. Money keeps flowing to the old VPA during
# the wait, and a hijacked session alone cannot move payouts.
# ---------------------------------------------------------------------------


def _normalize_upi(raw: str) -> str:
    try:
        return validate_upi_id(raw)
    except ValueError as exc:
        raise AppError(
            422,
            "UPI_INVALID",
            "Invalid UPI ID",
            "Enter a UPI ID like shop@okaxis.",
        ) from exc


async def _check_upi_blind_owner(
    conn: AsyncConnection,
    merchant_id: uuid.UUID,
    blind: bytes,
) -> None:
    row = await (
        await conn.execute("SELECT merchant_id, state FROM app.upi_blind_owner(%s)", (blind,))
    ).fetchone()
    if row is not None and row["merchant_id"] != merchant_id:
        raise AppError(
            409,
            "UPI_IN_USE",
            "UPI ID already in use",
            "This UPI ID is already receiving payments for another shop.",
        )


async def _stage_or_set_upi(
    ctx: WorkspaceContext,
    settings: Settings,
    normalized_upi: str,
    payee_name: str | None,
) -> dict[str, Any]:
    """Encrypt and either activate (first set) or stage (edit) a UPI ID."""
    from app.field_crypto import decrypt_upi_from_row

    current = await _finance_row(ctx.conn, ctx.merchant_id)
    active_plain = decrypt_upi_from_row(current, ctx.merchant_id, settings)
    if normalized_upi == active_plain:
        return {"status": "unchanged", "old_upi": active_plain}
    if current.get("upi_locked"):
        raise AppError(
            423,
            "UPI_LOCKED",
            "UPI ID is locked",
            "Unlock the UPI ID in Settings before changing it.",
        )
    blind = upi_blind_index(normalized_upi, settings)
    await _check_upi_blind_owner(ctx.conn, ctx.merchant_id, blind)
    nonce, ciphertext = encrypt_upi_id(normalized_upi, ctx.merchant_id, settings)
    try:
        if not active_plain and not current.get("upi_ciphertext"):
            await ctx.conn.execute(
                "SELECT app.set_upi_active(%s, %s, %s, %s, %s, %s, 'first_set')",
                (
                    ctx.merchant_id,
                    ciphertext,
                    nonce,
                    blind,
                    payee_name,
                    ctx.user.user_id,
                ),
            )
            return {
                "status": "active",
                "old_upi": active_plain,
                "new_upi": normalized_upi,
            }
        activates_at = datetime.now(UTC) + timedelta(hours=settings.upi_pending_hours)
        await ctx.conn.execute(
            "SELECT app.stage_pending_upi(%s, %s, %s, %s, %s, %s, %s)",
            (
                ctx.merchant_id,
                ciphertext,
                nonce,
                blind,
                payee_name,
                ctx.user.user_id,
                activates_at,
            ),
        )
    except pg_errors.UniqueViolation as exc:
        raise AppError(
            409,
            "UPI_IN_USE",
            "UPI ID already in use",
            "This UPI ID is already receiving payments for another shop.",
        ) from exc
    raw_token = new_refresh_token()
    await ctx.conn.execute(
        """
        INSERT INTO upi_cancel_tokens (token_hash, merchant_id, blind_idx, created_by, expires_at)
        VALUES (%s, %s, %s, %s, %s)
        """,
        (sha256_hex(raw_token), ctx.merchant_id, blind, ctx.user.user_id, activates_at),
    )
    return {
        "status": "pending",
        "old_upi": active_plain,
        "new_upi": normalized_upi,
        "activates_at": activates_at,
        "cancel_token": raw_token,
    }


async def _apply_upi_via_generic(
    ctx: WorkspaceContext,
    settings: Settings,
    current: dict[str, Any],
    *,
    raw_upi_id: str,
    payee_name: str | None,
) -> None:
    """Generic settings PATCH path: only first-time UPI setup is allowed."""
    from app.field_crypto import decrypt_upi_from_row

    normalized = _normalize_upi(raw_upi_id)
    active_plain = decrypt_upi_from_row(current, ctx.merchant_id, settings)
    if normalized == active_plain:
        return
    if active_plain or current.get("upi_ciphertext"):
        raise AppError(
            409,
            "UPI_STEPUP_REQUIRED",
            "Changing your UPI ID needs confirmation",
            "Re-confirm your password, authenticator or passkey to change the UPI ID.",
        )
    await _stage_or_set_upi(ctx, settings, normalized, payee_name)


def _verify_stepup(
    ctx: WorkspaceContext, settings: Settings, stepup_token: str | None
) -> None:
    if not stepup_token:
        raise AppError(
            401,
            "STEPUP_REQUIRED",
            "Confirmation needed",
            "Confirm it is you before changing payout details.",
        )
    try:
        user_id = decode_stepup_token(stepup_token, settings, merchant_id=ctx.merchant_id)
    except (jwt.PyJWTError, ValueError) as exc:
        raise AppError(
            401,
            "STEPUP_INVALID",
            "Confirmation expired",
            "Confirm it is you again before changing payout details.",
        ) from exc
    if user_id != ctx.user.user_id:
        raise AppError(401, "STEPUP_INVALID", "Confirmation expired", "Confirm it is you again.")


async def request_upi_stepup(
    ctx: WorkspaceContext,
    pool: Any,
    settings: Settings,
    *,
    password: str | None,
    totp_code: str | None,
) -> dict[str, Any]:
    ctx.require("finance_profile.write")
    if password:
        async with auth_transaction(pool, user_id=ctx.user.user_id) as conn:
            await verify_account_password_strict(conn, ctx.user.user_id, password)
    elif totp_code:
        async with auth_transaction(pool, user_id=ctx.user.user_id) as conn:
            await consume_totp_code(conn, ctx.user.user_id, totp_code, settings)
    else:
        raise AppError(
            422,
            "STEPUP_FACTOR_REQUIRED",
            "Confirmation needed",
            "Enter your password or an authenticator code.",
        )
    return {
        "stepup_token": create_stepup_token(ctx.user.user_id, ctx.merchant_id, settings),
        "expires_in": UPI_STEPUP_TTL_SECONDS,
    }


async def request_upi_stepup_passkey_options(
    ctx: WorkspaceContext, settings: Settings
) -> dict[str, Any]:
    ctx.require("finance_profile.write")
    return await passkey_stepup_options(
        ctx.conn, settings, user_id=ctx.user.user_id, merchant_id=ctx.merchant_id
    )


async def verify_upi_stepup_passkey(
    ctx: WorkspaceContext,
    settings: Settings,
    *,
    challenge_id: uuid.UUID,
    credential: dict[str, Any],
) -> dict[str, Any]:
    ctx.require("finance_profile.write")
    await verify_passkey_assertion(
        ctx.conn,
        settings,
        challenge_id=challenge_id,
        credential=credential,
        purpose="stepup",
        expected_user_id=ctx.user.user_id,
        expected_merchant_id=ctx.merchant_id,
        require_user_verification=True,
    )
    return {
        "stepup_token": create_stepup_token(ctx.user.user_id, ctx.merchant_id, settings),
        "expires_in": UPI_STEPUP_TTL_SECONDS,
    }


async def _pause_burst_qrs(ctx: WorkspaceContext) -> bool:
    """Fleet-wide guard: >3 shops staging UPI edits in 10 minutes pauses QRs."""
    rows = await (
        await ctx.conn.execute("SELECT merchant_id FROM app.upi_burst_merchants(10)")
    ).fetchall()
    merchant_ids = [row["merchant_id"] for row in rows]
    if len(merchant_ids) <= 3:
        return False
    for merchant_id in merchant_ids:
        await ctx.conn.execute(
            "SELECT app.pause_upi_qr(%s, %s)", (merchant_id, ctx.user.user_id)
        )
    logger.warning(
        "upi.burst_detected",
        shops=len(merchant_ids),
        merchant_ids=[str(m) for m in merchant_ids],
    )
    return True


async def change_upi(
    ctx: WorkspaceContext,
    settings: Settings,
    *,
    upi_id: str,
    payee_name: str | None,
    stepup_token: str | None,
) -> tuple[dict[str, Any], dict[str, Any] | None]:
    """Step-up-gated UPI edit. Returns (response, notify spec for after commit)."""
    ctx.require("finance_profile.write")
    current = await _finance_row(ctx.conn, ctx.merchant_id)
    from app.field_crypto import decrypt_upi_from_row

    has_active = bool(
        current.get("upi_ciphertext")
        or decrypt_upi_from_row(current, ctx.merchant_id, settings)
    )
    if has_active:
        _verify_stepup(ctx, settings, stepup_token)
    normalized = _normalize_upi(upi_id)
    result = await _stage_or_set_upi(ctx, settings, normalized, payee_name)
    if result["status"] == "unchanged":
        return (
            {
                "status": "active",
                "activates_at": None,
                "active_upi_masked": mask_upi_id(normalized),
                "pending_upi_masked": None,
            },
            None,
        )
    notify: dict[str, Any] = {
        "kind": "staged" if result["status"] == "pending" else "first_set",
        "old_upi": result.get("old_upi"),
        "new_upi": result["new_upi"],
        "activates_at": result.get("activates_at"),
        "cancel_raw_token": result.get("cancel_token"),
    }
    if result["status"] == "pending":
        notify["burst_alert"] = await _pause_burst_qrs(ctx)
        return (
            {
                "status": "pending",
                "activates_at": result["activates_at"],
                "active_upi_masked": mask_upi_id(result.get("old_upi")),
                "pending_upi_masked": mask_upi_id(result["new_upi"]),
            },
            notify,
        )
    return (
        {
            "status": "active",
            "activates_at": None,
            "active_upi_masked": mask_upi_id(result["new_upi"]),
            "pending_upi_masked": None,
        },
        notify,
    )


async def cancel_pending_upi_auth(
    ctx: WorkspaceContext,
) -> tuple[dict[str, Any], dict[str, Any] | None]:
    ctx.require("finance_profile.write")
    settings = get_app_settings()
    current = await _finance_row(ctx.conn, ctx.merchant_id)
    from app.field_crypto import decrypt_upi_from_row

    pending_plain = decrypt_upi_from_row(
        {
            "upi_ciphertext": current.get("pending_upi_ciphertext"),
            "upi_nonce": current.get("pending_upi_nonce"),
        },
        ctx.merchant_id,
        settings,
    )
    row = await (
        await ctx.conn.execute(
            "SELECT app.cancel_pending_upi(%s, %s, 'cancelled') AS cancelled",
            (ctx.merchant_id, ctx.user.user_id),
        )
    ).fetchone()
    cancelled = bool(row and row["cancelled"])
    notify = None
    if cancelled:
        notify = {
            "kind": "cancelled",
            "old_upi": decrypt_upi_from_row(current, ctx.merchant_id, settings),
            "new_upi": pending_plain,
        }
    return {"cancelled": cancelled}, notify


async def record_upi_notice_view(ctx: WorkspaceContext) -> dict[str, Any]:
    ctx.require("finance_profile.read")
    row = await (
        await ctx.conn.execute(
            "SELECT app.record_upi_notice_view(%s) AS view_count",
            (ctx.merchant_id,),
        )
    ).fetchone()
    view_count = int(row["view_count"] if row else 0)
    return {
        "upi_notice_view_count": view_count,
        "upi_notice_visible": view_count < UPI_NOTICE_MAX_VIEWS,
    }


async def set_upi_lock(
    ctx: WorkspaceContext,
    settings: Settings,
    *,
    locked: bool,
    stepup_token: str | None,
) -> dict[str, Any]:
    ctx.require("finance_profile.write")
    if not locked:
        _verify_stepup(ctx, settings, stepup_token)
    await ctx.conn.execute(
        "SELECT app.set_upi_locked(%s, %s, %s)",
        (ctx.merchant_id, locked, ctx.user.user_id),
    )
    return {"locked": locked}


async def consume_upi_cancel_token(pool: Any, raw_token: str) -> dict[str, Any]:
    """Public one-tap cancel from the email link (no login required)."""
    async with auth_transaction(pool) as conn:
        row = await (
            await conn.execute(
                "SELECT app.consume_upi_cancel_token(%s) AS merchant_id",
                (sha256_hex(raw_token),),
            )
        ).fetchone()
    merchant_id = row["merchant_id"] if row else None
    if merchant_id is None:
        raise AppError(
            404,
            "UPI_CANCEL_NOT_FOUND",
            "Change not found",
            "This link is expired or the change was already cancelled.",
        )
    return {"cancelled": True, "merchant_id": merchant_id}


async def notify_upi_event(
    settings: Settings,
    pool: Any,
    merchant_id: uuid.UUID,
    notify: dict[str, Any],
) -> None:
    """Push + email the shop owners about a UPI change. Runs after commit."""
    kind = notify.get("kind")
    old_upi = notify.get("old_upi")
    new_upi = notify.get("new_upi")
    if kind == "staged":
        title = "UPI ID change pending"
        body = (
            f"New UPI {mask_upi_id(new_upi)} activates in "
            f"{settings.upi_pending_hours} hours. Payments still go to "
            f"{mask_upi_id(old_upi)} until then."
        )
    elif kind == "first_set":
        title = "UPI ID set"
        body = f"Customers now pay {mask_upi_id(new_upi)}. If this was not you, lock your UPI in Settings."
    elif kind == "cancelled":
        title = "UPI ID change cancelled"
        body = (
            f"The pending change to {mask_upi_id(new_upi)} was cancelled. "
            f"Payments still go to {mask_upi_id(old_upi)}."
        )
    elif kind == "activated":
        title = "New UPI ID active"
        body = f"Customers now pay {mask_upi_id(new_upi)}. The old UPI ID no longer receives payments."
    else:  # pragma: no cover - programming error
        return
    await notify_merchant_members(
        settings,
        pool,
        merchant_id=merchant_id,
        category="upi_changed",
        payload={
            "title": title,
            "body": body,
            "url": "/app/settings?section=payments-gst",
            "tag": f"upi-{kind}",
        },
    )
    cancel_url = None
    if notify.get("cancel_raw_token"):
        base = settings.public_base_url.rstrip("/")
        cancel_url = f"{base}/cancel-upi-change?token={notify['cancel_raw_token']}"
    subject, text = upi_change_email(
        settings,
        kind=kind,
        old_upi=old_upi,
        new_upi=new_upi,
        activates_at=notify.get("activates_at"),
        cancel_url=cancel_url,
    )
    try:
        async with worker_transaction(pool) as conn:
            rows = await (
                await conn.execute(
                    """
                    SELECT u.primary_email AS email
                      FROM merchant_members mm
                      JOIN users u ON u.id = mm.user_id
                     WHERE mm.merchant_id = %s
                       AND mm.role = 'owner' AND mm.is_active = true
                       AND u.primary_email IS NOT NULL
                    """,
                    (merchant_id,),
                )
            ).fetchall()
        for row in rows:
            await send_email(settings, to=row["email"], subject=subject, text=text)
    except Exception as exc:  # noqa: BLE001 - alerts must never break the request
        logger.warning("upi.email_alert_failed", error=str(exc))
    if notify.get("burst_alert"):
        alert_to = settings.platform_alert_email or settings.support_email
        if alert_to:
            await send_email(
                settings,
                to=alert_to,
                subject="UPI change burst detected",
                text=(
                    "More than 3 shops staged UPI changes within 10 minutes. "
                    "Public UPI QRs for those shops are paused until a founder "
                    "unpauses them (app.unpause_upi_qr)."
                ),
            )


async def request_account_deletion(ctx: WorkspaceContext) -> dict[str, Any]:
    """Owner-initiated deletion with a 15-day cool-off before anonymisation."""
    ctx.require("merchant.core.write")
    row = await (
        await ctx.conn.execute(
            "SELECT * FROM app.request_account_deletion(%s)", (ctx.merchant_id,)
        )
    ).fetchone()
    return {
        "message": "Account deletion scheduled. Export your data before the 15-day cool-off ends.",
        "deletion_scheduled_for": row["deletion_scheduled_for"] if row else None,
    }


async def cancel_account_deletion(ctx: WorkspaceContext) -> dict[str, Any]:
    ctx.require("merchant.core.write")
    await ctx.conn.execute(
        "SELECT app.cancel_account_deletion(%s)", (ctx.merchant_id,)
    )
    return {"message": "Account deletion cancelled."}


async def update_storefront_appearance(    ctx: WorkspaceContext, payload: dict[str, Any]
) -> dict[str, Any]:
    """Curated knobs only: layout, 5 accents, 1-line notice, banner/logo."""
    display_name = payload.get("display_name")
    if display_name is not None:
        ctx.require("merchant.core.write")
        check_text_fields({"display_name": display_name})
        await _update_row(
            ctx.conn,
            "merchants",
            key_column="id",
            key_value=ctx.merchant_id,
            values={"display_name": display_name},
        )

    values = {
        key: value
        for key, value in payload.items()
        if key != "display_name" and value is not None and key in _STOREFRONT_FIELDS
    }
    if values:
        ctx.require("storefront.write")
        check_text_fields(
            {
                key: value
                for key, value in values.items()
                if key in _STOREFRONT_PUBLIC_TEXT_FIELDS
            }
        )
        await _update_row(
            ctx.conn,
            "merchant_storefronts",
            key_column="merchant_id",
            key_value=ctx.merchant_id,
            values=values,
        )
    return await get_settings(ctx)


async def update_slug(ctx: WorkspaceContext, new_slug: str) -> dict[str, Any]:
    ctx.require("merchant.slug.write")
    if is_reserved_slug(new_slug) or not is_valid_slug(new_slug):
        raise AppError(422, "SLUG_INVALID", "Invalid slug", "Choose another slug.")

    current = await (
        await ctx.conn.execute(
            "SELECT slug, slug_changed_at FROM merchants WHERE id = %s FOR UPDATE",
            (ctx.merchant_id,),
        )
    ).fetchone()
    if current is None:
        raise AppError(404, "MERCHANT_NOT_FOUND", "Shop not found", "No such workspace.")
    if current["slug"] == new_slug:
        return {"slug": new_slug, "changed": False}

    changed_at = current["slug_changed_at"]
    if changed_at is not None:
        elapsed = datetime.now(UTC) - changed_at.astimezone(UTC)
        if elapsed < timedelta(hours=24):
            raise AppError(
                429,
                "SLUG_CHANGE_RATE_LIMITED",
                "Slug change too soon",
                "A slug can be changed once every 24 hours.",
            )

    history_count = await (
        await ctx.conn.execute(
            "SELECT count(*) AS c FROM merchant_slug_history WHERE merchant_id = %s",
            (ctx.merchant_id,),
        )
    ).fetchone()
    if history_count and int(history_count["c"]) >= 10:
        raise AppError(
            409,
            "SLUG_HISTORY_LIMIT",
            "Too many previous slugs",
            "Contact support to recycle old storefront links.",
        )

    try:
        await ctx.conn.execute(
            "INSERT INTO merchant_slug_history (slug, merchant_id) VALUES (%s, %s)",
            (current["slug"], ctx.merchant_id),
        )
        await ctx.conn.execute(
            "UPDATE merchants SET slug = %s, slug_changed_at = now() WHERE id = %s",
            (new_slug, ctx.merchant_id),
        )
    except pg_errors.UniqueViolation as exc:
        raise AppError(409, "SLUG_TAKEN", "Slug already taken", "Choose another slug.") from exc
    except pg_errors.RaiseException as exc:
        raise AppError(409, "SLUG_TAKEN", "Slug already taken", "Choose another slug.") from exc
    return {"slug": new_slug, "changed": True}


# ---------------------------------------------------------------------------
# Team.
# ---------------------------------------------------------------------------
async def list_team(ctx: WorkspaceContext) -> dict[str, Any]:
    members = await (
        await ctx.conn.execute(
            """
            SELECT mm.user_id, u.full_name, u.primary_email, mm.role, mm.is_active,
                   mm.joined_at, mm.deactivated_at
            FROM merchant_members mm
            JOIN users u ON u.id = mm.user_id
            WHERE mm.merchant_id = %s
            ORDER BY mm.is_active DESC, mm.joined_at ASC
            """,
            (ctx.merchant_id,),
        )
    ).fetchall()
    invites = await (
        await ctx.conn.execute(
            """
            SELECT id, role, invitee_label, restricted_email, status, expires_at, created_at
            FROM merchant_invites
            WHERE status = 'pending'
            ORDER BY created_at DESC
            """
        )
    ).fetchall()
    seats = await (
        await ctx.conn.execute(
            "SELECT count(*) AS c FROM merchant_members WHERE merchant_id = %s AND is_active = true",
            (ctx.merchant_id,),
        )
    ).fetchone()
    return {
        "members": [
            {
                "user_id": row["user_id"],
                "full_name": row["full_name"],
                "email": row["primary_email"],
                "role": row["role"],
                "is_active": row["is_active"],
                "joined_at": row["joined_at"],
                "deactivated_at": row["deactivated_at"],
            }
            for row in members
        ],
        "invites": [dict(row) for row in invites],
        "active_seats": int(seats["c"] if seats else 0),
        "max_active_seats": ctx.entitlements.max_active_seats,
    }


async def _lock_subscription(
    conn: AsyncConnection, merchant_id: uuid.UUID
) -> dict[str, Any]:
    row = await (
        await conn.execute(
            "SELECT * FROM app.lock_merchant_subscription(%s)", (merchant_id,)
        )
    ).fetchone()
    if row is None:
        row = await (
            await conn.execute(
                "SELECT * FROM merchant_subscriptions WHERE merchant_id = %s", (merchant_id,)
            )
        ).fetchone()
    return dict(row or {})


def _invite_permission(actor_role: str, invite_role: str) -> str:
    if invite_role in ("owner", "manager"):
        return "team.leadership.manage"
    return "team.staff.manage"


async def create_invite(
    ctx: WorkspaceContext,
    settings: Settings,
    *,
    role: str,
    invitee_label: str | None,
    restricted_email: str | None,
) -> dict[str, Any]:
    ctx.require(_invite_permission(ctx.role, role))
    await require_verified_email(ctx.conn, ctx.user.user_id, settings)
    if role == "owner" and not restricted_email:
        raise AppError(
            422,
            "INVITE_OWNER_EMAIL_REQUIRED",
            "Owner invite needs an email",
            "Co-owner invites must be locked to a verified email address.",
        )

    subscription = await _lock_subscription(ctx.conn, ctx.merchant_id)
    seats = await (
        await ctx.conn.execute(
            "SELECT count(*) AS c FROM merchant_members WHERE merchant_id = %s AND is_active = true",
            (ctx.merchant_id,),
        )
    ).fetchone()
    active_seats = int(seats["c"] if seats else 0)
    entitlements = resolve_effective_entitlements(
        subscription, active_seats_count=active_seats
    )
    if active_seats >= entitlements.max_active_seats:
        raise AppError(
            402,
            "PLAN_SEAT_LIMIT_REACHED",
            "Seat limit reached",
            "Upgrade the plan or free a seat before inviting.",
            extra={"max_active_seats": entitlements.max_active_seats},
        )

    pending = await (
        await ctx.conn.execute(
            """
            SELECT count(*) AS c FROM merchant_invites
            WHERE status = 'pending' AND expires_at > now()
            """
        )
    ).fetchone()
    if pending and int(pending["c"]) >= 5:
        raise AppError(
            409,
            "TOO_MANY_PENDING_INVITES",
            "Too many pending invites",
            "Revoke or regenerate an existing invite first.",
        )

    raw_token = new_invite_token()
    token_hash = sha256_hex(raw_token)
    expires_at = datetime.now(UTC) + timedelta(hours=72)
    row = await (
        await ctx.conn.execute(
            """
            INSERT INTO merchant_invites
                (merchant_id, token_hash, role, invitee_label, restricted_email,
                 expires_at, created_by)
            VALUES (%s, %s, %s, %s, %s, %s, %s)
            RETURNING id, expires_at
            """,
            (
                ctx.merchant_id,
                token_hash,
                role,
                invitee_label,
                restricted_email.strip().lower() if restricted_email else None,
                expires_at,
                ctx.user.user_id,
            ),
        )
    ).fetchone()
    invite_url = f"{settings.invite_base_url.rstrip('/')}/{raw_token}"
    return {
        "invite_id": row["id"],
        "role": role,
        "expires_at": row["expires_at"],
        "invite_url": invite_url,
        "whatsapp_share_url": build_whatsapp_share_url(
            render_template(
                ctx.merchant.get("settings"),
                "staff_invite",
                shop_name=ctx.merchant["display_name"],
                role_label=role_label(role),
                invite_url=invite_url,
            )
        ),
        "raw_token": raw_token,
    }


async def preview_invite(pool: Any, raw_token: str) -> dict[str, Any]:
    token_hash = sha256_hex(raw_token)
    async with auth_transaction(pool) as conn:
        row = await (
            await conn.execute(
                "SELECT * FROM app.resolve_invite_by_token_hash(%s)", (token_hash,)
            )
        ).fetchone()
    if row is None:
        raise AppError(
            404,
            "INVITE_INVALID_OR_EXPIRED",
            "Invite unavailable",
            "This invite is invalid or has expired.",
        )
    return {
        "merchant_display_name": row["merchant_display_name"],
        "merchant_logo_key": row["merchant_logo_key"],
        "role": row["role"],
        "expires_at": row["expires_at"],
        "requires_email_match": bool(row["requires_email_match"]),
    }


async def accept_invite(
    pool: Any, *, raw_token: str, user_id: uuid.UUID
) -> dict[str, Any]:
    token_hash = sha256_hex(raw_token)
    async with auth_transaction(pool) as conn:
        resolved = await (
            await conn.execute(
                "SELECT * FROM app.resolve_invite_by_token_hash(%s)", (token_hash,)
            )
        ).fetchone()
    if resolved is None:
        raise AppError(
            404,
            "INVITE_INVALID_OR_EXPIRED",
            "Invite unavailable",
            "This invite is invalid or has expired.",
        )

    merchant_id = resolved["merchant_id"]
    async with tenant_transaction(pool, user_id=user_id, merchant_id=merchant_id) as conn:
        invite = await (
            await conn.execute(
                "SELECT * FROM merchant_invites WHERE id = %s FOR UPDATE",
                (resolved["invite_id"],),
            )
        ).fetchone()
        if invite is None or invite["status"] != "pending" or invite["expires_at"] <= datetime.now(UTC):
            raise AppError(
                404,
                "INVITE_INVALID_OR_EXPIRED",
                "Invite unavailable",
                "This invite is invalid or has expired.",
            )

        user = await (
            await conn.execute(
                "SELECT id, primary_email, email_verified_at FROM users WHERE id = %s",
                (user_id,),
            )
        ).fetchone()
        if user is None:
            raise AppError(401, "ACCOUNT_INACTIVE", "Account inactive", "Contact support.")

        if invite["restricted_email"] is not None and (
            not user["email_verified_at"]
            or (user["primary_email"] or "").lower() != invite["restricted_email"]
        ):
            raise AppError(
                403,
                "INVITE_EMAIL_MISMATCH",
                "Email does not match invite",
                "Sign in with the email this invite was locked to.",
            )

        subscription = await _lock_subscription(conn, merchant_id)
        seats = await (
            await conn.execute(
                "SELECT count(*) AS c FROM merchant_members WHERE merchant_id = %s AND is_active = true",
                (merchant_id,),
            )
        ).fetchone()
        active_seats = int(seats["c"] if seats else 0)
        entitlements = resolve_effective_entitlements(
            subscription, active_seats_count=active_seats
        )

        existing = await (
            await conn.execute(
                "SELECT id, is_active FROM merchant_members WHERE merchant_id = %s AND user_id = %s",
                (merchant_id, user_id),
            )
        ).fetchone()
        if existing and existing["is_active"]:
            raise AppError(
                409, "ALREADY_A_MEMBER", "Already a member", "You already work at this shop."
            )

        if active_seats >= entitlements.max_active_seats:
            raise AppError(
                402,
                "PLAN_SEAT_LIMIT_REACHED",
                "Seat limit reached",
                "Ask the owner to upgrade before joining.",
            )

        if existing:
            await conn.execute(
                """
                UPDATE merchant_members
                   SET is_active = true, role = %s, invited_by = %s, joined_at = now(),
                       deactivated_at = NULL, deactivated_by = NULL
                 WHERE merchant_id = %s AND id = %s
                """,
                (invite["role"], invite["created_by"], merchant_id, existing["id"]),
            )
        else:
            await conn.execute(
                """
                INSERT INTO merchant_members (merchant_id, user_id, role, invited_by)
                VALUES (%s, %s, %s, %s)
                """,
                (merchant_id, user_id, invite["role"], invite["created_by"]),
            )

        await conn.execute(
            """
            UPDATE merchant_invites
               SET status = 'accepted', accepted_by = %s, accepted_at = now()
             WHERE id = %s
            """,
            (user_id, invite["id"]),
        )
        merchant = await (
            await conn.execute(
                "SELECT slug, display_name FROM merchants WHERE id = %s", (merchant_id,)
            )
        ).fetchone()

    await _notify_staff_joined(pool, merchant_id, merchant["display_name"])
    return {
        "merchant_id": merchant_id,
        "slug": merchant["slug"],
        "display_name": merchant["display_name"],
        "role": invite["role"],
        "message": "Invite accepted.",
    }


async def _notify_staff_joined(pool: Any, merchant_id: uuid.UUID, display_name: str) -> None:
    """Forwarded-link safeguard: ping every active owner after an invite is used.

    Runs after the acceptance transaction commits so a dead push endpoint can
    never roll back the membership change.
    """
    settings = get_app_settings()
    async with worker_transaction(pool) as conn:
        owners = await (
            await conn.execute(
                "SELECT user_id FROM merchant_members "
                "WHERE merchant_id = %s AND is_active = true AND role = 'owner'",
                (merchant_id,),
            )
        ).fetchall()
        await dispatch_push(
            conn,
            settings,
            merchant_id=merchant_id,
            user_ids=[row["user_id"] for row in owners],
            category="staff_joined",
            payload={
                "title": "New team member joined",
                "body": f"Someone joined {display_name}. If you did not share this invite, revoke access now.",
                "url": "/app/team",
                "tag": "staff-joined",
            },
        )


async def revoke_invite(ctx: WorkspaceContext, invite_id: uuid.UUID) -> dict[str, Any]:
    invite = await (
        await ctx.conn.execute(
            "SELECT id, role, status FROM merchant_invites WHERE id = %s FOR UPDATE",
            (invite_id,),
        )
    ).fetchone()
    if invite is None:
        raise AppError(404, "INVITE_NOT_FOUND", "Invite not found", "It may already be gone.")
    ctx.require(_invite_permission(ctx.role, invite["role"]))
    if invite["status"] != "pending":
        raise AppError(409, "INVITE_NOT_PENDING", "Invite not pending", "Nothing to revoke.")
    await ctx.conn.execute(
        """
        UPDATE merchant_invites
           SET status = 'revoked', revoked_by = %s, revoked_at = now()
         WHERE id = %s
        """,
        (ctx.user.user_id, invite_id),
    )
    return {"message": "Invite revoked."}


async def regenerate_invite(
    ctx: WorkspaceContext, settings: Settings, invite_id: uuid.UUID
) -> dict[str, Any]:
    old = await (
        await ctx.conn.execute(
            "SELECT * FROM merchant_invites WHERE id = %s FOR UPDATE", (invite_id,)
        )
    ).fetchone()
    if old is None:
        raise AppError(404, "INVITE_NOT_FOUND", "Invite not found", "It may already be gone.")
    ctx.require(_invite_permission(ctx.role, old["role"]))
    if old["status"] != "pending":
        raise AppError(409, "INVITE_NOT_PENDING", "Invite not pending", "Cannot regenerate.")
    await ctx.conn.execute(
        """
        UPDATE merchant_invites
           SET status = 'revoked', revoked_by = %s, revoked_at = now()
         WHERE id = %s
        """,
        (ctx.user.user_id, invite_id),
    )
    raw_token = new_invite_token()
    token_hash = sha256_hex(raw_token)
    expires_at = datetime.now(UTC) + timedelta(hours=72)
    row = await (
        await ctx.conn.execute(
            """
            INSERT INTO merchant_invites
                (merchant_id, token_hash, role, invitee_label, restricted_email,
                 expires_at, created_by)
            VALUES (%s, %s, %s, %s, %s, %s, %s)
            RETURNING id, expires_at
            """,
            (
                ctx.merchant_id,
                token_hash,
                old["role"],
                old["invitee_label"],
                old["restricted_email"],
                expires_at,
                ctx.user.user_id,
            ),
        )
    ).fetchone()
    invite_url = f"{settings.invite_base_url.rstrip('/')}/{raw_token}"
    return {
        "invite_id": row["id"],
        "role": old["role"],
        "expires_at": row["expires_at"],
        "invite_url": invite_url,
        "whatsapp_share_url": build_whatsapp_share_url(
            render_template(
                ctx.merchant.get("settings"),
                "staff_invite",
                shop_name=ctx.merchant["display_name"],
                role_label=role_label(old["role"]),
                invite_url=invite_url,
            )
        ),
        "raw_token": raw_token,
    }


async def update_member_role(
    ctx: WorkspaceContext, target_user_id: uuid.UUID, new_role: str
) -> dict[str, Any]:
    if target_user_id == ctx.user.user_id:
        raise AppError(
            403, "SELF_ROLE_CHANGE_FORBIDDEN", "Cannot change your own role", "Ask another owner."
        )
    target = await (
        await ctx.conn.execute(
            "SELECT id, role, is_active FROM merchant_members "
            "WHERE merchant_id = %s AND user_id = %s FOR UPDATE",
            (ctx.merchant_id, target_user_id),
        )
    ).fetchone()
    if target is None or not target["is_active"]:
        raise AppError(404, "MEMBER_NOT_FOUND", "Member not found", "They are not active here.")
    if ctx.role == "manager" and (target["role"] != "staff" or new_role != "staff"):
        raise AppError(
            403, "HIERARCHY_VIOLATION", "Not allowed", "Managers can only manage staff."
        )
    ctx.require("team.leadership.manage" if new_role in ("owner", "manager") else "team.staff.manage")
    try:
        await ctx.conn.execute(
            "UPDATE merchant_members SET role = %s "
            "WHERE merchant_id = %s AND id = %s RETURNING old.role, new.role",
            (new_role, ctx.merchant_id, target["id"]),
        )
    except pg_errors.RaiseException as exc:
        raise AppError(
            409,
            "LAST_OWNER_CANNOT_BE_REMOVED",
            "Last owner protected",
            "Promote another owner first.",
        ) from exc
    return {"user_id": target_user_id, "role": new_role}


async def deactivate_member(
    ctx: WorkspaceContext, target_user_id: uuid.UUID
) -> dict[str, Any]:
    if target_user_id == ctx.user.user_id:
        raise AppError(
            403, "SELF_DEACTIVATION_FORBIDDEN", "Cannot deactivate yourself", "Transfer ownership first."
        )
    target = await (
        await ctx.conn.execute(
            "SELECT id, role, is_active FROM merchant_members "
            "WHERE merchant_id = %s AND user_id = %s FOR UPDATE",
            (ctx.merchant_id, target_user_id),
        )
    ).fetchone()
    if target is None or not target["is_active"]:
        raise AppError(404, "MEMBER_NOT_FOUND", "Member not found", "They are not active here.")
    if ctx.role == "manager" and target["role"] != "staff":
        raise AppError(
            403, "HIERARCHY_VIOLATION", "Not allowed", "Managers can only deactivate staff."
        )
    ctx.require(
        "team.leadership.manage" if target["role"] in ("owner", "manager") else "team.staff.manage"
    )
    try:
        await ctx.conn.execute(
            """
            UPDATE merchant_members
               SET is_active = false, deactivated_at = now(), deactivated_by = %s
             WHERE merchant_id = %s AND id = %s
            RETURNING old.is_active, new.is_active
            """,
            (ctx.user.user_id, ctx.merchant_id, target["id"]),
        )
    except pg_errors.RaiseException as exc:
        raise AppError(
            409,
            "LAST_OWNER_CANNOT_BE_REMOVED",
            "Last owner protected",
            "Promote another owner first.",
        ) from exc
    await ctx.conn.execute(
        "UPDATE tasks SET assigned_to_user_id = NULL "
        "WHERE merchant_id = %s AND assigned_to_user_id = %s AND status = 'open'",
        (ctx.merchant_id, target_user_id),
    )
    return {"message": "Member deactivated."}
