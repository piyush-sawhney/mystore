from __future__ import annotations

import uuid
from decimal import Decimal
from typing import Any

from psycopg import AsyncConnection, sql
from psycopg import errors as pg_errors
from psycopg.types.json import Jsonb

from app.config import Settings
from app.content_policy import check_text_fields
from app.db.context import public_storefront_transaction
from app.deps import WorkspaceContext, appointments_enabled
from app.domains.billing.entitlements import check_item_cap, require_feature
from app.domains.bookings.service import ensure_default_resource, public_item_slots
from app.errors import AppError
from app.middleware.rbac import (
    redact_item_for_role,
    redact_variant_for_role,
)
from app.security import is_valid_slug, new_uuid7, slugify

_ITEM_JSON = frozenset({"highlights", "custom_hours", "variant_options"})
_ITEM_ARRAYS = frozenset({"tags", "fulfillment_modes"})
_ITEM_COLUMNS = frozenset(
    {
        "category_id", "slug", "name", "description", "highlights",
        "customer_note_prompt", "tags", "visibility", "is_featured", "sort_order",
        "fulfillment_type", "pricing_mode", "recurring_interval", "timing_mode",
        "base_price_paise", "compare_at_price_paise", "cost_price_paise", "unit_label",
        "min_order_qty", "max_order_qty", "qty_step", "track_inventory", "stock_qty",
        "low_stock_threshold", "is_out_of_stock", "show_when_out_of_stock", "fulfillment_modes",
        "duration_mins", "buffer_mins", "max_bookings_per_slot", "schedule_label",
        "max_capacity", "custom_hours", "lead_time_mins", "max_advance_days",
        "digital_delivery_type", "digital_delivery_url", "digital_file_key",
        "digital_instructions", "tax_rate_bps", "hsn_sac_code", "is_tax_inclusive",
        "variant_options",
        "resource_id", "quantity_mode", "max_qty_per_order", "daily_capacity_limit",
    }
)
_VARIANT_COLUMNS = frozenset(
    {
        "id", "option1", "option2", "option3", "label", "price_paise",
        "compare_at_price_paise", "cost_price_paise", "duration_mins", "recurring_interval",
        "tax_rate_bps", "stock_qty", "low_stock_threshold", "is_out_of_stock",
        "media_id", "is_active", "sort_order",
    }
)

# An explicit null in a PATCH clears these nullable columns. Every other field
# treats null as "leave unchanged" (name, booleans, quantities...).
_ITEM_CLEARABLE = frozenset(
    {
        "category_id",
        "description",
        "base_price_paise",
        "compare_at_price_paise",
        "cost_price_paise",
        "low_stock_threshold",
        "duration_mins",
        "tax_rate_bps",
        "hsn_sac_code",
        "max_qty_per_order",
        "daily_capacity_limit",
        "recurring_interval",
    }
)


def _adapt(column: str, value: Any) -> Any:
    if column in _ITEM_JSON:
        return Jsonb(value)
    return value


def _insert(
    conn: AsyncConnection,
    table: str,
    values: dict[str, Any],
    *,
    returning: str = "id",
) -> Any:
    columns = list(values)
    query = sql.SQL("INSERT INTO {} ({}) VALUES ({}) RETURNING {}").format(
        sql.Identifier(table),
        sql.SQL(", ").join(sql.Identifier(column) for column in columns),
        sql.SQL(", ").join(sql.Placeholder() for _ in columns),
        sql.SQL(returning),
    )
    params = [_adapt(column, values[column]) for column in columns]
    return conn.execute(query, params)


def _update(
    conn: AsyncConnection,
    table: str,
    values: dict[str, Any],
    *,
    key_column: str,
    key_value: Any,
) -> Any:
    columns = list(values)
    query = sql.SQL("UPDATE {} SET {} WHERE {} = {}").format(
        sql.Identifier(table),
        sql.SQL(", ").join(
            sql.SQL("{} = {}").format(sql.Identifier(column), sql.Placeholder())
            for column in columns
        ),
        sql.Identifier(key_column),
        sql.Placeholder(),
    )
    params = [_adapt(column, values[column]) for column in columns]
    params.append(key_value)
    return conn.execute(query, params)


def _apply_billing(payload: dict[str, Any]) -> None:
    """billing_cadence is generated from recurring_interval in SQL.

    The API accepts the pair so callers can speak in cadence terms, but only
    the interval is ever written.
    """
    cadence = payload.pop("billing_cadence", None)
    if cadence == "one_time":
        payload["recurring_interval"] = None
    elif cadence == "recurring" and payload.get("recurring_interval") is None:
        raise AppError(
            422,
            "RECURRING_INTERVAL_REQUIRED",
            "Billing cycle required",
            "Choose weekly, monthly, quarterly or yearly.",
        )


def _require_appointments(ctx: WorkspaceContext) -> None:
    """Slot items need appointments on; name the fix instead of failing later
    at booking time with a generic error."""
    if not appointments_enabled(ctx.merchant.get("feature_flags")):
        raise AppError(
            422,
            "APPOINTMENTS_DISABLED",
            "Appointments are off",
            "Turn on Services and Appointments in Settings before using "
            "time slots.",
        )


async def _require_active_resource(
    conn,
    merchant_id,
    resource_id,
) -> None:
    row = await (
        await conn.execute(
            "SELECT 1 FROM booking_resources "
            "WHERE merchant_id = %s AND id = %s AND is_active = true",
            (merchant_id, resource_id),
        )
    ).fetchone()
    if row is None:
        raise AppError(
            422,
            "RESOURCE_UNAVAILABLE",
            "Schedule unavailable",
            "Pick an active appointment book.",
        )


def _check_item_content(
    payload: dict[str, Any],
    *,
    variants: list[dict[str, Any]] | None = None,
    media: list[dict[str, Any]] | None = None,
) -> None:
    """Run the platform content policy over every public-facing item field."""
    check_text_fields(
        {
            "name": payload.get("name"),
            "description": payload.get("description"),
            "highlights": payload.get("highlights"),
            "customer_note_prompt": payload.get("customer_note_prompt"),
            "tags": payload.get("tags"),
            "unit_label": payload.get("unit_label"),
            "schedule_label": payload.get("schedule_label"),
            "digital_instructions": payload.get("digital_instructions"),
            "variant_options": payload.get("variant_options"),
            "variants": variants if variants is not None else payload.get("variants"),
            "media_alt_text": [
                entry.get("alt_text")
                for entry in (media if media is not None else (payload.get("media") or []))
                if isinstance(entry, dict)
            ],
        }
    )


def _validate_item_payload(payload: dict[str, Any]) -> None:
    mode = payload.get("pricing_mode", "fixed")
    has_variant_pricing = bool(payload.get("variant_options")) or any(
        isinstance(variant, dict) and variant.get("price_paise") is not None
        for variant in (payload.get("variants") or [])
    )
    if (
        mode in ("fixed", "starts_from")
        and payload.get("base_price_paise") is None
        and not has_variant_pricing
    ):
        raise AppError(
            422,
            "ITEM_PRICE_REQUIRED",
            "Price required",
            "Give the item a price, or a price on at least one option.",
        )
    max_qty = payload.get("max_order_qty")
    min_qty = payload.get("min_order_qty") or Decimal("1")
    if max_qty is not None and Decimal(max_qty) < Decimal(min_qty):
        raise AppError(422, "ITEM_QTY_INVALID", "Invalid quantity range", "max < min.")
    if payload.get("timing_mode") == "exact_slot" and not payload.get("duration_mins"):
        raise AppError(
            422, "ITEM_DURATION_REQUIRED", "Duration required", "Exact-slot items need a duration."
        )
    if payload.get("fulfillment_modes") is not None:
        allowed = {"at_my_place", "at_your_place", "online_remote"}
        if not set(payload["fulfillment_modes"]).issubset(allowed):
            raise AppError(422, "ITEM_FULFILLMENT_INVALID", "Invalid fulfillment", "Check modes.")


MAX_FEATURED_ITEMS = 3


