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
                       feature_flags, settings, created_at, updated_at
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
        entitlements = resolve_effective_entitlements(
            subscription or {}, active_seats_count=int(seats_row["active_seats"] if seats_row else 0)
        )

        # Staff seats are paused on the free/solo tiers regardless of the live
        # count (RLS may only expose a staff member's own row), and whenever the
        # tenant is above its effective seat allowance. Never mutate membership
        # rows to enforce this: downgrades must remain non-destructive.
        if member["role"] != "owner" and (
            entitlements.effective_plan in {"free_basic", "solo"} or entitlements.seats_paused
        ):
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


_workspace = Annotated[WorkspaceContext, Depends(workspace_context)]


def require_permission(permission: Permission):
    async def _guard(ctx: _workspace) -> WorkspaceContext:
        ctx.require(permission)
        return ctx

    return _guard


WorkspaceDep = _workspace
