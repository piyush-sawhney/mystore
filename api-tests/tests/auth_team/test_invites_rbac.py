"""Invites, seat accounting and the role/permission matrix."""

from __future__ import annotations

from api_tests.accounts import Account
from api_tests.contracts import (
    InviteCreated,
    InvitePreview,
    TeamResponse,
    parse,
    problem,
)


def test_invite_preview_and_accept_flow(owner: Account, make_account, cleanup) -> None:
    created = parse(
        InviteCreated,
        owner.client.post(
            f"/api/v1/m/{owner.merchant_id}/team/invites",
            json={"role": "staff", "invitee_label": "Rohan"},
            expected=201,
        ),
    )
    preview = parse(
        InvitePreview,
        owner.client.wait_for_status("GET", f"/api/v1/invites/{created.raw_token}", 200),
    )
    assert preview.merchant_display_name == owner.display_name
    assert preview.role == "staff"
    assert preview.requires_email_match is False

    member = make_account("staff")
    accepted = member.client.post(
        f"/api/v1/invites/{created.raw_token}/accept", expected=200
    )
    assert accepted.json()["merchant_id"] == owner.merchant_id
    cleanup.add(
        owner.client.delete,
        f"/api/v1/m/{owner.merchant_id}/team/members/{member.user_id}",
        expected={200, 404},
    )

    team = parse(
        TeamResponse,
        owner.client.get(f"/api/v1/m/{owner.merchant_id}/team", expected=200),
    )
    assert any(row.user_id == member.user_id and row.role == "staff" for row in team.members)
    assert team.active_seats >= 2

    # A used token cannot be replayed.
    other = make_account("staff")
    replay = other.client.post(
        f"/api/v1/invites/{created.raw_token}/accept", expected={404, 409}
    )
    assert problem(replay).code in {"INVITE_INVALID_OR_EXPIRED", "ALREADY_A_MEMBER"}


def test_email_locked_invite_rejects_a_mismatched_account(owner: Account, make_account) -> None:
    restricted = f"locked-{owner.user_id[:8]}@example.com"
    created = parse(
        InviteCreated,
        owner.client.post(
            f"/api/v1/m/{owner.merchant_id}/team/invites",
            json={"role": "manager", "restricted_email": restricted},
            expected=201,
        ),
    )
    preview = parse(
        InvitePreview,
        owner.client.wait_for_status("GET", f"/api/v1/invites/{created.raw_token}", 200),
    )
    assert preview.requires_email_match is True

    outsider = make_account("manager")
    rejected = outsider.client.post(
        f"/api/v1/invites/{created.raw_token}/accept", expected=403
    )
    assert problem(rejected).code == "INVITE_EMAIL_MISMATCH"


def test_staff_permission_matrix(owner: Account, staff: Account) -> None:
    # Read access that staff has.
    staff.client.get(f"/api/v1/m/{owner.merchant_id}/catalog/items", expected=200)
    staff.client.get(f"/api/v1/m/{owner.merchant_id}/orders", expected=200)

    # Leadership/finance surfaces are cleanly denied.
    denied = staff.client.patch(
        f"/api/v1/m/{owner.merchant_id}/settings",
        json={"merchant": {"display_name": "Taken over"}},
        expected=403,
    )
    assert problem(denied).code == "PERMISSION_DENIED"

    assert (
        problem(staff.client.get(f"/api/v1/m/{owner.merchant_id}/money/profit", expected=403)).code
        == "PERMISSION_DENIED"
    )
    assert (
        problem(
            staff.client.post(
                f"/api/v1/m/{owner.merchant_id}/team/invites",
                json={"role": "staff"},
                expected=403,
            )
        ).code
        == "PERMISSION_DENIED"
    )

    # The owner keeps those same permissions.
    owner.client.get(f"/api/v1/m/{owner.merchant_id}/money/profit", expected=200)


def test_last_owner_protections(owner: Account) -> None:
    self_role = owner.client.patch(
        f"/api/v1/m/{owner.merchant_id}/team/members/{owner.user_id}",
        json={"role": "staff"},
        expected=403,
    )
    assert problem(self_role).code == "SELF_ROLE_CHANGE_FORBIDDEN"

    self_deactivate = owner.client.delete(
        f"/api/v1/m/{owner.merchant_id}/team/members/{owner.user_id}", expected=403
    )
    assert problem(self_deactivate).code == "SELF_DEACTIVATION_FORBIDDEN"