async def _check_featured_cap(
    conn: AsyncConnection, merchant_id: uuid.UUID, *, exclude_item_id: uuid.UUID | None
) -> None:
    row = await (
        await conn.execute(
            """
            SELECT count(*) AS c FROM catalog_items
             WHERE visibility = 'public'
               AND deleted_at IS NULL
               AND is_featured = true
               AND id <> COALESCE(%s, '00000000-0000-0000-0000-000000000000'::uuid)
            """,
            (exclude_item_id,),
        )
    ).fetchone()
    if int(row["c"] if row else 0) >= MAX_FEATURED_ITEMS:
        raise AppError(
            422,
            "MAX_FEATURED_ITEMS_REACHED",
            "Today's Special is full",
            "Unpin one of the 3 highlighted items first.",
        )


def _variant_label(variant: dict[str, Any], axes: list[dict[str, Any]]) -> str:
    """Human label built from the merchant's own axis names, never a fixed word.

    "Pack size: 2" instead of a bare "2"; merchants can still override it with
    a custom label. Truncated to the column width.
    """
    options = [variant.get("option1"), variant.get("option2"), variant.get("option3")]
    parts: list[str] = []
    for index, option in enumerate(options):
        if not option:
            continue
        axis = axes[index] if index < len(axes) else None
        axis_name = (axis or {}).get("name")
        parts.append(f"{axis_name}: {option}" if axis_name else str(option))
    return " · ".join(parts)[:260]


def _validate_variants(
    variant_options: list[dict[str, Any]], variants: list[dict[str, Any]]
) -> None:
    axes = len(variant_options)
    if variants and axes == 0:
        raise AppError(
            422, "VARIANTS_WITHOUT_AXES", "Variant axes missing", "Define option axes first."
        )
    seen: set[tuple[Any, ...]] = set()
    for variant in variants:
        for index, key in enumerate(("option2", "option3"), start=2):
            if variant.get(key) and axes < index:
                raise AppError(
                    422,
                    "VARIANT_AXIS_MISMATCH",
                    "Variant axis mismatch",
                    "A variant uses an option axis that is not defined.",
                )
        key = (variant.get("option1"), variant.get("option2"), variant.get("option3"))
        if key in seen:
            raise AppError(
                422, "DUPLICATE_VARIANT", "Duplicate variant", "Two variants share the same options."
            )
        seen.add(key)


async def _unique_item_slug(
    conn: AsyncConnection, merchant_id: uuid.UUID, name: str, explicit: str | None
) -> str:
    if explicit:
        candidate = explicit.strip().lower()
        if not is_valid_slug(candidate):
            raise AppError(422, "ITEM_SLUG_INVALID", "Invalid item slug", "Use a URL-safe slug.")
        return candidate
    base = slugify(name, max_len=60) or "item"
    for attempt in range(15):
        candidate = base if attempt == 0 else f"{base[:50]}-{attempt + 1}"
        row = await (
            await conn.execute(
                "SELECT 1 FROM catalog_items WHERE merchant_id = %s AND slug = %s",
                (merchant_id, candidate),
            )
        ).fetchone()
        if row is None:
            return candidate
    raise AppError(409, "ITEM_SLUG_FAILED", "Could not create item slug", "Pass an explicit slug.")


async def list_categories(ctx: WorkspaceContext) -> list[dict[str, Any]]:
    rows = await (
        await ctx.conn.execute(
            """
            SELECT c.*,
                   (SELECT count(*) FROM catalog_items i
                     WHERE i.category_id = c.id AND i.visibility <> 'archived'
                       AND i.deleted_at IS NULL) AS item_count
            FROM catalog_categories c
            ORDER BY c.sort_order ASC, c.name ASC
            """
        )
    ).fetchall()
    return [dict(row) for row in rows]


async def create_category(ctx: WorkspaceContext, payload: dict[str, Any]) -> dict[str, Any]:
    ctx.require("catalog.write")
    check_text_fields(
        {"category_name": payload.get("name"), "description": payload.get("description")}
    )
    if ctx.entitlements.is_micro_free:
        require_feature(ctx.entitlements, "new_catalog_structure")
    name = payload["name"].strip()
    slug = slugify(name, max_len=60) or "category"
    if payload.get("parent_id"):
        parent = await (
            await ctx.conn.execute(
                "SELECT slug, parent_id FROM catalog_categories WHERE id = %s",
                (payload["parent_id"],),
            )
        ).fetchone()
        if parent is None:
            raise AppError(404, "CATEGORY_NOT_FOUND", "Category not found", "Pick another parent.")
        if parent["parent_id"] is not None:
            raise AppError(
                422, "MAX_CATEGORY_DEPTH_2", "Only two levels", "Choose a root category as parent."
            )
        slug = f"{parent['slug']}-{slug}"[:100]
    original = slug
    category_id = None
    for attempt in range(15):
        candidate = original if attempt == 0 else f"{original[:80]}-{attempt + 1}"
        try:
            row = await _insert(
                ctx.conn,
                "catalog_categories",
                {
                    "merchant_id": ctx.merchant_id,
                    "parent_id": payload.get("parent_id"),
                    "name": name,
                    "slug": candidate,
                    "description": payload.get("description"),
                    "sort_order": payload.get("sort_order", 0),
                    "is_active": payload.get("is_active", True),
                },
            )
            created = await row.fetchone()
            category_id = created["id"]
            break
        except pg_errors.UniqueViolation:
            continue
    if category_id is None:
        raise AppError(409, "CATEGORY_SLUG_FAILED", "Could not create category", "Retry.")
    created = await (
        await ctx.conn.execute("SELECT * FROM catalog_categories WHERE id = %s", (category_id,))
    ).fetchone()
    return dict(created) if created else {}


async def update_category(
    ctx: WorkspaceContext, category_id: uuid.UUID, payload: dict[str, Any]
) -> dict[str, Any]:
    ctx.require("catalog.write")
    values = {key: value for key, value in payload.items() if value is not None}
    check_text_fields(
        {"category_name": values.get("name"), "description": values.get("description")}
    )
    if "parent_id" in payload:
        values["parent_id"] = payload["parent_id"]
    if values:
        try:
            await _update(
                ctx.conn,
                "catalog_categories",
                values,
                key_column="id",
                key_value=category_id,
            )
        except pg_errors.RaiseException as exc:
            message = str(exc)
            code = message.splitlines()[0] if message else "CATEGORY_DEPTH_INVALID"
            raise AppError(422, code, "Category hierarchy invalid", "Check the 2-level limit.") from exc
    row = await (
        await ctx.conn.execute(
            "SELECT * FROM catalog_categories WHERE id = %s", (category_id,)
        )
    ).fetchone()
    if row is None:
        raise AppError(404, "CATEGORY_NOT_FOUND", "Category not found", "It may have been removed.")
    return dict(row)


async def delete_category(ctx: WorkspaceContext, category_id: uuid.UUID) -> dict[str, Any]:
    ctx.require("catalog.write")
    await ctx.conn.execute(
        "DELETE FROM catalog_categories WHERE id = %s", (category_id,)
    )
    return {"message": "Category deleted."}


async def _item_row(
    conn: AsyncConnection,
    item_id: uuid.UUID,
    *,
    for_update: bool = False,
    include_deleted: bool = False,
) -> dict[str, Any]:
    query = "SELECT * FROM catalog_items WHERE id = %s"
    if not include_deleted:
        query += " AND deleted_at IS NULL"
    if for_update:
        query += " FOR UPDATE"
    row = await (await conn.execute(query, (item_id,))).fetchone()
    if row is None:
        raise AppError(404, "ITEM_NOT_FOUND", "Item not found", "It may have been removed.")
    return dict(row)


