from __future__ import annotations

import uuid
from collections.abc import AsyncIterator
from dataclasses import dataclass
from typing import Annotated, Any

from fastapi import Depends, Path, Request

from app.db.context import tenant_transaction
from app.domains.billing.entitlements import (
    Entitlements,
    resolve_effective_entitlements,
    seat_paused_error,
)
from app.errors import AppError
from app.middleware.auth import AuthUser, require_user
from app.middleware.rbac import Permission, has_permission, permissions_for


@dataclass(slots=True)
class WorkspaceContext:
    user: AuthUser
    merchant_id: uuid.UUID
    merchant: dict[str, Any]
    role: str
    permissions: frozenset[Permission]
    entitlements: Entitlements
    conn: Any

    @property
    def is_owner(self) -> bool:
        return self.role == "owner"

    def require(self, permission: Permission) -> None:
        if not has_permission(self.role, permission):
            raise AppError(
                403,
                "PERMISSION_DENIED",
                "Permission denied",
                f"Your role does not include `{permission}`.",
                extra={"required_permission": permission},
            )

    def redact(self, data: dict[str, Any], *fields: str) -> dict[str, Any]:
        return {key: value for key, value in data.items() if key not in fields}


async def workspace_context(
    request: Request,
    merchant_id: Annotated[uuid.UUID, Path(description="Merchant tenant id")],
    user: Annotated[AuthUser, Depends(require_user)],
) -> AsyncIterator[WorkspaceContext]:
    pools = request.app.state.pools
    async with tenant_transaction(
        pools.runtime, user_id=user.user_id, merchant_id=merchant_id
    ) as conn:
        merchant = await (
            await conn.execute(
                """
                SELECT id, slug, display_name, status, currency, timezone,
                       feature_flags, settings, storage_bytes_used, created_at, updated_at
                FROM merchants
                WHERE id = %s
                """,
                (merchant_id,),
            )
        ).fetchone()
        if merchant is None:
            raise AppError(404, "MERCHANT_NOT_FOUND", "Shop not found", "No such workspace.")
        if merchant["status"] == "suspended":
            raise AppError(
                403,
                "MERCHANT_SUSPENDED",
                "Shop suspended",
                "This workspace is temporarily unavailable.",
            )

        member = await (
            await conn.execute(
                """
                SELECT role, is_active
                FROM merchant_members
                WHERE merchant_id = %s AND user_id = %s
                """,
                (merchant_id, user.user_id),
            )
        ).fetchone()
        if member is None or not member["is_active"]:
            raise AppError(
                403,
                "WORKSPACE_FORBIDDEN",
                "Workspace access denied",
                "You are not an active member of this shop.",
            )

        subscription = await (
            await conn.execute(
                "SELECT * FROM merchant_subscriptions WHERE merchant_id = %s",
                (merchant_id,),
            )
        ).fetchone()
        seats_row = await (
            await conn.execute(
                "SELECT count(*) AS active_seats FROM merchant_members "
                "WHERE merchant_id = %s AND is_active = true",
                (merchant_id,),
            )
        ).fetchone()
        usage_row = await (
            await conn.execute(
                """
                SELECT count(*) AS quarterly_orders
                FROM orders
                WHERE merchant_id = %s
                  AND accepted_at IS NOT NULL
                  AND order_status IN ('accepted', 'completed')
                  AND accepted_at >= date_trunc(
                      'quarter', now() AT TIME ZONE 'Asia/Kolkata'
                  ) AT TIME ZONE 'Asia/Kolkata'
                """,
                (merchant_id,),
            )
        ).fetchone()
        config_row = await (
            await conn.execute(
                "SELECT micro_free_order_cap, micro_free_storage_mb "
                "FROM platform_billing_config WHERE id"
            )
        ).fetchone()
        entitlements = resolve_effective_entitlements(
            subscription or {},
            active_seats_count=int(seats_row["active_seats"] if seats_row else 0),
            quarterly_accepted_orders=int(usage_row["quarterly_orders"] if usage_row else 0),
            storage_bytes_used=int(merchant["storage_bytes_used"] or 0),
            micro_free_order_cap=int(config_row["micro_free_order_cap"]) if config_row else 10,
            micro_free_storage_mb=int(config_row["micro_free_storage_mb"]) if config_row else 25,
        )

        # Staff seats pause when the tenant is above its effective allowance
        # (or the subscription lapsed). Never mutate membership rows: a paused
        # seat comes back with zero re-inviting.
        if member["role"] != "owner" and entitlements.seats_paused:
            raise seat_paused_error()

        ctx = WorkspaceContext(
            user=user,
            merchant_id=merchant_id,
            merchant=dict(merchant),
            role=member["role"],
            permissions=frozenset(permissions_for(member["role"])),
            entitlements=entitlements,
            conn=conn,
        )
        ctx.require("workspace.access")
        yield ctx


def appointments_enabled(flags: dict[str, Any] | None) -> bool:
    """Appointments & time slots are on only for service shops that opted in:
    `services` (missing means on) plus an explicit `slots=true`. Mirrors the
    frontend capability hook so API and UI agree on the invariant
    slots ⇒ services."""
    flags = flags or {}
    return flags.get("services", True) is not False and flags.get("slots") is True


_workspace = Annotated[WorkspaceContext, Depends(workspace_context)]


def require_permission(permission: Permission):
    async def _guard(ctx: _workspace) -> WorkspaceContext:
        ctx.require(permission)
        return ctx

    return _guard


WorkspaceDep = _workspace
