# Design system — Spatial Layers

Every colour, shadow and font in the app comes from one place:
`frontend/src/styles/tokens.css` (Tailwind v4 `@theme`). The material
system lives in `frontend/src/styles/spatial.css` as `spatial-*` classes in
`@layer components`. Components use the generated utilities
(`bg-surface`, `text-ink-secondary`, `border-border-subtle`…) plus the
`spatial-*` material classes — never raw hex values in JSX.

This document is the contract. If a control does not look like the rest of
the app, the control is wrong — fix it here first, then in the component.

## The feeling we are going for

**Spatial Layers: a calm, depth-first interface on a white canvas.** It borrows
the spatial-computing design language — translucent glass panels floating above
a plane, soft ambient light, continuous curves, layered elevation — and keeps it
legible and fast on a ₹8,000 Android phone.

Depth equals importance: content cards sit on the page, sticky chrome floats
above content, menus and toasts float above chrome, and sheets slide across the
top like a drawer. Light comes from the top-left: highlight on top, ambient
shadow below.

One system, everywhere: workspace, founder console, auth, landing, public
tools, bill, customer storefront and the guest local counter all share the same
materials. The storefront keeps its own `sf-*` palette (below) with the same
spatial recipes.

## Depth hierarchy

| Level | Material | Typical elements |
|---|---|---|
| 0 — Canvas | White `canvas` + ambient light field | Page backgrounds (`.bg-canvas`, `.spatial-canvas`) |
| 1 — Inset | `--shadow-inset`, soft mist fill | Inputs, search fields, grouped info strips, progress rails, switch tracks |
| 2 — Control | `--shadow-e2` | Buttons, icon keys, chips, active segments, segmented trays |
| 3 — Card | `--shadow-e3` | Content cards, list cards, summary tiles, empty states |
| 4 — Floating glass | `--shadow-e4` + glass blur | Top bars, tab bar, dropdown menus, toasts, raised Orders orb, sticky action bars |
| 5 — Sheet | `--shadow-e5` + strong glass | `AdaptiveSheet` / `PublicSheet` drawers |

Rules:

- **Glass is reserved for floating chrome** (`.spatial-topbar`, `.spatial-tabbar`,
  `.spatial-sheet`, `.spatial-menu`, `.spatial-glass`, `.spatial-toast`). Content
  cards stay opaque so long lists scroll smoothly on low-end phones.
- **Ambient light is a CSS background only** (`--ambient-light`): three very low
  alpha radial gradients over white. No images, no animated backgrounds.
- **Motion is short and physical**: 160 ms press `scale(0.98)`, 220 ms standard,
  320 ms sheets, `cubic-bezier(0.2, 0.8, 0.2, 1)`. Every transition is disabled
  under `prefers-reduced-motion`.
- **Fallbacks are mandatory**: if `backdrop-filter` is unsupported or the user
  sets `prefers-reduced-transparency: reduce`, glass becomes an opaque white
  surface. Print output stays black-on-white.
- **No new dependencies, fonts, images or JS.** Materials are CSS-only.

## Elevation tokens

| Token | Recipe | Used for |
|---|---|---|
| `--shadow-inset` | inset channel + bottom catch-light | `.spatial-inset`, `.spatial-field`, `.spatial-tray`, switch tracks |
| `--shadow-e1` | contact shadow | icon tiles, chips at rest, drop shadows |
| `--shadow-e2` | highlight + lifted drop | `.spatial-key`, hovered icon keys |
| `--shadow-e3` | card highlight + soft ambient drop | `.spatial-card`, cards, tiles |
| `--shadow-e4` | floating glass drop | top bar, tab bar, menus, toasts, orb |
| `--shadow-e5` | drawer drop | sheets (`AdaptiveSheet`, `PublicSheet`) |
| `--shadow-pressed` | inset press | pressed keys, active orb, active chips |
| `--shadow-sf-1/2/3`, `--shadow-sf-inset` | storefront ink equivalents | storefront cards, sheets, cart bar, fields |

Glass and ambient custom properties (declared in `@layer base :root`):
`--color-glass`, `--color-glass-strong`, `--color-glass-border`,
`--color-glass-edge`, `--glass-blur` (20px), `--glass-blur-strong` (24px),
`--glass-saturate` (160%), `--ambient-light`.

## Surfaces and colour

| Token | Value | Meaning / use |
|---|---|---|
| `canvas` | white `#ffffff` | The base plane behind everything. |
| `surface` | white | Cards, sheets, inputs: content sits here. |
| `surface-subtle` | cool mist `#f5f7fa` | Grouped/secondary areas, empty form shells. |
| `surface-hover` | deeper mist `#eceff4` | Hover state for neutral controls. |
| `layer` / `layer-deep` / `layer-edge` | white / mist / hairline | Layer materials behind `.spatial-card`, `.spatial-inset`, `.spatial-tray`. |
| `overlay` | translucent graphite | The dim layer behind modal sheets. |