async def _attach_media(
    conn: AsyncConnection, item_id: uuid.UUID, settings: Settings
) -> list[dict[str, Any]]:
    rows = await (
        await conn.execute(
            "SELECT id, media_key, og_thumb_key, alt_text, sort_order FROM catalog_item_media "
            "WHERE item_id = %s ORDER BY sort_order ASC, id ASC",
            (item_id,),
        )
    ).fetchall()
    base = settings.media_base_url
    return [
        {
            "id": row["id"],
            "media_key": row["media_key"],
            "og_thumb_key": row["og_thumb_key"],
            "og_thumb_url": f"{base}/{row['og_thumb_key'].lstrip('/')}"
            if row["og_thumb_key"]
            else None,
            "url": f"{base}/{row['media_key'].lstrip('/')}",
            "alt_text": row["alt_text"],
            "sort_order": row["sort_order"],
        }
        for row in rows
    ]


async def _attach_variants(
    conn: AsyncConnection, item_id: uuid.UUID, permissions: frozenset[str]
) -> list[dict[str, Any]]:
    rows = await (
        await conn.execute(
            "SELECT * FROM catalog_item_variants WHERE item_id = %s "
            "ORDER BY sort_order ASC, label ASC",
            (item_id,),
        )
    ).fetchall()
    return [redact_variant_for_role(dict(row), permissions) for row in rows]


async def _attach_modifier_groups(
    conn: AsyncConnection, item_id: uuid.UUID
) -> list[dict[str, Any]]:
    groups = await (
        await conn.execute(
            """
            SELECT g.*, im.sort_order AS link_sort
            FROM catalog_item_modifier_groups im
            JOIN catalog_modifier_groups g ON g.id = im.group_id
            WHERE im.item_id = %s
            ORDER BY im.sort_order ASC, g.name ASC
            """,
            (item_id,),
        )
    ).fetchall()
    result: list[dict[str, Any]] = []
    for group in groups:
        options = await (
            await conn.execute(
                "SELECT * FROM catalog_modifier_options WHERE group_id = %s "
                "ORDER BY sort_order ASC, label ASC",
                (group["id"],),
            )
        ).fetchall()
        item = dict(group)
        item.pop("link_sort", None)
        item["options"] = [dict(option) for option in options]
        result.append(item)
    return result


async def item_detail(
    ctx: WorkspaceContext, item_id: uuid.UUID, settings: Settings
) -> dict[str, Any]:
    row = await _item_row(ctx.conn, item_id)
    item = redact_item_for_role(row, ctx.permissions)
    item["media"] = await _attach_media(ctx.conn, item_id, settings)
    item["variants"] = await _attach_variants(ctx.conn, item_id, ctx.permissions)
    item["modifier_groups"] = await _attach_modifier_groups(ctx.conn, item_id)
    return item


async def list_items(
    ctx: WorkspaceContext,
    settings: Settings,
    *,
    q: str | None,
    category_id: uuid.UUID | None,
    visibility: str | None,
    limit: int,
    offset: int,
) -> dict[str, Any]:
    clauses = ["i.merchant_id = %s", "i.deleted_at IS NULL"]
    params: list[Any] = [ctx.merchant_id]
    if q:
        clauses.append("(i.name ILIKE %s OR i.description ILIKE %s)")
        params.extend([f"%{q}%", f"%{q}%"])
    if category_id:
        clauses.append("i.category_id = %s")
        params.append(category_id)
    if visibility:
        clauses.append("i.visibility = %s")
        params.append(visibility)
    where = " AND ".join(clauses)
    rows = await (
        await ctx.conn.execute(
            sql.SQL(
                "SELECT i.*, "
                "(SELECT id FROM catalog_item_media m WHERE m.item_id = i.id "
                " ORDER BY sort_order ASC, id ASC LIMIT 1) AS primary_media_id, "
                "(SELECT count(*) FROM catalog_item_variants v "
                " WHERE v.item_id = i.id AND v.is_active) AS variant_count, "
                "(SELECT count(*) FROM catalog_item_variants v "
                " WHERE v.item_id = i.id AND v.is_active "
                " AND COALESCE(v.stock_qty, 0) > 0) AS variant_in_stock, "
                "(SELECT min(v.price_paise) FROM catalog_item_variants v "
                " WHERE v.item_id = i.id AND v.is_active "
                " AND v.price_paise IS NOT NULL) AS min_variant_price_paise, "
                "(SELECT count(*) FROM catalog_item_modifier_groups mg "
                " WHERE mg.item_id = i.id) AS modifier_group_count "
                "FROM catalog_items i WHERE "
            )
            + sql.SQL(where)
            + sql.SQL(" ORDER BY i.sort_order ASC, i.created_at DESC LIMIT %s OFFSET %s"),
            [*params, limit, offset],
        )
    ).fetchall()
    total = await (
        await ctx.conn.execute(
            sql.SQL("SELECT count(*) AS c FROM catalog_items i WHERE ") + sql.SQL(where),
            params,
        )
    ).fetchone()
    media_rows = await (
        await ctx.conn.execute(
            "SELECT id, item_id, media_key FROM catalog_item_media WHERE item_id = ANY(%s)",
            ([row["id"] for row in rows],),
        )
    ).fetchall() if rows else []
    media_map = {row["id"]: row["media_key"] for row in media_rows}
    base = settings.media_base_url
    items = []
    for row in rows:
        item = redact_item_for_role(dict(row), ctx.permissions)
        key = item.pop("primary_media_id", None)
        item["primary_media_url"] = f"{base}/{media_map[key].lstrip('/')}" if key in media_map else None
        items.append(item)
    return {"items": items, "total": int(total["c"] if total else 0)}


async def create_item(
    ctx: WorkspaceContext, settings: Settings, payload: dict[str, Any]
) -> dict[str, Any]:
    ctx.require("catalog.write")
    if payload.get("cost_price_paise") is not None:
        ctx.require("catalog.cost_price.write")
    _apply_billing(payload)
    if payload.get("visibility", "public") != "public":
        payload["is_featured"] = False
    _check_item_content(payload)
    _validate_item_payload(payload)
    if payload.get("timing_mode") == "exact_slot":
        _require_appointments(ctx)
    if payload.get("resource_id") is not None:
        await _require_active_resource(ctx.conn, ctx.merchant_id, payload["resource_id"])

    if payload.get("is_featured"):
        await _check_featured_cap(ctx.conn, ctx.merchant_id, exclude_item_id=None)

    active_count = await (
        await ctx.conn.execute(
            "SELECT count(*) AS c FROM catalog_items "
            "WHERE visibility <> 'archived' AND deleted_at IS NULL"
        )
    ).fetchone()
    check_item_cap(ctx.entitlements, int(active_count["c"] if active_count else 0))
    if ctx.entitlements.is_micro_free and (
        payload.get("variant_options") or payload.get("modifier_group_ids")
    ):
        require_feature(ctx.entitlements, "new_catalog_structure")

    variants = payload.pop("variants", []) or []
    media = payload.pop("media", []) or []
    modifier_group_ids = payload.pop("modifier_group_ids", []) or []
    variant_options = payload.get("variant_options") or []
    _validate_variants(variant_options, variants)
    image_cap = ctx.entitlements.limits.get("max_images_per_item")
    if image_cap is not None and len(media) > int(image_cap):
        raise AppError(
            402,
            "PLAN_LIMIT_REACHED",
            "Image limit reached",
            "This plan supports fewer images per item.",
            extra={"limit": "max_images_per_item"},
        )

    explicit_slug = payload.pop("slug", None)
    slug = await _unique_item_slug(ctx.conn, ctx.merchant_id, payload["name"], explicit_slug)
    values = {
        "merchant_id": ctx.merchant_id,
        "slug": slug,
        **{key: value for key, value in payload.items() if key in _ITEM_COLUMNS},
    }
    if values.get("timing_mode") == "exact_slot" and values.get("resource_id") is None:
        resource = await ensure_default_resource(ctx.conn, ctx.merchant_id)
        values["resource_id"] = resource["id"]
    row = await (await _insert(ctx.conn, "catalog_items", values)).fetchone()
    item_id = row["id"]

    for index, media_item in enumerate(media):
        await ctx.conn.execute(
            """
            INSERT INTO catalog_item_media
                (merchant_id, item_id, media_key, og_thumb_key, alt_text, sort_order, size_bytes)
            VALUES (%s, %s, %s, %s, %s, %s, %s)
            """,
            (
                ctx.merchant_id,
                item_id,
                media_item["media_key"],
                media_item.get("og_thumb_key"),
                media_item.get("alt_text"),
                media_item.get("sort_order", index),
                await _media_size(ctx.conn, ctx.merchant_id, media_item["media_key"]),
            ),
        )
    await _refresh_storage(ctx)
    for variant in variants:
        await _insert_variant(ctx.conn, ctx.merchant_id, item_id, variant, variant_options)
    for index, group_id in enumerate(modifier_group_ids):
        await ctx.conn.execute(
            """
            INSERT INTO catalog_item_modifier_groups (merchant_id, item_id, group_id, sort_order)
            VALUES (%s, %s, %s, %s)
            """,
            (ctx.merchant_id, item_id, group_id, index),
        )
    return await item_detail(ctx, item_id, settings)


