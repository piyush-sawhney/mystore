"""Shop open/closed is one flag (is_live); accepting_orders is gone.

A stale client still sending accepting_orders in a settings patch must not
resurrect a second toggle — the field simply does not exist on the schema.
"""

from __future__ import annotations

from app.domains.merchants.schemas import StorefrontUpdate


def test_storefront_update_has_no_accepting_orders_field() -> None:
    assert "accepting_orders" not in StorefrontUpdate.model_fields
    assert "is_live" in StorefrontUpdate.model_fields


def test_stale_accepting_orders_value_is_ignored() -> None:
    update = StorefrontUpdate(is_live=True, accepting_orders=False)
    assert update.is_live is True
    assert "accepting_orders" not in update.model_dump(exclude_none=True)