Rule: content is on `surface`/`layer`; `surface-subtle` never carries primary
copy. Cards use `.spatial-card` so the highlight, hairline edge and layered
shadow are always present.

## Light and dark theme

The app ships both themes. The dark palette lives in `tokens.css` under
`html[data-theme="dark"]`: it overrides the workspace `@theme` tokens, the
storefront `sf-*` palette, all five `[data-accent]` presets, elevation
shadows, glass/ambient variables and the `--material-*` material values used
by `spatial.css`. `html[data-theme]` (specificity 0,1,1) beats `@theme`'s
`:root` (0,1,0), so overrides win regardless of order.

- `frontend/src/lib/theme.ts` is the single source of truth for the runtime
  preference: `light | dark | system` in `localStorage["mystore:theme"]`,
  default `system` (follows `prefers-color-scheme` live, syncs across tabs).
  It sets `data-theme` + `color-scheme` on `<html>` and updates
  `<meta name="theme-color">`.
- `frontend/public/theme-init.js` is the pre-paint bootstrap (an external
  script because CSP is `script-src 'self'`). It reads the same key and must
  stay in sync with `THEME_STORAGE_KEY` in `theme.ts`.
- The preference is per device, never stored server-side: a merchant's
  workspace and a customer's storefront follow each visitor's own device.
- The toggle appears in the workspace/local desktop rail header,
  Quick settings → Appearance, the local menu and the admin header
  (`ThemeToggleButton` / `ThemeSegmented`).
- Rules for new UI: never hardcode `#fff`/mist gradients in `spatial.css` —
  use `--material-*` / `--color-glass*` variables; never use `text-white` on
  `brand-*` fills — use `text-ink-inverse` (it flips to dark ink in dark
  mode); `text-white` is only for WhatsApp buttons, black photo overlays and
  fixed dark canvas/poster artwork. Print always stays light (tokens are reset
  in `@media print`).
- Tailwind inlines `shadow-*` values at build time, so dark-mode elevation for
  JSX `shadow-e*` utilities is handled by explicit overrides in `tokens.css`.

## Ink — graphite text hierarchy

| Token | Use |
|---|---|
| `ink-primary` | Headings, amounts, the one thing to read first. Graphite, never pure black. |
| `ink-secondary` | Supporting copy, labels, captions. |
| `ink-muted` | Metadata, placeholders, disabled hints. |
| `ink-inverse` | Text on brand or dark fills. |

## Brand and accent presets

`brand-600` is **midnight indigo-slate** `#2f446e` by default: a modern,
professional neutral with a faint futuristic edge. `brand-700` is the pressed/
lower shade, `brand-50`/`brand-100` the selected tint (active nav, active chip,
active segment), `brand-200` the focus ring.

There is at most one primary button per screen. Everything else is `secondary`
(white glass key). Primary keys use the brand gradient: a lighter brand tint into
`brand-700`, white label, soft highlight.

### Accent presets (professional neutrals)

Shops pick one of five curated accents — no hex picker. The keys are persisted
by the backend (`storefront_accent` literals in
`backend/src/app/domains/merchants/schemas.py`) and **must not change**; only
labels/colours are tuned in `tokens.css` (`[data-accent]` blocks) and
`ACCENT_PRESETS` (`features/storefront/shopUi.tsx`):

| Key | Label | Character |
|---|---|---|
| `teal` (default) | Midnight Slate | indigo-slate, matches the workspace default |
| `terracotta` | Taupe | warm greige neutral |
| `forest` | Deep Sage | desaturated green-graphite |
| `indigo` | Graphite | near-neutral dark graphite |
| `maroon` | Plum Graphite | restrained plum-burgundy |

Each block remaps `--color-brand-*` **and** `--color-sf-primary*`, so the
chosen accent reaches the customer storefront, not just the workspace. Never
hard-code brand hex in a component — key gradients and shadows derive from
`var(--color-brand-600)` / `var(--color-brand-700)` so accents retheme
automatically.

## Semantic colour — meaning only, never decoration

| Family | Meaning | Typical UI |
|---|---|---|
| `positive` (green) | Payment Received, paid, done, verified. | Paid badges, cash-in amounts, success notes. |
| `attention` (amber) | Needs a human decision. | New requests, claims to verify, low stock, offline banner. |
| `danger` (red) | Expenses, errors, destructive actions. | Dues, unpaid badges, delete/cancel, form errors. |
| `whatsapp` (green) | One meaning only: a WhatsApp action. | Share buttons, reminder links. |