async def _insert_variant(
    conn: AsyncConnection,
    merchant_id: uuid.UUID,
    item_id: uuid.UUID,
    variant: dict[str, Any],
    axes: list[dict[str, Any]],
) -> None:
    values = {
        "merchant_id": merchant_id,
        "item_id": item_id,
        **{key: value for key, value in variant.items() if key in _VARIANT_COLUMNS},
    }
    if not values.get("label"):
        values["label"] = _variant_label(variant, axes)
    await _insert(conn, "catalog_item_variants", values)


async def update_item(
    ctx: WorkspaceContext, settings: Settings, item_id: uuid.UUID, payload: dict[str, Any]
) -> dict[str, Any]:
    ctx.require("catalog.write")
    if payload.get("cost_price_paise") is not None:
        ctx.require("catalog.cost_price.write")
    existing = await _item_row(ctx.conn, item_id, for_update=True)
    _apply_billing(payload)
    variants = payload.pop("variants", None)
    media = payload.pop("media", None)
    modifier_group_ids = payload.pop("modifier_group_ids", None)
    merged = {
        **existing,
        **{
            key: value
            for key, value in payload.items()
            if value is not None or key in _ITEM_CLEARABLE
        },
    }
    _check_item_content(merged, variants=variants, media=media)
    _validate_item_payload(merged)
    if merged.get("timing_mode") == "exact_slot" and merged.get("visibility") != "archived":
        # Covers editing an item into a slot item and unarchiving one via
        # visibility: both need appointments on.
        _require_appointments(ctx)
    if payload.get("resource_id") is not None:
        await _require_active_resource(ctx.conn, ctx.merchant_id, payload["resource_id"])
    if merged.get("is_featured") and not existing.get("is_featured"):
        await _check_featured_cap(ctx.conn, ctx.merchant_id, exclude_item_id=item_id)
    if variants is not None:
        _validate_variants(merged.get("variant_options") or [], variants)
        for variant in variants:
            if variant.get("cost_price_paise") is not None:
                ctx.require("catalog.cost_price.write")
    values = {
        key: value
        for key, value in payload.items()
        if key in _ITEM_COLUMNS and (value is not None or key in _ITEM_CLEARABLE)
    }
    if merged.get("visibility") != "public":
        if payload.get("is_featured"):
            raise AppError(
                422,
                "ITEM_NOT_PUBLIC_CANNOT_BE_FEATURED",
                "Only public items can be highlighted",
                "Make the item public first, then pin it.",
            )
        # Internal or archived items are never highlights.
        values["is_featured"] = False
    if (
        merged.get("timing_mode") == "exact_slot"
        and merged.get("resource_id") is None
        and values.get("resource_id") is None
    ):
        resource = await ensure_default_resource(ctx.conn, ctx.merchant_id)
        values["resource_id"] = resource["id"]
    if values:
        try:
            await _update(
                ctx.conn, "catalog_items", values, key_column="id", key_value=item_id
            )
        except pg_errors.CheckViolation as exc:
            raise AppError(422, "ITEM_CONSTRAINT_VIOLATION", "Invalid item", str(exc.diag.message_primary)) from exc
        # Keep archive bookkeeping consistent when visibility is changed
        # through the generic PATCH instead of the archive/restore endpoints.
        new_visibility = values.get("visibility")
        if new_visibility and new_visibility != existing["visibility"]:
            if new_visibility == "archived":
                await ctx.conn.execute(
                    "UPDATE catalog_items SET archived_at = now(), "
                    "archived_from_visibility = %s WHERE id = %s",
                    (existing["visibility"], item_id),
                )
            else:
                await ctx.conn.execute(
                    "UPDATE catalog_items SET archived_at = NULL, "
                    "archived_from_visibility = NULL WHERE id = %s",
                    (item_id,),
                )
    if variants is not None:
        await replace_variants(ctx, settings, item_id, variants)
    if media is not None:
        await _replace_media(ctx, item_id, media)
    if modifier_group_ids is not None:
        await _replace_modifier_groups(ctx, item_id, modifier_group_ids)
    return await item_detail(ctx, item_id, settings)


def _check_image_cap(ctx: WorkspaceContext, count: int) -> None:
    cap = ctx.entitlements.limits.get("max_images_per_item")
    if cap is not None and count > int(cap):
        raise AppError(
            402,
            "PLAN_LIMIT_REACHED",
            "Image limit reached",
            "This plan supports fewer images per item.",
            extra={"limit": "max_images_per_item"},
        )


async def _media_size(
    conn: AsyncConnection, merchant_id: uuid.UUID, media_key: str
) -> int:
    """Consume a staged upload's exact byte count (0 when unknown)."""
    row = await (
        await conn.execute(
            "DELETE FROM catalog_media_uploads "
            "WHERE media_key = %s AND merchant_id = %s RETURNING size_bytes",
            (media_key, merchant_id),
        )
    ).fetchone()
    return int(row["size_bytes"]) if row else 0


async def _refresh_storage(ctx: WorkspaceContext) -> None:
    await ctx.conn.execute("SELECT app.refresh_storage_usage(%s)", (ctx.merchant_id,))


async def _replace_media(
    ctx: WorkspaceContext, item_id: uuid.UUID, media: list[dict[str, Any]]
) -> None:
    await _item_row(ctx.conn, item_id, for_update=True)
    if ctx.entitlements.is_micro_free and media:
        require_feature(ctx.entitlements, "new_media")
    _check_image_cap(ctx, len(media))
    # Variant media references are ON DELETE SET NULL (media_id), so variants
    # fall back to the item's primary photo instead of breaking.
    await ctx.conn.execute("DELETE FROM catalog_item_media WHERE item_id = %s", (item_id,))
    for index, media_item in enumerate(media):
        await ctx.conn.execute(
            """
            INSERT INTO catalog_item_media
                (merchant_id, item_id, media_key, og_thumb_key, alt_text, sort_order, size_bytes)
            VALUES (%s, %s, %s, %s, %s, %s, %s)
            """,
            (
                ctx.merchant_id,
                item_id,
                media_item["media_key"],
                media_item.get("og_thumb_key"),
                media_item.get("alt_text"),
                media_item.get("sort_order", index),
                await _media_size(ctx.conn, ctx.merchant_id, media_item["media_key"]),
            ),
        )
    await _refresh_storage(ctx)


async def _replace_modifier_groups(
    ctx: WorkspaceContext, item_id: uuid.UUID, group_ids: list[uuid.UUID]
) -> None:
    await _item_row(ctx.conn, item_id, for_update=True)
    if ctx.entitlements.is_micro_free and group_ids:
        require_feature(ctx.entitlements, "new_catalog_structure")
    await ctx.conn.execute(
        "DELETE FROM catalog_item_modifier_groups WHERE item_id = %s", (item_id,)
    )
    for index, group_id in enumerate(group_ids):
        await ctx.conn.execute(
            """
            INSERT INTO catalog_item_modifier_groups (merchant_id, item_id, group_id, sort_order)
            VALUES (%s, %s, %s, %s)
            """,
            (ctx.merchant_id, item_id, group_id, index),
        )


