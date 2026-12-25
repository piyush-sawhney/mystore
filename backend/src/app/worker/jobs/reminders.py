"""Task reminder push fan-out."""

from __future__ import annotations

import uuid
from typing import Any

from psycopg import AsyncConnection

from app.config import Settings
from app.message_templates import render_push_template
from app.worker.jobs.push import dispatch_push


async def task_reminders(conn: AsyncConnection, settings: Settings) -> dict[str, Any]:
    rows = await (
        await conn.execute(
            """
            SELECT id, merchant_id, title, notes, due_date, remind_at,
                   assigned_to_user_id
            FROM tasks
            WHERE status = 'open'
              AND reminder_sent_at IS NULL
              AND remind_at IS NOT NULL
              AND remind_at <= now()
            ORDER BY remind_at ASC
            LIMIT 100
            FOR UPDATE SKIP LOCKED
            """
        )
    ).fetchall()
    sent = 0
    for row in rows:
        if row["assigned_to_user_id"] is None:
            members = await (
                await conn.execute(
                    "SELECT user_id FROM merchant_members "
                    "WHERE merchant_id = %s AND is_active = true AND role IN ('owner', 'manager')",
                    (row["merchant_id"],),
                )
            ).fetchall()
            targets: list[uuid.UUID] | None = [m["user_id"] for m in members]
        else:
            targets = [row["assigned_to_user_id"]]
        due = row["due_date"].isoformat() if row["due_date"] else "soon"
        sent += await dispatch_push(
            conn,
            settings,
            merchant_id=row["merchant_id"],
            user_ids=targets,
            category="task_reminder",
            payload={
                "title": "Task reminder",
                "body": (
                    render_push_template("push_task_due", task_title=row["title"])
                    + f" · due {due}"
                ),
                "url": f"/m/{row['merchant_id']}/tasks",
                "tag": f"task-{row['id']}",
                "data": {"task_id": str(row["id"])},
            },
        )
        await conn.execute(
            "UPDATE tasks SET reminder_sent_at = now() WHERE id = %s", (row["id"],)
        )
    return {"tasks": len(rows), "pushes": sent}
