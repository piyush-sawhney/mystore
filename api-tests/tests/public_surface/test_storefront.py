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


def test_item_page_og_preview_has_item_title_description_and_canonical(
    api: ApiClient, owner: Account, create_item
) -> None:
    item = create_item(
        name="Masala Chai",
        description="Hot spiced tea brewed fresh",
        base_price_paise=1500,
    )
    response = api.get(f"/{owner.slug}/i/{item['slug']}", expected=200)
    body = response.text
    assert response.headers["content-type"].startswith("text/html")
    assert (
        f"<title>Masala Chai · ₹15 · {owner.display_name} | Powered by" in body
    )
    assert 'name="description" content="Hot spiced tea brewed fresh"' in body
    assert (
        'rel="canonical" href="' in body
        and f"/{owner.slug}/i/{item['slug']}" in body
    )
    assert owner.email not in body


def test_og_preview_highlights_shared_items(
    api: ApiClient, owner: Account, create_item
) -> None:
    first = create_item(name="Belgian Truffle", base_price_paise=85000)
    second = create_item(name="Red Velvet Jar", base_price_paise=25000)

    body = api.get(
        f"/{owner.slug}?hi={first['slug']},{second['slug']}&tag=special", expected=200
    ).text
    assert "Today&#x27;s Special" in body
    assert "Belgian Truffle" in body
    assert "Red Velvet Jar" in body

    # Unknown tag text is ignored, never echoed into meta tags.
    injected = api.get(
        f"/{owner.slug}?hi={first['slug']}&tag=<script>alert(1)</script>", expected=200
    ).text
    assert "<script>alert(1)</script>" not in injected

    # Unknown item slugs fall back to the plain storefront preview.
    fallback = api.get(f"/{owner.slug}?hi=does-not-exist", expected=200).text
    assert owner.display_name in fallback