async def archive_item(ctx: WorkspaceContext, item_id: uuid.UUID) -> dict[str, Any]:
    """Hide an item from the shop without touching its stock or history."""
    ctx.require("catalog.write")
    item = await _item_row(ctx.conn, item_id, for_update=True)
    if item["visibility"] == "archived":
        return {
            "message": "Item is already archived.",
            "id": str(item_id),
            "visibility": "archived",
        }
    await ctx.conn.execute(
        """
        UPDATE catalog_items
           SET visibility = 'archived',
               is_featured = false,
               archived_at = now(),
               archived_from_visibility = %s
         WHERE id = %s
        """,
        (item["visibility"], item_id),
    )
    return {
        "message": "Item archived.",
        "id": str(item_id),
        "visibility": "archived",
        # Stock stays on the item; surfacing it lets the UI say so.
        "stock_qty": item["stock_qty"],
    }


async def restore_item(ctx: WorkspaceContext, item_id: uuid.UUID) -> dict[str, Any]:
    """Bring an archived item back to the visibility it had before."""
    ctx.require("catalog.write")
    item = await _item_row(ctx.conn, item_id, for_update=True)
    if item["visibility"] != "archived":
        return {
            "message": "Item is not archived.",
            "id": str(item_id),
            "visibility": item["visibility"],
        }
    if item.get("timing_mode") == "exact_slot":
        _require_appointments(ctx)
    target = item["archived_from_visibility"] or "internal"
    await ctx.conn.execute(
        """
        UPDATE catalog_items
           SET visibility = %s,
               archived_at = NULL,
               archived_from_visibility = NULL
         WHERE id = %s
        """,
        (target, item_id),
    )
    return {"message": "Item restored.", "id": str(item_id), "visibility": target}


async def delete_item(ctx: WorkspaceContext, item_id: uuid.UUID) -> dict[str, Any]:
    """Soft delete: tombstone the item but keep its ledger and order links.

    Variants, stock movements and references from orders, bookings and
    recurring plans stay intact, so history and stock audits remain readable.
    """
    ctx.require("catalog.write")
    item = await _item_row(ctx.conn, item_id, for_update=True)
    await ctx.conn.execute(
        """
        UPDATE catalog_items
           SET deleted_at = now(),
               is_featured = false,
               visibility = 'archived',
               archived_at = COALESCE(archived_at, now())
         WHERE id = %s
        """,
        (item_id,),
    )
    return {
        "message": "Item deleted.",
        "id": str(item_id),
        "stock_qty": item["stock_qty"],
    }


async def replace_variants(
    ctx: WorkspaceContext,
    settings: Settings,
    item_id: uuid.UUID,
    variants: list[dict[str, Any]],
) -> dict[str, Any]:
    ctx.require("catalog.write")
    item = await _item_row(ctx.conn, item_id, for_update=True)
    axes = item.get("variant_options") or []
    _validate_variants(axes, variants)
    check_text_fields({"variants": variants})

    existing = await (
        await ctx.conn.execute(
            "SELECT id, option1, option2, option3 FROM catalog_item_variants WHERE item_id = %s",
            (item_id,),
        )
    ).fetchall()
    existing_keys = {
        (row["option1"], row["option2"], row["option3"]): row["id"] for row in existing
    }
    new_keys = {
        (variant.get("option1"), variant.get("option2"), variant.get("option3"))
        for variant in variants
    }
    if ctx.entitlements.is_micro_free and (new_keys - set(existing_keys)):
        require_feature(ctx.entitlements, "new_catalog_structure")

    kept_ids: list[uuid.UUID] = []
    for variant in variants:
        key = (variant.get("option1"), variant.get("option2"), variant.get("option3"))
        values = {
            key_name: value
            for key_name, value in variant.items()
            if key_name in _VARIANT_COLUMNS and key_name != "id"
        }
        if not values.get("label"):
            values["label"] = _variant_label(variant, axes)
        if key in existing_keys:
            await _update(
                ctx.conn,
                "catalog_item_variants",
                values,
                key_column="id",
                key_value=existing_keys[key],
            )
            kept_ids.append(existing_keys[key])
        else:
            row = await (
                await _insert(
                    ctx.conn,
                    "catalog_item_variants",
                    {
                        "merchant_id": ctx.merchant_id,
                        "item_id": item_id,
                        **values,
                    },
                )
            ).fetchone()
            kept_ids.append(row["id"])
    if kept_ids:
        await ctx.conn.execute(
            "UPDATE catalog_item_variants SET is_active = false "
            "WHERE item_id = %s AND NOT (id = ANY(%s))",
            (item_id, kept_ids),
        )
    else:
        await ctx.conn.execute(
            "UPDATE catalog_item_variants SET is_active = false WHERE item_id = %s",
            (item_id,),
        )
    return await item_detail(ctx, item_id, settings)


async def add_media(
    ctx: WorkspaceContext, settings: Settings, item_id: uuid.UUID, payload: dict[str, Any]
) -> dict[str, Any]:
    ctx.require("catalog.write")
    await _item_row(ctx.conn, item_id)
    check_text_fields({"media_alt_text": payload.get("alt_text")})
    if ctx.entitlements.is_micro_free:
        require_feature(ctx.entitlements, "new_media")
    count = await (
        await ctx.conn.execute(
            "SELECT count(*) AS c FROM catalog_item_media WHERE item_id = %s", (item_id,)
        )
    ).fetchone()
    image_cap = ctx.entitlements.limits.get("max_images_per_item")
    if image_cap is not None and int(count["c"] if count else 0) >= int(image_cap):
        raise AppError(
            402,
            "PLAN_LIMIT_REACHED",
            "Image limit reached",
            "This plan supports fewer images per item.",
            extra={"limit": "max_images_per_item"},
        )
    await ctx.conn.execute(
        """
        INSERT INTO catalog_item_media
            (merchant_id, item_id, media_key, og_thumb_key, alt_text, sort_order, size_bytes)
        VALUES (%s, %s, %s, %s, %s, %s, %s)
        """,
        (
            ctx.merchant_id,
            item_id,
            payload["media_key"],
            payload.get("og_thumb_key"),
            payload.get("alt_text"),
            payload.get("sort_order", 0),
            await _media_size(ctx.conn, ctx.merchant_id, payload["media_key"]),
        ),
    )
    await _refresh_storage(ctx)
    return await item_detail(ctx, item_id, settings)


async def delete_media(
    ctx: WorkspaceContext, settings: Settings, item_id: uuid.UUID, media_id: uuid.UUID
) -> dict[str, Any]:
    ctx.require("catalog.write")
    await ctx.conn.execute(
        "DELETE FROM catalog_item_media WHERE item_id = %s AND id = %s", (item_id, media_id)
    )
    await _refresh_storage(ctx)
    return await item_detail(ctx, item_id, settings)


