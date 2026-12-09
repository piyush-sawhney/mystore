"""Money cashflow/void and repeating task rollover."""

from __future__ import annotations

import uuid
from datetime import date, timedelta

from api_tests.accounts import Account
from api_tests.contracts import Cashflow, TaskOut, parse, problem
from api_tests.retry import eventually


def _cashflow(owner: Account) -> Cashflow:
    return parse(
        Cashflow,
        owner.client.get(f"/api/v1/m/{owner.merchant_id}/money/cashflow", expected=200),
    )


def _cashflow_with_out(owner: Account, expected_paise: int) -> Cashflow:
    def check() -> Cashflow | None:
        summary = _cashflow(owner)
        return summary if summary.total_cash_out_paise == expected_paise else None

    return eventually(check)


def test_expense_updates_cashflow_and_void_reverses_it(owner: Account) -> None:
    assert _cashflow(owner).total_cash_out_paise == 0

    expense = owner.client.post(
        f"/api/v1/m/{owner.merchant_id}/money/entries",
        json={"entry_type": "expense", "amount_paise": 5000, "payment_mode": "cash"},
        expected=201,
    ).json()

    after = _cashflow_with_out(owner, 5000)
    assert after.net_cashflow_paise == -5000

    owner.client.post(
        f"/api/v1/m/{owner.merchant_id}/money/entries/{expense['id']}/void",
        json={"reason": "Entered twice"},
        expected=200,
    )
    reverted = _cashflow_with_out(owner, 0)
    assert reverted.net_cashflow_paise == 0


def test_personal_withdrawal_is_excluded_from_profit(owner: Account) -> None:
    category = owner.client.post(
        f"/api/v1/m/{owner.merchant_id}/money/categories",
        json={
            "entry_type": "expense",
            "name": f"Owner Drawings {uuid.uuid4().hex[:6]}",
            "accounting_kind": "non_operating",
        },
        expected=201,
    ).json()
    owner.client.post(
        f"/api/v1/m/{owner.merchant_id}/money/entries",
        json={
            "entry_type": "expense",
            "amount_paise": 3000,
            "payment_mode": "cash",
            "category_id": category["id"],
        },
        expected=201,
    )

    def check() -> dict | None:
        payload = owner.client.get(
            f"/api/v1/m/{owner.merchant_id}/money/profit", expected=200
        ).json()
        return payload if payload.get("non_operating_outflows_paise") == 3000 else None

    payload = eventually(check)
    # The withdrawal is reported for transparency but never reduces profit.
    assert payload["estimated_net_profit_paise"] == 0


def test_repeating_task_rolls_over_and_snoozes(owner: Account) -> None:
    due = date.today()
    task = parse(
        TaskOut,
        owner.client.post(
            f"/api/v1/m/{owner.merchant_id}/tasks",
            json={
                "title": "Collect Sharma ji payment",
                "due_date": due.isoformat(),
                "repeat_cycle": "monthly",
            },
            expected=201,
        ),
    )
    completed = owner.client.post(
        f"/api/v1/m/{owner.merchant_id}/tasks/{task.id}/complete", expected=200
    ).json()
    assert completed["task"]["status"] == "completed"
    next_task = completed["next_occurrence"]
    assert next_task["status"] == "open"
    assert next_task["due_date"] > due.isoformat()

    snoozed = parse(
        TaskOut,
        owner.client.post(
            f"/api/v1/m/{owner.merchant_id}/tasks/{next_task['id']}/snooze",
            json={"due_date": (date.today() + timedelta(days=3)).isoformat()},
            expected=200,
        ),
    )
    assert snoozed.due_date == date.today() + timedelta(days=3)


def test_repeating_task_requires_a_due_date(owner: Account) -> None:
    invalid = owner.client.post(
        f"/api/v1/m/{owner.merchant_id}/tasks",
        json={"title": "No date", "repeat_cycle": "weekly"},
        expected=422,
    )
    assert problem(invalid).code == "VALIDATION_ERROR"