Do not use green just because something is "good" decoratively, and never use
red for neutral information. If a colour does not change a decision, it should
be ink. Every shade a component can reference must exist in `tokens.css`
(50/100/200/600/700/800 as applicable) — a missing token silently renders
nothing.

## Typography

Fonts (no new downloads): **Inter** for the workspace/admin/auth/landing/local
UI, **Outfit** (`font-display`) for storefront display headings only,
**Noto Sans Devanagari** as the हिंदी fallback in both stacks.

Spatial typography is clean and optical — hierarchy comes from weight, size and
tracking, never text shadows:

- **Labels** (`.spatial-label`, applied by `Label`): 12px, weight 600,
  `letter-spacing: 0.02em`, `ink-secondary`. Hints stay sentence case.
- **Titles** (`.spatial-title`, applied by `PageHeader`, sheet titles,
  empty-state and landing/legal headings): `letter-spacing: -0.015em`.
- **Captions** (`.spatial-caption`): `letter-spacing: 0.04em` for small
  uppercase section headings.
- **Badges** (`.spatial-badge`, `StatusBadge`): 11px, weight 600,
  `letter-spacing: 0.04em`, uppercase with a subtle top highlight.

| Size | Used for |
|---|---|
| 11–13px | Captions, badges, metadata, table hints |
| 14px | Compact body copy in dense rows and storefront descriptions |
| 15px | Body copy, list rows, inputs |
| 16px | Inputs on mobile (prevents iOS zoom-on-focus; base layer sets it) |
| 18–20px | Section headers and page titles (`text-xl`) |
| 24–30px | Hero money amounts only |

Weights: 400 body, 500 controls, 600 headings and amounts. `MoneyAmount` is the
only place rupee figures are formatted: `tabular-nums` plus Indian grouping
(₹1,25,000).

## Controls — the recipes

All recipes live in `spatial.css` (`@layer components`, so JSX utilities still
win for sizing/spacing). Use the shared components; do not hand-roll a
look-alike inside a page.

| Control | Component | Material |
|---|---|---|
| Primary / secondary / WhatsApp / danger / attention buttons | `Button` (`.spatial-key`, `.spatial-key-*`) | soft floating key; hover lifts 1px, press scales 0.98 and collapses shadow |
| Icon buttons | `IconButton` (`.spatial-icon-key`) | 44×44 round glass key, `aria-label` required |
| Text / phone / money / password / search inputs, textareas | `Field.tsx` (`.spatial-field`) | inset channel; focus turns white with a brand glow ring |
| Dropdown (searchable select) | `Select` (`.spatial-menu`, `.spatial-option`) | floating glass menu, brand-tinted highlighted row |
| Segmented tabs | `Segmented` (`.spatial-tray`, `.spatial-segment`) | inset tray, active segment is a raised key |
| Filter chips | `Chip` (`.spatial-chip`) | glass pill; selected is brand-tinted and pressed |
| Switches | `SwitchRow` / `StatusSwitch` (`.spatial-switch-track/-thumb`) | floating thumb on a glass rail; one visual everywhere (`SwitchVisual`) |
| Badges | `StatusBadge` (`.spatial-badge`) | soft tinted pill |
| Sheets / drawers | `AdaptiveSheet`, `PublicSheet` (`.spatial-sheet`, `.spatial-sheet-footer`) | floating glass drawer, inset on `sm+`, animated overlay, sticky footer |
| Cards / tiles | `Card`, `EmptyStateCard`, `AdminCard`, `MetricTile` (`.spatial-card`) | opaque white layer, elevation 3 |
| Icon tiles | `IconTile`, settings rows (`.spatial-icon-tile`) | soft raised plate |
| Banners / notices | `Banner` (`.spatial-banner`) | tinted layer strip |
| Bottom tab bar | `BottomTabBar` (`.spatial-tabbar`, `.spatial-orb`) | floating glass pill, raised centre Orders orb |
| Status LED (shop open/closed, availability) | `StatusLight`, `StatusLightPill` (`.spatial-status-light`) | glass lamp with a tinted core and soft glow; red (closed) pulses, green (open) is steady; shown in the mobile header, desktop rail, storefront header and share hub |
| Top bars | `.spatial-topbar` | glass bar with hairline bottom edge |
| Sticky action / search bars | `.spatial-glass` | glass strip with soft elevation |
| Toasts | `UndoToast` (`.spatial-toast`) | dark glass slab |
| Storefront keys / fields / chips | `SfButton`, `SfChip`, `SfField` (`.spatial-sf-*`) | same spatial recipes in `sf-*` ink |