async def adjust_stock(
    ctx: WorkspaceContext, item_id: uuid.UUID, payload: dict[str, Any]
) -> dict[str, Any]:
    delta = int(payload["delta_qty"])
    if delta > 0:
        ctx.require("catalog.stock.restock")
    else:
        ctx.require("catalog.stock.writeoff")

    item = await _item_row(ctx.conn, item_id, for_update=True)
    if not item["track_inventory"]:
        raise AppError(422, "STOCK_NOT_TRACKED", "Stock not tracked", "Enable stock on the item.")

    variant_id = payload.get("variant_id")
    if variant_id:
        row = await (
            await ctx.conn.execute(
                """
                UPDATE catalog_item_variants
                   SET stock_qty = COALESCE(stock_qty, 0) + %s
                 WHERE id = %s AND item_id = %s
                RETURNING old.stock_qty AS old_stock, new.stock_qty AS new_stock
                """,
                (delta, variant_id, item_id),
            )
        ).fetchone()
        if row is None:
            raise AppError(404, "VARIANT_NOT_FOUND", "Variant not found", "Check the variant.")
        balance = int(row["new_stock"] if row["new_stock"] is not None else 0)
    else:
        existing_variants = await (
            await ctx.conn.execute(
                "SELECT count(*) AS c FROM catalog_item_variants WHERE item_id = %s AND is_active = true",
                (item_id,),
            )
        ).fetchone()
        if existing_variants and int(existing_variants["c"]) > 0:
            raise AppError(
                422, "VARIANT_REQUIRED", "Choose a variant", "This item is stocked per variant."
            )
        row = await (
            await ctx.conn.execute(
                """
                UPDATE catalog_items
                   SET stock_qty = COALESCE(stock_qty, 0) + %s
                 WHERE id = %s
                RETURNING old.stock_qty AS old_stock, new.stock_qty AS new_stock
                """,
                (delta, item_id),
            )
        ).fetchone()
        balance = int(row["new_stock"] if row and row["new_stock"] is not None else 0)

    await ctx.conn.execute(
        """
        INSERT INTO catalog_stock_movements
            (merchant_id, item_id, variant_id, delta_qty, balance_after, reason, note, created_by)
        VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
        """,
        (
            ctx.merchant_id,
            item_id,
            variant_id,
            delta,
            balance,
            payload.get("reason", "manual_adjustment"),
            payload.get("note"),
            ctx.user.user_id,
        ),
    )
    return {
        "item_id": item_id,
        "variant_id": variant_id,
        "delta_qty": delta,
        "balance_after": balance,
        "is_out_of_stock": balance <= 0,
    }


async def list_blocked_times(ctx: WorkspaceContext) -> list[dict[str, Any]]:
    rows = await (
        await ctx.conn.execute(
            "SELECT * FROM merchant_blocked_times ORDER BY starts_at ASC"
        )
    ).fetchall()
    return [dict(row) for row in rows]


async def create_blocked_time(
    ctx: WorkspaceContext, payload: dict[str, Any]
) -> dict[str, Any]:
    ctx.require("schedule.blocked_times.write")
    row = await (
        await _insert(
            ctx.conn,
            "merchant_blocked_times",
            {
                "merchant_id": ctx.merchant_id,
                "starts_at": payload["starts_at"],
                "ends_at": payload["ends_at"],
                "reason": payload.get("reason"),
                "created_by": ctx.user.user_id,
            },
            returning="id",
        )
    ).fetchone()
    created = await (
        await ctx.conn.execute(
            "SELECT * FROM merchant_blocked_times WHERE id = %s", (row["id"],)
        )
    ).fetchone()
    return dict(created) if created else {}


async def delete_blocked_time(ctx: WorkspaceContext, blocked_id: uuid.UUID) -> dict[str, Any]:
    ctx.require("schedule.blocked_times.write")
    await ctx.conn.execute(
        "DELETE FROM merchant_blocked_times WHERE id = %s", (blocked_id,)
    )
    return {"message": "Blocked time removed."}


async def available_slots(
    ctx: WorkspaceContext,
    item_id: uuid.UUID,
    *,
    variant_id: uuid.UUID | None = None,
    modifier_ids: list[uuid.UUID] | None = None,
    qty: int = 1,
    start_date,
    days: int,
) -> dict[str, Any]:
    item = await _item_row(ctx.conn, item_id)
    if item["timing_mode"] != "exact_slot":
        return {"item_id": item_id, "slots": []}
    storefront = await (
        await ctx.conn.execute(
            "SELECT * FROM merchant_storefronts WHERE merchant_id = %s",
            (ctx.merchant_id,),
        )
    ).fetchone()
    return await public_item_slots(
        ctx.conn,
        merchant_id=ctx.merchant_id,
        item=item,
        storefront=dict(storefront) if storefront else {},
        timezone=ctx.merchant["timezone"],
        variant_id=variant_id,
        modifier_ids=modifier_ids,
        qty=qty,
        start_date=start_date,
        days=days,
    )


async def list_modifier_groups(ctx: WorkspaceContext) -> list[dict[str, Any]]:
    groups = await (
        await ctx.conn.execute(
            "SELECT * FROM catalog_modifier_groups ORDER BY name ASC"
        )
    ).fetchall()
    result = []
    for group in groups:
        options = await (
            await ctx.conn.execute(
                "SELECT * FROM catalog_modifier_options WHERE group_id = %s ORDER BY sort_order, label",
                (group["id"],),
            )
        ).fetchall()
        item = dict(group)
        can_see_cost = "catalog.cost_price.write" in ctx.permissions
        item["options"] = [
            {
                key: value
                for key, value in dict(option).items()
                if can_see_cost or key != "cost_price_paise"
            }
            for option in options
        ]
        result.append(item)
    return result


async def create_modifier_group(
    ctx: WorkspaceContext, payload: dict[str, Any]
) -> dict[str, Any]:
    ctx.require("catalog.write")
    if ctx.entitlements.is_micro_free:
        require_feature(ctx.entitlements, "new_catalog_structure")
    options = payload.pop("options", []) or []
    row = await (
        await _insert(
            ctx.conn,
            "catalog_modifier_groups",
            {"merchant_id": ctx.merchant_id, **payload},
        )
    ).fetchone()
    for index, option in enumerate(options):
        await _insert(
            ctx.conn,
            "catalog_modifier_options",
            {
                "merchant_id": ctx.merchant_id,
                "group_id": row["id"],
                "label": option["label"],
                "price_delta_paise": option.get("price_delta_paise", 0),
                "is_active": option.get("is_active", True),
                "sort_order": option.get("sort_order", index),
                "tax_rate_bps": option.get("tax_rate_bps"),
                "hsn_sac_code": option.get("hsn_sac_code"),
                "cost_price_paise": option.get("cost_price_paise"),
                "track_inventory": option.get("track_inventory", False),
                "stock_qty": option.get("stock_qty"),
                "low_stock_threshold": option.get("low_stock_threshold"),
            },
        )
    groups = await list_modifier_groups(ctx)
    return next(group for group in groups if group["id"] == row["id"])


async def update_modifier_group(
    ctx: WorkspaceContext, group_id: uuid.UUID, payload: dict[str, Any]
) -> dict[str, Any]:
    ctx.require("catalog.write")
    existing = await (
        await ctx.conn.execute(
            "SELECT id FROM catalog_modifier_groups WHERE id = %s", (group_id,)
        )
    ).fetchone()
    if existing is None:
        raise AppError(404, "MODIFIER_GROUP_NOT_FOUND", "Extras group not found", "Check the id.")
    options = payload.pop("options", None)
    values = {key: value for key, value in payload.items() if value is not None}
    if values:
        await _update(
            ctx.conn,
            "catalog_modifier_groups",
            values,
            key_column="id",
            key_value=group_id,
        )
    if options is not None:
        await ctx.conn.execute(
            "DELETE FROM catalog_modifier_options WHERE group_id = %s", (group_id,)
        )
        for index, option in enumerate(options):
            await _insert(
                ctx.conn,
                "catalog_modifier_options",
                {
                    "merchant_id": ctx.merchant_id,
                    "group_id": group_id,
                    "label": option["label"],
                    "price_delta_paise": option.get("price_delta_paise", 0),
                    "is_active": option.get("is_active", True),
                    "sort_order": option.get("sort_order", index),
                    "tax_rate_bps": option.get("tax_rate_bps"),
                    "hsn_sac_code": option.get("hsn_sac_code"),
                    "cost_price_paise": option.get("cost_price_paise"),
                "track_inventory": option.get("track_inventory", False),
                    "stock_qty": option.get("stock_qty"),
                    "low_stock_threshold": option.get("low_stock_threshold"),
                },
            )
    groups = await list_modifier_groups(ctx)
    for group in groups:
        if group["id"] == group_id:
            return group
    raise AppError(404, "MODIFIER_GROUP_NOT_FOUND", "Extras group not found", "Check the id.")


async def delete_modifier_group(ctx: WorkspaceContext, group_id: uuid.UUID) -> dict[str, Any]:
    ctx.require("catalog.write")
    await ctx.conn.execute("DELETE FROM catalog_modifier_groups WHERE id = %s", (group_id,))
    return {"message": "Extras group deleted."}


