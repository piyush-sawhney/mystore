from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

from psycopg import AsyncConnection, sql
from psycopg import errors as pg_errors
from psycopg.types.json import Jsonb

from app.config import Settings
from app.config import get_settings as get_app_settings
from app.db.context import auth_transaction, tenant_transaction, worker_transaction
from app.deps import WorkspaceContext
from app.domains.billing.entitlements import (
    require_feature,
    resolve_effective_entitlements,
)
from app.domains.bookings.service import ensure_default_resource
from app.email_verification import require_verified_email
from app.errors import AppError
from app.message_templates import (
    merge_template_overrides,
    render_template,
    template_overrides,
)
from app.security import (
    build_whatsapp_share_url,
    is_reserved_slug,
    is_valid_slug,
    new_invite_token,
    new_uuid7,
    sha256_hex,
    slug_candidate,
)
from app.worker.jobs.push import dispatch_push

_JSON_COLUMNS = frozenset({"feature_flags", "settings", "order_notes", "links", "weekly_hours"})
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
        "accepting_orders",
        "contact_name",
        "tagline",
        "description",
        "logo_key",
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
        "fulfillment_modes",
        "service_area",
        "order_notes",
        "links",
        "weekly_hours",
        "away_until",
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
    referred_by_slug: str | None,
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
                if referred_by_slug:
                    referrer = await (
                        await conn.execute(
                            "SELECT merchant_id FROM app.resolve_merchant_by_slug(%s)",
                            (referred_by_slug,),
                        )
                    ).fetchone()
                    if referrer and referrer["merchant_id"] != merchant_id:
                        await conn.execute(
                            "UPDATE merchants SET referred_by_merchant_id = %s WHERE id = %s",
                            (referrer["merchant_id"], merchant_id),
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
    referred_by_slug: str | None,
    offers: str | None = None,
    service_modes: list[str] | None = None,
    collect_customer_address: bool | None = None,
    accepts_bookings: bool | None = None,
    weekly_hours: dict[str, Any] | list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    merchant_id = await _onboarding_core(
        pool,
        user_id=user_id,
        display_name=display_name,
        whatsapp_number=whatsapp_number,
        slug=slug,
        referred_by_slug=referred_by_slug,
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
            sells_products = offers in ("products", "products_services")
            sells_services = offers in ("products_services", "services")
            flags_update["products"] = sells_products
            flags_update["services"] = sells_services
            flags_update["slots"] = sells_services and "slots" in modes
            flags_update["plans"] = sells_services and "plans" in modes
        if collect_customer_address is not None:
            flags_update["customer_address"] = bool(collect_customer_address)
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
async def get_settings(ctx: WorkspaceContext) -> dict[str, Any]:
    storefront = await (
        await ctx.conn.execute(
            "SELECT * FROM merchant_storefronts WHERE merchant_id = %s", (ctx.merchant_id,)
        )
    ).fetchone()
    finance = None
    if "finance_profile.read" in ctx.permissions:
        finance = await (
            await ctx.conn.execute(
                "SELECT * FROM merchant_finance_profiles WHERE merchant_id = %s",
                (ctx.merchant_id,),
            )
        ).fetchone()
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
        ctx.require("merchant.core.write")
        values = {
            key: value
            for key, value in merchant_payload.items()
            if value is not None and key in _MERCHANT_FIELDS
        }
        if "feature_flags" in values:
            # Merge so toggling one capability never drops the others.
            current_flags = dict(ctx.merchant.get("feature_flags") or {})
            current_flags.update(values["feature_flags"])
            values["feature_flags"] = current_flags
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
        await _update_row(
            ctx.conn,
            "merchant_storefronts",
            key_column="merchant_id",
            key_value=ctx.merchant_id,
            values=values,
        )

    if finance_payload:
        ctx.require("finance_profile.write")
        current = await (
            await ctx.conn.execute(
                "SELECT * FROM merchant_finance_profiles WHERE merchant_id = %s",
                (ctx.merchant_id,),
            )
        ).fetchone()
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
            if value is not None and key in _FINANCE_FIELDS
        }
        await _update_row(
            ctx.conn,
            "merchant_finance_profiles",
            key_column="merchant_id",
            key_value=ctx.merchant_id,
            values=values,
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
                role_label=role,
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
                role_label=old["role"],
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
