"""Money is split by role: staff record, managers read, owners see profit."""

from __future__ import annotations

from api_tests.accounts import Account
from api_tests.contracts import problem


def _permissions(account: Account, merchant_id: str) -> list[str]:
    memberships = account.client.get("/api/v1/auth/me", expected=200).json()["memberships"]
    membership = next(row for row in memberships if row["merchant_id"] == merchant_id)
    return membership["permissions"]


def test_money_permissions_split_operations_from_finance(
    owner: Account, staff: Account, manager: Account
) -> None:
    base = f"/api/v1/m/{owner.merchant_id}"

    # Staff can record an operating expense but cannot read the ledger.
    staff.client.post(
        f"{base}/money/entries",
        json={"entry_type": "expense", "amount_paise": 2500, "payment_mode": "cash"},
        expected=201,
    )
    for path in ("money/entries", "money/cashflow", "money/profit"):
        denied = staff.client.get(f"{base}/{path}", expected=403)
        assert problem(denied).code == "PERMISSION_DENIED"

    # Managers read the operating ledger and cashflow, never profit.
    manager.client.get(f"{base}/money/entries", expected=200)
    manager.client.get(f"{base}/money/cashflow", expected=200)
    assert (
        problem(manager.client.get(f"{base}/money/profit", expected=403)).code
        == "PERMISSION_DENIED"
    )

    # Personal (non-operating) money is owner-only.
    category = owner.client.post(
        f"{base}/money/categories",
        json={
            "entry_type": "expense",
            "name": "Owner drawings test",
            "accounting_kind": "non_operating",
        },
        expected=201,
    ).json()
    manager.client.post(
        f"{base}/money/entries",
        json={
            "entry_type": "expense",
            "amount_paise": 1000,
            "payment_mode": "cash",
            "category_id": category["id"],
        },
        expected=403,
    )
    owner.client.get(f"{base}/money/profit", expected=200)

    # A month range is accepted (and validated) by the finance summaries.
    owner.client.get(f"{base}/money/profit", params={"month": "2020-01"}, expected=200)
    owner.client.get(f"{base}/money/cashflow", params={"month": "2020-01"}, expected=200)
    owner.client.get(f"{base}/money/profit", params={"month": "2020-13"}, expected=422)

    # /auth/me carries the same capabilities the UI gates on.
    staff_permissions = _permissions(staff, owner.merchant_id)
    assert "money.expense.create_operating" in staff_permissions
    assert "money.cashflow.read" not in staff_permissions
    assert "money.profit.read" not in staff_permissions

    manager_permissions = _permissions(manager, owner.merchant_id)
    assert "money.cashflow.read" in manager_permissions
    assert "money.profit.read" not in manager_permissions

    assert "money.profit.read" in _permissions(owner, owner.merchant_id)