# ---------------------------------------------------------------------------
# Public storefront catalog.
# ---------------------------------------------------------------------------
def _availability_badge(item: dict[str, Any]) -> str:
    if item.get("is_out_of_stock"):
        return "out_of_stock"
    if not item.get("track_inventory"):
        return "available"
    stock = item.get("stock_qty")
    if stock is not None and int(stock) <= 0:
        return "out_of_stock"
    threshold = item.get("low_stock_threshold")
    if stock is not None and threshold is not None and int(stock) <= int(threshold):
        return "low_stock"
    return "available"


def _effective_availability(
    item: dict[str, Any], variants: list[dict[str, Any]]
) -> str:
    """Option stock wins when an item has variants; the manual flag overrides."""
    if item.get("is_out_of_stock"):
        return "out_of_stock"
    active = [variant for variant in variants if variant.get("is_active", True)]
    if not active:
        return _availability_badge(item)
    badges = [variant.get("availability_badge", "available") for variant in active]
    if all(badge == "out_of_stock" for badge in badges):
        return "out_of_stock"
    if any(badge != "available" for badge in badges):
        return "low_stock"
    return "available"


def _public_item_base(item: dict[str, Any], settings: Settings) -> dict[str, Any]:
    return {
        "id": item["id"],
        "slug": item["slug"],
        "category_id": item["category_id"],
        "name": item["name"],
        "description": item["description"],
        "highlights": item.get("highlights") or [],
        "customer_note_prompt": item.get("customer_note_prompt"),
        "tags": item.get("tags") or [],
        "is_featured": item["is_featured"],
        "sort_order": item["sort_order"],
        "fulfillment_type": item["fulfillment_type"],
        "pricing_mode": item["pricing_mode"],
        "recurring_interval": item["recurring_interval"],
        "timing_mode": item["timing_mode"],
        "base_price_paise": item.get("base_price_paise"),
        "compare_at_price_paise": item.get("compare_at_price_paise"),
        "unit_label": item.get("unit_label"),
        "min_order_qty": float(item["min_order_qty"]) if item.get("min_order_qty") is not None else 1.0,
        "max_order_qty": float(item["max_order_qty"]) if item.get("max_order_qty") is not None else None,
        "qty_step": float(item["qty_step"]) if item.get("qty_step") is not None else 1.0,
        "availability_badge": _availability_badge(item),
        "track_inventory": bool(item.get("track_inventory")),
        "is_out_of_stock": bool(item.get("is_out_of_stock")),
        "duration_mins": item.get("duration_mins"),
        "schedule_label": item.get("schedule_label"),
        "lead_time_mins": item.get("lead_time_mins"),
        "max_advance_days": item.get("max_advance_days"),
        "max_qty_per_order": item.get("max_qty_per_order"),
    }


async def public_catalog(pool: Any, merchant_id: uuid.UUID, settings: Settings) -> dict[str, Any]:
    async with public_storefront_transaction(pool, merchant_id=merchant_id) as conn:
        merchant = await (
            await conn.execute(
                "SELECT id, slug, display_name, currency, timezone, feature_flags FROM merchants WHERE id = %s",
                (merchant_id,),
            )
        ).fetchone()
        storefront = await (
            await conn.execute(
                "SELECT * FROM merchant_storefronts WHERE merchant_id = %s", (merchant_id,)
            )
        ).fetchone()
        # A closed shop (is_live=false) stays browsable with a closed notice;
        # only a missing shop/merchant 404s. Ordering is gated at submission.
        if merchant is None or storefront is None:
            raise AppError(404, "STOREFRONT_NOT_FOUND", "Shop not found", "Check the link.")

        categories = await (
            await conn.execute(
                "SELECT * FROM catalog_categories WHERE is_active = true "
                "ORDER BY sort_order ASC, name ASC"
            )
        ).fetchall()
        items = await (
            await conn.execute(
                "SELECT * FROM catalog_items WHERE visibility = 'public' "
                "AND deleted_at IS NULL "
                "AND NOT app.catalog_item_is_blocked(id) "
                "ORDER BY is_featured DESC, sort_order ASC, created_at DESC"
            )
        ).fetchall()
        # Sold-out items stay listed unless the merchant chose to hide them.
        items = [
            row
            for row in items
            if row["show_when_out_of_stock"]
            or _availability_badge(row) != "out_of_stock"
        ]
        item_ids = [row["id"] for row in items]
        media_rows = await (
            await conn.execute(
                "SELECT * FROM catalog_item_media WHERE item_id = ANY(%s) "
                "ORDER BY sort_order ASC, id ASC",
                (item_ids,),
            )
        ).fetchall() if item_ids else []
        variant_rows = await (
            await conn.execute(
                "SELECT * FROM catalog_item_variants WHERE item_id = ANY(%s) AND is_active = true "
                "ORDER BY sort_order ASC, label ASC",
                (item_ids,),
            )
        ).fetchall() if item_ids else []
        group_rows = await (
            await conn.execute(
                """
                SELECT im.item_id, g.*
                FROM catalog_item_modifier_groups im
                JOIN catalog_modifier_groups g ON g.id = im.group_id
                WHERE im.item_id = ANY(%s) AND g.is_active = true
                ORDER BY im.sort_order ASC
                """,
                (item_ids,),
            )
        ).fetchall() if item_ids else []
        option_rows = await (
            await conn.execute(
                "SELECT * FROM catalog_modifier_options WHERE group_id = ANY(%s) AND is_active = true "
                "ORDER BY sort_order ASC, label ASC",
                ([row["id"] for row in group_rows],),
            )
        ).fetchall() if group_rows else []

    base = settings.media_base_url
    media_by_item: dict[uuid.UUID, list[dict[str, Any]]] = {}
    for row in media_rows:
        media_by_item.setdefault(row["item_id"], []).append(
            {
                "id": row["id"],
                "url": f"{base}/{row['media_key'].lstrip('/')}",
                "alt_text": row["alt_text"],
                "sort_order": row["sort_order"],
                "og_thumb_url": f"{base}/{row['og_thumb_key'].lstrip('/')}"
                if row.get("og_thumb_key")
                else None,
            }
        )
    variants_by_item: dict[uuid.UUID, list[dict[str, Any]]] = {}
    for row in variant_rows:
        variants_by_item.setdefault(row["item_id"], []).append(
            {
                "id": row["id"],
                "label": row["label"],
                "option1": row["option1"],
                "option2": row["option2"],
                "option3": row["option3"],
                "price_paise": row["price_paise"],
                "compare_at_price_paise": row["compare_at_price_paise"],
                "duration_mins": row["duration_mins"],
                "recurring_interval": row["recurring_interval"],
                "availability_badge": _availability_badge(
                    {
                        "is_out_of_stock": row["is_out_of_stock"],
                        "track_inventory": True,
                        "stock_qty": row["stock_qty"],
                        "low_stock_threshold": row["low_stock_threshold"],
                    }
                ),
                "media_id": row["media_id"],
                "is_active": row["is_active"],
            }
        )
    options_by_group: dict[uuid.UUID, list[dict[str, Any]]] = {}
    for row in option_rows:
        options_by_group.setdefault(row["group_id"], []).append(
            {
                "id": row["id"],
                "label": row["label"],
                "price_delta_paise": row["price_delta_paise"],
                "sort_order": row["sort_order"],
                "track_inventory": row["track_inventory"],
                "stock_qty": row["stock_qty"],
            }
        )
    groups_by_item: dict[uuid.UUID, list[dict[str, Any]]] = {}
    for row in group_rows:
        group = {
            "id": row["id"],
            "name": row["name"],
            "selection_type": row["selection_type"],
            "is_required": row["is_required"],
            "min_select": row["min_select"],
            "max_select": row["max_select"],
            "options": options_by_group.get(row["id"], []),
        }
        # A question with no live choices is not shown (and not required).
        if options_by_group.get(row["id"]):
            groups_by_item.setdefault(row["item_id"], []).append(group)

    # Two-level tree with auto-hidden empty categories.
    category_rows = {
        row["id"]: {
            "id": row["id"],
            "parent_id": row["parent_id"],
            "name": row["name"],
            "slug": row["slug"],
            "description": row["description"],
            "sort_order": row["sort_order"],
            "children": [],
            "items": [],
        }
        for row in categories
    }
    item_payloads: list[dict[str, Any]] = []
    for row in items:
        item = _public_item_base(row, settings)
        item["media"] = media_by_item.get(row["id"], [])
        item["variants"] = variants_by_item.get(row["id"], [])
        item["modifier_groups"] = groups_by_item.get(row["id"], [])
        item["availability_badge"] = _effective_availability(row, item["variants"])
        item_payloads.append(item)
    for item in item_payloads:
        owning = category_rows.get(item["category_id"])
        if owning is not None:
            owning["items"].append(item)

    children_by_parent: dict[uuid.UUID, list[dict[str, Any]]] = {}
    roots: list[dict[str, Any]] = []
    for category in category_rows.values():
        parent_id = category["parent_id"]
        if parent_id is None:
            roots.append(category)
        elif parent_id in category_rows:
            children_by_parent.setdefault(parent_id, []).append(category)

    visible_category_ids: set[uuid.UUID] = set()
    tree: list[dict[str, Any]] = []
    for root in roots:
        visible_children = [
            child for child in children_by_parent.get(root["id"], []) if child["items"]
        ]
        if not root["items"] and not visible_children:
            continue
        root["children"] = visible_children
        tree.append(root)
        visible_category_ids.add(root["id"])
        visible_category_ids.update(child["id"] for child in visible_children)

    visible_items = [
        item
        for item in item_payloads
        if item["category_id"] is None or item["category_id"] in visible_category_ids
    ]

    address_display = storefront.get("address_display") or (
        "full" if storefront["show_full_address"] else "locality"
    )
    storefront_payload = {
        "is_live": storefront["is_live"],
        "contact_name": storefront["contact_name"],
        "tagline": storefront["tagline"],
        "description": storefront.get("description"),
        "logo_url": f"{base}/{storefront['logo_key'].lstrip('/')}" if storefront["logo_key"] else None,
        "banner_url": f"{base}/{storefront['banner_key'].lstrip('/')}"
        if storefront.get("banner_key")
        else None,
        "pinned_notice": storefront["pinned_notice"],
        "shop_notice": storefront.get("shop_notice"),
        "storefront_layout": storefront.get("storefront_layout") or "list",
        "storefront_accent": storefront.get("storefront_accent") or "teal",
        "whatsapp_number": storefront["whatsapp_number"],
        "location_label": storefront["location_label"],
        "address_display": address_display,
        "show_hours": bool(storefront.get("show_hours", True)),
        "full_address": storefront["full_address"] if address_display == "full" else None,
        "maps_url": storefront["maps_url"] if address_display == "full" else None,
        "fulfillment_modes": storefront["fulfillment_modes"],
        "service_area": storefront["service_area"],
        "order_notes": storefront["order_notes"],
        "links": storefront["links"],
        "weekly_hours": storefront["weekly_hours"],
        "away_until": storefront["away_until"],
        "away_note": storefront["away_note"],
        # Off means the shop does not store addresses: checkout skips them.
        "customer_address": (merchant["feature_flags"] or {}).get("customer_address", True)
        is not False,
        # Off (the onboarding default) means no B2B billing: no GSTIN capture.
        "customer_gst": (merchant["feature_flags"] or {}).get("customer_gst") is True,
    }
    return {
        "merchant": {
            "id": merchant["id"],
            "slug": merchant["slug"],
            "display_name": merchant["display_name"],
            "currency": merchant["currency"],
            "timezone": merchant["timezone"],
        },
        "storefront": storefront_payload,
        "categories": tree,
        "featured": [item for item in visible_items if item["is_featured"]],
        "items": visible_items,
    }


