"""Message template settings: overrides, reset and validation."""

from __future__ import annotations

from api_tests.accounts import Account
from api_tests.contracts import problem


def test_message_template_overrides_update_and_reset(owner: Account) -> None:
    path = f"/api/v1/m/{owner.merchant_id}/settings"
    before = owner.client.get(path, expected=200).json()
    assert before["message_template_overrides"] == {}

    custom = "Hi {customer_name}, dues: {due_amount} at {shop_name}"
    saved = owner.client.patch(
        path, json={"message_templates": {"khata_reminder": custom}}, expected=200
    ).json()
    assert saved["message_template_overrides"]["khata_reminder"] == custom

    reset = owner.client.patch(
        path, json={"message_templates": {"khata_reminder": ""}}, expected=200
    ).json()
    assert "khata_reminder" not in reset["message_template_overrides"]


def test_unknown_message_template_is_rejected(owner: Account) -> None:
    path = f"/api/v1/m/{owner.merchant_id}/settings"
    response = owner.client.patch(path, json={"message_templates": {"nope": "x"}}, expected=422)
    assert problem(response).code == "MESSAGE_TEMPLATE_INVALID"
