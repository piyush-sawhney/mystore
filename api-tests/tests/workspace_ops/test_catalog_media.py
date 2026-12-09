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
    item = create_item(name="Steel Dabba", base_price_paise=10000, track_stock=True, stock_qty=10)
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


def test_presign_validates_media_type_and_size(owner: Account) -> None:
    path = f"/api/v1/m/{owner.merchant_id}/catalog/presign"
    owner.client.post(
        path, json={"content_type": "image/png", "content_length": 1000}, expected=422
    )
    owner.client.post(
        path, json={"content_type": "image/webp", "content_length": 300000}, expected=422
    )
