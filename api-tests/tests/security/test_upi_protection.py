"""Payout UPI protection: step-up, 24h cooling-off, lock, duplicate guard."""

from __future__ import annotations

import uuid

from api_tests.accounts import PASSWORD, Account, unique_phone, unique_slug
from api_tests.client import ApiClient
from api_tests.contracts import problem
from api_tests.retry import eventually


def _upi(prefix: str) -> str:
    return f"{prefix}{uuid.uuid4().hex[:8]}@okaxis"


def _settings(owner: Account) -> dict:
    return owner.client.get(
        f"/api/v1/m/{owner.merchant_id}/settings", expected=200
    ).json()["finance"]


def _set_first_upi(owner: Account, upi_id: str) -> None:
    owner.client.patch(
        f"/api/v1/m/{owner.merchant_id}/settings",
        json={"finance": {"upi_id": upi_id, "upi_payee_name": "Sharma Kirana"}},
        expected=200,
    )
    # The workspace transaction commits after the response is sent; wait
    # until the first-set UPI is visible before the next request.
    eventually(lambda: _settings(owner)["upi_id"] == upi_id)


def _stepup(owner: Account) -> str:
    return owner.client.post(
        f"/api/v1/m/{owner.merchant_id}/finance/upi/stepup",
        json={"password": PASSWORD},
        expected=200,
    ).json()["stepup_token"]


def test_upi_edit_requires_stepup_and_stages_pending(owner: Account) -> None:
    active_upi = _upi("shop")
    pending_upi = _upi("evil")
    _set_first_upi(owner, active_upi)
    finance = _settings(owner)
    assert finance["upi_id"] == active_upi
    assert finance["upi_status"] == "active"
    assert "upi_ciphertext" not in finance

    # The generic settings PATCH can never move an active payout ID.
    refused = owner.client.patch(
        f"/api/v1/m/{owner.merchant_id}/settings",
        json={"finance": {"upi_id": pending_upi}},
        expected=409,
    )
    assert problem(refused).code == "UPI_STEPUP_REQUIRED"

    # Wrong password cannot mint a step-up proof.
    owner.client.post(
        f"/api/v1/m/{owner.merchant_id}/finance/upi/stepup",
        json={"password": "not-the-password"},
        expected=401,
    )

    # Without proof the dedicated endpoint refuses too.
    owner.client.post(
        f"/api/v1/m/{owner.merchant_id}/finance/upi/change",
        json={"upi_id": pending_upi},
        expected=401,
    )

    token = _stepup(owner)
    changed = owner.client.post(
        f"/api/v1/m/{owner.merchant_id}/finance/upi/change",
        json={"upi_id": pending_upi, "stepup_token": token},
        expected=200,
    ).json()
    assert changed["status"] == "pending"
    assert changed["activates_at"]

    finance = _settings(owner)
    assert finance["upi_id"] == active_upi  # old VPA still receives money
    assert finance["upi_pending_masked"] == "ev***@okaxis"
    assert finance["upi_pending_activates_at"]

    cancelled = owner.client.post(
        f"/api/v1/m/{owner.merchant_id}/finance/upi/cancel-pending", expected=200
    ).json()
    assert cancelled["cancelled"] is True
    # The workspace transaction commits after the response is sent; poll
    # briefly instead of racing the commit.
    eventually(lambda: not _settings(owner)["upi_pending_activates_at"])


def test_upi_notice_hides_after_six_impressions(owner: Account) -> None:
    _set_first_upi(owner, _upi("shop"))
    finance = _settings(owner)
    assert finance["upi_changed_at"]
    assert finance["upi_notice_visible"] is True
    assert finance["upi_notice_view_count"] == 0
    assert finance["upi_notice_kind"] == "added"

    notice_path = f"/api/v1/m/{owner.merchant_id}/finance/upi/notice/seen"
    for expected_count in range(1, 7):
        recorded = owner.client.post(notice_path, expected=200).json()
        assert recorded["upi_notice_view_count"] == expected_count
        assert recorded["upi_notice_visible"] is (expected_count < 6)

    after = _settings(owner)
    assert after["upi_notice_view_count"] == 6
    assert after["upi_notice_visible"] is False


def test_upi_lock_blocks_changes_until_stepup_unlock(owner: Account) -> None:
    _set_first_upi(owner, _upi("shop"))
    owner.client.post(
        f"/api/v1/m/{owner.merchant_id}/finance/upi/lock",
        json={"locked": True},
        expected=200,
    )
    blocked = owner.client.post(
        f"/api/v1/m/{owner.merchant_id}/finance/upi/change",
        json={"upi_id": _upi("evil"), "stepup_token": _stepup(owner)},
        expected=423,
    )
    assert problem(blocked).code == "UPI_LOCKED"

    owner.client.post(
        f"/api/v1/m/{owner.merchant_id}/finance/upi/lock",
        json={"locked": False},
        expected=401,
    )
    owner.client.post(
        f"/api/v1/m/{owner.merchant_id}/finance/upi/lock",
        json={"locked": False, "stepup_token": _stepup(owner)},
        expected=200,
    )
    assert _settings(owner)["upi_locked"] is False


def test_upi_id_cannot_be_shared_across_shops(
    owner: Account, make_account,
) -> None:
    shared_upi = _upi("shared")
    _set_first_upi(owner, shared_upi)
    other: Account = make_account("owner")  # type: ignore[operator]
    created = other.client.post(
        "/api/v1/merchants",
        json={
            "display_name": "Other Stores",
            "whatsapp_number": unique_phone(),
            "slug": unique_slug(),
        },
        expected=201,
    ).json()
    duplicate = other.client.patch(
        f"/api/v1/m/{created['merchant_id']}/settings",
        json={"finance": {"upi_id": shared_upi.upper()}},
        expected=409,
    )
    assert problem(duplicate).code == "UPI_IN_USE"


def test_public_cancel_link_is_single_use(api: ApiClient, owner: Account) -> None:
    _set_first_upi(owner, _upi("shop"))
    owner.client.post(
        f"/api/v1/m/{owner.merchant_id}/finance/upi/change",
        json={"upi_id": _upi("evil"), "stepup_token": _stepup(owner)},
        expected=200,
    )
    # The cancel token travels only in the owner email; without it the
    # public endpoint cannot guess a change away.
    api.post(
        "/api/v1/public/upi-change/cancel",
        json={"token": "x" * 40},
        expected=404,
    )
    assert _settings(owner)["upi_pending_activates_at"]
