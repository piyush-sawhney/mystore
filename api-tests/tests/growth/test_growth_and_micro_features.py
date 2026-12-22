"""Growth and micro-features: round-off, review URL gating, anonymous referrals."""

from __future__ import annotations

import json

from api_tests.accounts import Account, unique_phone, unique_slug
from api_tests.client import ApiClient


def test_order_discount_and_signed_round_off_are_persisted(
    owner: Account, create_item
) -> None:
    item = create_item(name="Round-off Item", base_price_paise=10000)
    order = owner.client.post(
        f"/api/v1/m/{owner.merchant_id}/orders",
        json={
            "lines": [{"catalog_item_id": item["id"], "qty": 1}],
            "discount_type": "flat",
            "discount_value": 1200,
            "round_off_paise": -300,
        },
        expected=201,
    ).json()
    assert order["discount_paise"] == 1200
    assert order["round_off_paise"] == -300
    assert order["grand_total_paise"] == 8500


def test_google_review_url_only_appears_after_payment(
    owner: Account, api: ApiClient, create_item
) -> None:
    owner.client.patch(
        f"/api/v1/m/{owner.merchant_id}/settings",
        json={"merchant": {"google_review_url": "https://g.page/r/test-review"}},
        expected=200,
    )
    item = create_item(name="Review Item", base_price_paise=5000)
    created = api.post(
        f"/api/v1/public/s/{owner.slug}/orders",
        json={
            "buyer_name": "Ravi Kumar",
            "buyer_phone": unique_phone(),
            "lines": [{"item_id": item["id"], "qty": 1}],
        },
        expected=201,
    ).json()

    before = api.get(f"/api/v1/public/o/{created['public_token']}", expected=200).json()
    assert before["payment_status"] != "paid"
    assert before["merchant"]["google_review_url"] is None

    listing = owner.client.get(
        f"/api/v1/m/{owner.merchant_id}/orders",
        params={"q": created["order_number"]},
        expected=200,
    ).json()
    order_id = listing["items"][0]["id"]
    owner.client.post(
        f"/api/v1/m/{owner.merchant_id}/orders/{order_id}/payments",
        json={"amount_paise": created["grand_total_paise"], "payment_mode": "cash"},
        expected=200,
    )

    after = api.get(f"/api/v1/public/o/{created['public_token']}", expected=200).json()
    assert after["payment_status"] == "paid"
    assert after["merchant"]["google_review_url"] == "https://g.page/r/test-review"


def test_referral_summary_is_anonymous(owner: Account, make_account) -> None:
    referred = make_account("referred")
    referred_slug = unique_slug("referred")
    referred.client.post(
        "/api/v1/merchants",
        json={
            "display_name": "Referred Shop",
            "whatsapp_number": unique_phone(),
            "slug": referred_slug,
            "referred_by_slug": owner.slug,
        },
        expected=201,
    )

    summary = owner.client.get(
        f"/api/v1/m/{owner.merchant_id}/billing/referrals/summary", expected=200
    ).json()
    assert summary["shops_referred_trial_count"] == 1
    assert summary["potential_credit_paise"] == 10100
    assert summary["unlocked_credit_balance_paise"] == 0

    # Zero PII: no shop name, phone, slug or email of the referred merchant.
    serialized = json.dumps(summary)
    for secret in ("Referred Shop", referred_slug, referred.email):
        assert secret not in serialized
