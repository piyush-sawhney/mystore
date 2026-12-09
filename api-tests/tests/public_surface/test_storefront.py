"""Public storefront bootstrap firewall, slug redirects and OG previews."""

from __future__ import annotations

from api_tests.accounts import Account, unique_slug
from api_tests.client import ApiClient
from api_tests.contracts import StorefrontBootstrap, parse

PRIVATE_ITEM_FIELDS = (
    "cost_price_paise",
    "digital_delivery_url",
    "digital_file_key",
    "digital_instructions",
)


def test_storefront_bootstrap_strips_private_fields(
    api: ApiClient, owner: Account, create_item
) -> None:
    public_item = create_item(name="Masala Chai", base_price_paise=1500)
    internal_item = create_item(name="Staff notes", visibility="internal")

    bootstrap = parse(
        StorefrontBootstrap, api.get(f"/api/v1/public/s/{owner.slug}", expected=200)
    )
    assert bootstrap.merchant["slug"] == owner.slug
    assert bootstrap.storefront["is_live"] is True

    item_ids = {row["id"] for row in bootstrap.items}
    assert public_item["id"] in item_ids
    assert internal_item["id"] not in item_ids

    for row in bootstrap.items:
        for banned in PRIVATE_ITEM_FIELDS:
            assert banned not in row, f"{banned} leaked into the public catalog"
        for variant in row.get("variants", []):
            assert "cost_price_paise" not in variant

    # A non-public item is not addressable directly either.
    api.get(
        f"/api/v1/public/s/{owner.slug}/items/{internal_item['slug']}", expected=404
    )


def test_slug_change_permanently_redirects_old_links(
    api: ApiClient, owner: Account
) -> None:
    old_slug = owner.slug
    new_slug = unique_slug("renamed")

    changed = owner.client.patch(
        f"/api/v1/m/{owner.merchant_id}/slug", json={"slug": new_slug}, expected=200
    )
    assert changed.json().get("slug", new_slug) == new_slug

    redirect = api.wait_for_status("GET", f"/api/v1/public/s/{old_slug}", 301)
    assert redirect.headers["location"].endswith(f"/api/v1/public/s/{new_slug}")

    og_redirect = api.wait_for_status("GET", f"/{old_slug}", 301)
    assert og_redirect.headers["location"] == f"/{new_slug}"

    api.get(f"/api/v1/public/s/{new_slug}", expected=200)


def test_og_preview_has_shop_meta_and_no_pii(api: ApiClient, owner: Account) -> None:
    response = api.get(f"/{owner.slug}", expected=200)
    assert response.headers["content-type"].startswith("text/html")
    body = response.text
    assert owner.display_name in body
    assert 'property="og:title"' in body
    assert owner.email not in body