async def public_item(
    pool: Any, merchant_id: uuid.UUID, item_slug: str, settings: Settings
) -> dict[str, Any]:
    catalog = await public_catalog(pool, merchant_id, settings)
    for item in catalog["items"]:
        if item["slug"] == item_slug:
            return {"merchant": catalog["merchant"], "storefront": catalog["storefront"], "item": item}
    raise AppError(404, "ITEM_NOT_FOUND", "Item not found", "This item is not public.")


def presign_upload(settings: Settings, *, merchant_id: uuid.UUID, payload: dict[str, Any]) -> dict[str, Any]:
    content_type = payload.get("content_type") or "image/webp"
    extension = (
        "jpg" if content_type == "image/jpeg" else "png" if content_type == "image/png" else "webp"
    )
    key = (
        f"merchant/{merchant_id}/items/{payload.get('item_id') or 'staging'}/"
        f"{new_uuid7().hex}.{extension}"
    )

    if settings.media_storage == "local":
        return {
            "upload_url": f"{settings.api_prefix}/m/{merchant_id}/catalog/media/{key}",
            "media_key": key,
            "public_url": f"{settings.media_base_url}/{key}",
            "expires_in": None,
            "headers": {"Content-Type": content_type},
        }

    if not (
        settings.r2_account_id
        and settings.r2_access_key_id
        and settings.r2_secret_access_key
    ):
        raise AppError(
            503, "MEDIA_NOT_CONFIGURED", "Media upload unavailable", "R2 is not configured."
        )
    import boto3

    client = boto3.client(
        "s3",
        endpoint_url=f"https://{settings.r2_account_id}.r2.cloudflarestorage.com",
        aws_access_key_id=settings.r2_access_key_id,
        aws_secret_access_key=settings.r2_secret_access_key,
        region_name="auto",
    )
    url = client.generate_presigned_url(
        "put_object",
        Params={
            "Bucket": settings.r2_bucket,
            "Key": key,
            "ContentType": content_type,
        },
        ExpiresIn=settings.r2_presign_ttl_seconds,
    )
    return {
        "upload_url": url,
        "media_key": key,
        "public_url": f"{settings.media_base_url}/{key}",
        "expires_in": settings.r2_presign_ttl_seconds,
        "headers": {"Content-Type": content_type},
    }


MAX_LOCAL_MEDIA_BYTES = 200 * 1024
_LOCAL_MEDIA_TYPES = frozenset({"image/webp", "image/jpeg", "image/png"})


async def store_local_media(
    ctx: WorkspaceContext,
    settings: Settings,
    *,
    key: str,
    body: bytes,
    content_type: str | None,
) -> dict[str, Any]:
    """Local-disk counterpart of the presigned R2 PUT (dev / self-hosted)."""
    ctx.require("catalog.write")
    if settings.media_storage != "local":
        raise AppError(
            404, "MEDIA_UPLOAD_DISABLED", "Upload unavailable", "This deployment stores media in R2."
        )
    parts = key.split("/")
    if not key.startswith(f"merchant/{ctx.merchant_id}/") or any(
        part in ("", ".", "..") for part in parts
    ):
        raise AppError(403, "MEDIA_KEY_INVALID", "Invalid upload", "Choose a valid media key.")
    mime = (content_type or "").split(";")[0].strip().lower()
    if mime not in _LOCAL_MEDIA_TYPES:
        raise AppError(
            422, "MEDIA_TYPE_INVALID", "Unsupported file", "Upload a WebP, JPEG or PNG image."
        )
    if not body or len(body) > MAX_LOCAL_MEDIA_BYTES:
        raise AppError(
            422, "MEDIA_SIZE_INVALID", "File too large", "Images must be under 200 KB."
        )

    root = settings.local_media_path.resolve()
    target = (root / key).resolve()
    if root not in target.parents:
        raise AppError(403, "MEDIA_KEY_INVALID", "Invalid upload", "Choose a valid media key.")
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(body)
    return {
        "media_key": key,
        "public_url": f"{settings.media_base_url}/{key}",
        "size_bytes": len(body),
    }
