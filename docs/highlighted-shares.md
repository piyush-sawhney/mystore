# Highlighted storefront shares

A merchant can share 1–3 items as a "highlight" link, so a WhatsApp message
about *Today's Special* lands on the shop page with exactly those items
spotlighted - and the rest of the catalog right below.

## The link

```text
https://app.in/{slug}?hi={item-slug},{item-slug}&tag=special&v=8f3a
```

| Parameter | Meaning | Validation |
|---|---|---|
| `hi` | Comma-separated item slugs (max 3). | De-duplicated, trimmed, capped. Unknown or inactive slugs are ignored. |
| `tag` | Optional label. | Fixed enum only: `special`, `new`, `picked`, `offer`. Anything else is ignored. |
| `v` | Short version token for cache busting. | Ignored by the server; WhatsApp caches per exact URL, so a new token forces a fresh preview. |

## Where it is implemented

- **Merchant**: Items → *Share picks* (`frontend/src/features/workspace/ItemsPage.tsx`).
  Pick up to 3 items, choose a label, share on WhatsApp. The URL is generated
  with the current slugs and a version token.
- **Customer**: the storefront reads `hi`/`tag` and shows a highlighted card
  strip under the header with a *Browse all items* divider
  (`frontend/src/features/storefront/StorefrontPage.tsx`).
- **WhatsApp preview**: `backend/src/app/og_injector.py` resolves the same
  slugs against the public catalog (already scoped to the merchant and only
  active/public items) and writes `og:title`, `og:description` and `og:image`.

## Security rule

Query-string text is **never** echoed into meta tags or the page. `hi` is only
used as a lookup key, `tag` must match the fixed enum, and every rendered value
comes from the database (item name, price, image) after HTML escaping.

## Not built yet

- A 600×600 JPEG `og_thumb_key` generated on upload (WhatsApp drops WebP
  thumbnails on some clients and fails above ~300 KB).
- Persistent *Today's Special* pin: `catalog_items.is_featured` already exists
  and powers the storefront "Popular right now" rail; a dedicated "pinned"
  flag with a 3-item cap is a small follow-up.
