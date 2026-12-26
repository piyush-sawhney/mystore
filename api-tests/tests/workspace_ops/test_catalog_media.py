"""Catalog items, variants, atomic stock and upload validation."""

from __future__ import annotations

from api_tests.accounts import Account
from api_tests.client import ApiClient


def test_variants_are_created_for_an_item(owner: Account, create_item) -> None:
    item = create_item(
        name="Tiffin Box",
        base_price_paise=12000,
        variant_options=[{"name": "Size", "values": ["Small", "Large"]}],
        variants=[
            {"option1": "Small", "price_paise": 12000},
            {"option1": "Large", "price_paise": 16000},
        ],
    )
    detail = owner.client.get(
        f"/api/v1/m/{owner.merchant_id}/catalog/items/{item['id']}", expected=200
    ).json()
    assert len(detail["variants"]) == 2
    assert {variant["option1"] for variant in detail["variants"]} == {"Small", "Large"}


def test_stock_adjustment_price_update_and_archive(
    api: ApiClient, owner: Account, create_item
) -> None:
    item = create_item(name="Steel Dabba", base_price_paise=10000, track_inventory=True, stock_qty=10)
    item_path = f"/api/v1/m/{owner.merchant_id}/catalog/items/{item['id']}"

    adjusted = owner.client.post(
        f"{item_path}/stock",
        json={"delta_qty": -3, "reason": "manual_adjustment", "note": "Damaged boxes"},
        expected=200,
    ).json()
    assert adjusted["balance_after"] == 7
    assert owner.client.get(item_path, expected=200).json()["stock_qty"] == 7

    category = owner.client.post(
        f"/api/v1/m/{owner.merchant_id}/catalog/categories",
        json={"name": "Kitchen"},
        expected=201,
    ).json()
    owner.client.patch(
        item_path, json={"base_price_paise": 13000, "category_id": category["id"]}, expected=200
    )
    detail = owner.client.get(item_path, expected=200).json()
    assert detail["base_price_paise"] == 13000
    assert detail["category_id"] == category["id"]

    bootstrap = api.get(f"/api/v1/public/s/{owner.slug}", expected=200).json()
    public_row = next(row for row in bootstrap["items"] if row["id"] == item["id"])
    assert public_row["base_price_paise"] == 13000

    owner.client.delete(item_path, expected=200)
    after_archive = api.get(f"/api/v1/public/s/{owner.slug}", expected=200).json()
    assert item["id"] not in {row["id"] for row in after_archive["items"]}


def test_full_item_edit_and_clear(owner: Account, create_item) -> None:
    item = create_item(name="GST Item", base_price_paise=11800)
    item_path = f"/api/v1/m/{owner.merchant_id}/catalog/items/{item['id']}"

    edited = owner.client.patch(
        item_path,
        json={
            "description": "Handmade",
            "tax_rate_bps": 1800,
            "hsn_sac_code": "2106",
            "is_tax_inclusive": False,
            "low_stock_threshold": 3,
            "variant_options": [{"name": "Size", "values": ["S", "L"]}],
            "variants": [
                {"option1": "S", "price_paise": 10000},
                {"option1": "L", "price_paise": 15000},
            ],
        },
        expected=200,
    ).json()
    assert edited["tax_rate_bps"] == 1800
    assert edited["hsn_sac_code"] == "2106"
    assert edited["description"] == "Handmade"
    assert edited["is_tax_inclusive"] is False
    assert {variant["option1"] for variant in edited["variants"]} == {"S", "L"}

    cleared = owner.client.patch(
        item_path,
        json={"description": None, "tax_rate_bps": None, "hsn_sac_code": None},
        expected=200,
    ).json()
    assert cleared["description"] is None
    assert cleared["tax_rate_bps"] is None
    assert cleared["hsn_sac_code"] is None
    # An omitted nested list leaves the variants untouched.
    assert len(cleared["variants"]) == 2


def test_presign_validates_media_type_and_size(owner: Account) -> None:
    path = f"/api/v1/m/{owner.merchant_id}/catalog/presign"
    # PNG is allowlisted (PWA icons are generated as PNG in the browser);
    # a type outside webp/jpeg/png is rejected.
    owner.client.post(
        path, json={"content_type": "image/gif", "content_length": 1000}, expected=422
    )
    owner.client.post(
        path, json={"content_type": "image/webp", "content_length": 300000}, expected=422
    )
    presigned = owner.client.post(
        path, json={"content_type": "image/png", "content_length": 1000}, expected=200
    ).json()
    assert presigned["media_key"].endswith(".png")
    assert presigned["headers"] == {"Content-Type": "image/png"}