Form field anatomy: `Label` (spatial label) above a `.spatial-field` channel.
The resting gradient (mist → white) plus inset shadow reads as depth; `:focus`
flattens to white and adds a 4px translucent brand ring. Prefixes (+91, ₹,
search icon) sit inside the field, never on top of a separate box.

## Shape

- `--radius-control` (14px) for buttons, inputs, chips and segments;
  `--radius-card` (20px) for cards; `--radius-sheet` (28px) for floating
  drawers and rails; full rounds for avatars, orbs and pills. Storefront uses
  its `sf-*` radius scale (8–24px).
- Do not introduce `rounded-3xl`/`rounded-md` one-offs; if a surface needs a
  new radius, add a token here and in `tokens.css`.
- Spacing follows Tailwind's 4px scale; screens use `space-y-3/4` between
  blocks.

## Interaction rules

- **No modals.** Every overlay is a floating glass drawer (`AdaptiveSheet`, or
  `PublicSheet` on the storefront): full width on a phone, an inset drawer
  from `sm` up. Never add a centered dialog, and never use `window.confirm` /
  `window.alert` — destructive actions confirm inline (`ConfirmButton`) or with
  an undo toast.
- Minimum **44px** touch targets (`min-h-11`), one-thumb reach on mobile.
- Respect safe areas: `safe-top`, `safe-bottom`, `pb-nav` utilities.
- Focus is always visible: `focus-visible:ring-2 ring-brand-200` on buttons,
  brand glow ring on fields, rail outline on switches.
- Buttons never submit a form by accident: `Button` defaults to
  `type="button"`.
- Loading states replace the label with a spinner in place — never blank the
  screen.

## Status vocabulary

`StatusBadge` maps every order/payment/subscription status to one tone (see
`statusTone` in `components/ui/StatusBadge.tsx`). New statuses must be added
there — not styled ad hoc in a page.

**Never render a database value.** Labels live in `lib/copy.ts` (`status`):
`soft_held` is "Awaiting confirmation", not "Soft Held". If a value has no
label, add one — do not `titleCase` the raw enum in a component.

## Dates and times

One format everywhere, via the helpers in `lib/utils.ts`:

| Context | Format | Example |
|---|---|---|
| Date | `formatDate` | `1 January 2026` |
| Time | `formatTime` | `09:45 AM` |
| Time range | `formatTimeRange` | `09:00-09:45 AM` |
| Date + time | `formatDateTime` | `1 January 2026, 09:45 AM` |
| Compact chips / cards | `formatShortDate` | `12 Jan` |

- 12-hour clock with AM/PM, minutes always two digits.
- A range shares one AM/PM when both ends do; it repeats it across noon:
  `11:30 AM-12:15 PM`.
- Never show `2026-01-01`, `01/01/2026` or an unpadded `9:00`.
- Booking and slot times render in the **shop's timezone**, labelled (`IST`),
  never the device's timezone.
- Relative words (`Today`, `Tomorrow`, `12m ago`) are allowed in lists, with
  the absolute time in the detail view.

## Adding new UI — checklist

1. Reuse a shared component (`Button`, `IconButton`, `Field`, `Chip`, `Card`,
   `Banner`, `SwitchRow`, `StatusBadge`, `AdaptiveSheet`) before styling
   anything by hand.
2. Need a one-off surface? Compose from `spatial-*` recipes in `spatial.css`
   and document the recipe in the Controls table above.
3. New colour? Add the token to `tokens.css` (`@theme` + any accent blocks
   that must remap it). Never put hex in JSX except canvas/print data (poster
   presets, QR colours) that lives outside the DOM skin.
4. New status? Add its label in `lib/copy.ts` and its tone in
   `StatusBadge.tsx`.
5. Check: 44px targets, visible focus, AA contrast, `prefers-reduced-motion`,
   `prefers-reduced-transparency`, no-backdrop-filter fallback, print (bills),
   and the 90 KB public-route JS budget
   (`frontend/scripts/check-bundle-budget.mjs`).

## Where to change what

| Want to change | Edit |
|---|---|
| A colour, radius, shadow, font | `frontend/src/styles/tokens.css` (light + `html[data-theme="dark"]`) |
| The theme preference / toggle | `frontend/src/lib/theme.ts`, `frontend/src/components/ui/ThemeToggle.tsx` |
| A material recipe (glass, card, key, field, orb…) | `frontend/src/styles/spatial.css` |
| A user-facing word | `frontend/src/lib/copy.ts` |
| A status colour | `frontend/src/components/ui/StatusBadge.tsx` |
| A shared control | `frontend/src/components/ui/*` |
| The shop accent presets | `tokens.css` `[data-accent]` blocks + `ACCENT_PRESETS` in `features/storefront/shopUi.tsx` (keys are backend-persisted — do not rename) |
