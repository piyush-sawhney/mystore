# Design system

Every colour and font in the app comes from one place:
`frontend/src/styles/tokens.css` (Tailwind v4 `@theme`). Components use the
generated utilities (`bg-surface`, `text-ink-secondary`, `border-border-subtle`…)
- never raw hex values. This document explains what each token *means*.

## The feeling we are going for

A warm paper register, not enterprise software. Calm surfaces, one clear
primary action per screen, money that always lines up, and semantic colour
reserved for things that actually need attention.

## Surfaces - the paper hierarchy

| Token | Value | Meaning / use |
|---|---|---|
| `canvas` | warm off-white `#faf8f5` | The page behind everything. |
| `surface` | white | Cards, sheets, inputs: content sits here. |
| `surface-subtle` | warm sand | Grouped/secondary areas, empty form shells. |
| `surface-hover` | deeper sand | Hover state for neutral controls. |
| `overlay` | translucent stone | The dim layer behind modal sheets. |

Rule: content is on `surface`; `surface-subtle` never carries primary copy.

## Ink - text hierarchy

| Token | Use |
|---|---|
| `ink-primary` | Headings, amounts, the one thing to read first. Warm near-black, never pure black. |
| `ink-secondary` | Supporting copy, labels, captions. |
| `ink-muted` | Metadata, placeholders, disabled hints. |
| `ink-inverse` | Text on brand or dark fills. |

## Brand - identity and primary action

`brand-600` (deep slate-teal) is the shop's identity colour and the fill of the
**primary** button. `brand-700` is hover/pressed, `brand-50` is the selected
state (active nav item, active filter pill), `brand-200` is focus rings.

There is at most one primary button per screen. Everything else is
`secondary` (outlined).

## Semantic colour - meaning only, never decoration

| Family | Meaning | Typical UI |
|---|---|---|
| `positive` (green) | Money in, paid, done, verified. | Paid badges, cash-in amounts, success notes. |
| `attention` (amber) | Needs a human decision. | New requests, claims to verify, low stock, offline banner. |
| `danger` (red) | Money out, errors, destructive actions. | Dues, unpaid badges, delete/cancel, form errors. |
| `whatsapp` (green) | One meaning only: a WhatsApp action. | Share buttons, reminder links. |

Do not use green just because something is "good" in a decorative way, and
never use red for neutral information. If a colour does not change a decision,
it should be ink.

## Typography

Font stack: **Inter** for Latin, **Noto Sans Devanagari** for हिंदी, both loaded
from Google Fonts with `display=swap` and fallbacks to the system stack.

| Size | Used for |
|---|---|
| 11-13px | Captions, badges, metadata, table hints |
| 15px | Body copy, list rows, inputs |
| 16px | Inputs on mobile (prevents iOS zoom-on-focus) |
| 18-20px | Section headers and page titles (`text-xl`) |
| 24-30px | Hero money amounts only |

Weights: 400 body, 500 controls, 600 headings and amounts. Tracking is tight
only on large headings (`tracking-tight`).

**Numbers:** every rupee figure goes through `MoneyAmount` (or `formatPaise`),
which applies `tabular-nums` and Indian grouping (₹1,25,000). Never format
money by hand.

## Shape and depth

- `radius-card` (16px) for cards and sheets, `radius-control` (12px) for
  buttons and inputs, full rounds for avatars and pills.
- `shadow-card` is barely-there; `shadow-sheet` lifts bottom sheets. Depth is
  for layering (sheet above page), not decoration.
- Spacing follows Tailwind's 4px scale; screens use `space-y-3/4` between blocks.

## Interaction rules

- Minimum **44px** touch targets (`min-h-11`), one-thumb reach on mobile.
- Respect safe areas: `safe-top`, `safe-bottom`, `pb-nav` utilities.
- Focus is always visible: `focus-visible:ring-2 ring-brand-200` on buttons,
  `focus:ring-2` on inputs.
- Buttons never submit a form by accident: `Button` defaults to `type="button"`.
- Loading states replace the label with a spinner in place - never blank the
  screen.

## Status vocabulary

`StatusBadge` maps every order/payment/subscription status to one tone
(see `statusTone` in `components/ui/StatusBadge.tsx`). New statuses must be
added there - not styled ad hoc in a page.

## Where to change what

| Want to change | Edit |
|---|---|
| A colour, radius, shadow, font | `frontend/src/styles/tokens.css` |
| A user-facing word | `frontend/src/lib/copy.ts` |
| A status colour | `frontend/src/components/ui/StatusBadge.tsx` |
| A shared control | `frontend/src/components/ui/*` |
