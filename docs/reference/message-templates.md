# Message templates (WhatsApp / SMS / Push / Email)

Everything MyStore sends runs on **₹0 messaging infrastructure**: native OS
links (`wa.me`, `sms:`, `tel:`, `navigator.share`) for human-to-human messages
and free **VAPID Web Push** for platform alerts. We never send WhatsApp or SMS
ourselves - the merchant (or customer) taps a pre-filled link.

The billing model is the 3-knob setup (`trial_90_plus_90` / `micro_free` /
Base plans): every feature - including message-template editing and all Web
Push - is unlocked on every plan. Only quarterly orders, storage and seats are
metered. Prices in push copy always come from `billing_plans` /
`platform_billing_config`, never hardcoded.

## Where templates live

| Surface | Source of truth |
|---|---|
| WhatsApp / SMS deep links | `frontend/src/lib/templates.ts` (+ `customerLinks.ts` for the URL builders) |
| Merchant body overrides | `merchants.settings.message_templates` (flat `{key: text}`, body only) |
| Server-rendered WhatsApp links + push bodies | `backend/src/app/message_templates.py` |
| Settings UI | Quick settings → Message templates (owner/manager) |

Every customer-facing template ships with **English (`en`)**, **Hinglish
(`hinglish`)** and **Hindi (`hi`)** presets. A merchant override is one shared
body used in every language. Brand name/domain come from
`frontend/src/lib/brand.ts` (`APP_NAME` / `APP_DOMAIN`, fed by `APP_NAME` /
`PUBLIC_BASE_URL` on the API and `VITE_APP_NAME` / `VITE_APP_BASE_URL` at build
time) - never hardcoded.

## Two-mode message architecture

All merchant → customer messages use the same 4-block assembler in
`buildCustomerMessage()` (and `render_template()` in `message_templates.py`):

1. **Locked header / letterhead** - `*{shop_name}*`; Mode A adds
   `{Event Label} · #{ref_id}`, Mode B adds `_{shop_tagline}_` when set.
2. **Merchant-editable body** - the template preset or
   `merchants.settings.message_templates` override.
3. **Locked CTA + isolated link** - the CTA label is localized; the primary
   URL sits alone on its own line with no trailing punctuation.
4. **Locked app credit** - `_{prefix} {app_name} · {app_domain}_`.

| Mode | Use | Block 1 | Block 4 prefix |
|---|---|---|---|
| A - Transactional slip | Orders, receipts, invoices, khata, bookings, recurring bills | Shop name + event label | `Digital Parchi via` (orders/receipts/invoices/recurring) or `Sent via` (khata/bookings) |
| B - Promotional letterhead | Storefront share, share picks, win-back | Shop name + optional tagline | `Online page on` (shares) or `Sent via` (win-back) |
| Direct | Customer → merchant, staff invite | None | None |

Storefront / picks shares put the tagline directly under the shop name so a
home baker, boutique or salon looks like an established brand. Transactional
messages omit the tagline so the lock-screen preview stays focused on what
happened and which order it refers to.

Customer → merchant messages (`cust_*`) and `staff_invite` never get the
platform header or footer - the buyer's own outgoing chat stays natural.

## Copywriting rules

1. **URLs sit on their own line with zero trailing punctuation** so Android
   WhatsApp never swallows a `.` or `)` into the link or breaks previews.
2. **WhatsApp `*bold*` only on what people scan for:** `{shop_name}` and
   rupee amounts (`{total}`, `{amount}`, `{due_amount}`).
3. **Gender-neutral Hinglish/Hindi** (no *karta/karti*-style verb gendering).
4. **Polite Khata friction-reducer:** every `khata_reminder` ends with
   "Please ignore if already paid" (localized).
5. **Never duplicate the domain in the viral footer:** the footer is plain
   text (`_{prefix} {APP_NAME} · {APP_DOMAIN}_`), no `https://`, so it never
   hijacks the primary URL's WhatsApp link preview.

## Placeholders

`{snake_case}` tokens are replaced at render time. Missing optional tokens
(`{reason}`, `{utr_note}`, `{balance_note}`, `{refund_note}`,
`{upi_or_store_note}`…) are collapsed away - no double spaces, empty `()` or
dangling punctuation, and empty lines collapse cleanly in multiline presets.

## 1. Merchant → customer (15)

Default bodies below are the `en` preset; `hinglish`/`hi` mirror them in
`templates.ts`.

The table lists **Block 2** (the editable body) for each key. The header/event
label, CTA + link and app credit are attached by the assembler from each
template's metadata (`mode`, `eventLabel`, `refVariable`, `cta`,
`linkVariable`, `footer`).

| Trigger | Key | Mode | Body variables | Default body (`en`) |
|---|---|---|---|---|
| Share my page | `storefront_share` | B | - | Fresh stock, ready to order. |
| Share picks | `storefront_picks_share` | B | `tag_label`, `items_summary` | *{tag_label}* ⏎ {items_summary} |
| Accept request / new bill | `order_accepted` | A | `customer_name`, `total` | Hi {customer_name}, your order is confirmed. ⏎ • Total: *{total}* |
| Edit confirmed order | `order_updated` | A | `customer_name`, `total` | Hi {customer_name}, your order has been updated. ⏎ • Updated total: *{total}* |
| Order ready / completed | `order_ready` | A | `customer_name`, `balance_note` | Hi {customer_name}, good news — your order is ready! ⏎ {balance_note} |
| Cancel order | `order_cancelled` | A | `customer_name`, `refund_note` | Hi {customer_name}, your order has been cancelled. ⏎ {refund_note} |
| Verify payment / log cash | `payment_received` | A | `customer_name`, `amount`, `balance_note` | Thank you {customer_name}! Payment of *{amount}* received. ⏎ {balance_note} |
| Share printable / GST bill | `invoice_ready` | A | `customer_name`, `total` | Hi {customer_name}, your bill is ready. ⏎ • Total: *{total}* |
| Recurring bill | `recurring_bill` | A | `customer_name`, `period_label`, `total` | Hi {customer_name}, your recurring bill is ready. ⏎ • Bill: *{period_label}* ⏎ • Total: *{total}* |
| Khata due reminder | `khata_reminder` | A | `customer_name`, `due_amount`, `upi_or_store_note` | Hi {customer_name}, a gentle reminder from our shop. ⏎ • Pending due: *{due_amount}* ⏎ {upi_or_store_note} ⏎ Please ignore if already paid. |
| Khata “You Got” receipt | `khata_payment_ack` | A | `customer_name`, `amount`, `remaining_due` | Thank you {customer_name}! Received *{amount}*. ⏎ • Remaining due: *{remaining_due}* |
| Booking reminder | `booking_reminder` | A | `customer_name`, `item_name`, `slot_time` | Hi {customer_name}, this is a reminder for your booking. ⏎ • Service: *{item_name}* ⏎ • Time: *{slot_time}* |
| Booking rescheduled | `booking_rescheduled` | A | `customer_name`, `item_name`, `slot_time` | Hi {customer_name}, your booking has been rescheduled. ⏎ • Service: *{item_name}* ⏎ • New time: *{slot_time}* |
| Win-back “Say hi” action | `customer_winback` | B | `customer_name` | Hi {customer_name}, it's been a while! Fresh stock is waiting for you. |

Mode A header: `*{shop_name}*` then `{Event Label} · #{ref_id}` (the ref
variable is `order_no` for order/payment slips and `invoice_no` for
`invoice_ready`). Mode B header: `*{shop_name}*` then `_{shop_tagline}_` when
tagline is set. Every `shop_name`/`shop_tagline`/link variable is injected by
the assembler, not part of the editable body.

Server-rendered defaults (`message_templates.py`) mirror `khata_reminder`,
`recurring_bill` and `staff_invite`, plus the internal `new_order_alert` key
used for the merchant WhatsApp handoff link. `khata_reminder` and
`recurring_bill` use the same 4-block assembler as the frontend;
`staff_invite` and `new_order_alert` stay direct.

Ad-hoc **Call** and **WhatsApp chat** buttons open bare `tel:` and
`wa.me/{digits}` links - no template needed.

## 2. Customer → merchant (4)

Opened from the shop page or Digital Parchi so the merchant immediately has
context. Brand name is interpolated from `APP_NAME`.

| Trigger | Key | Channel | Placeholders | Default body (`en`) |
|---|---|---|---|---|
| Shop-page WhatsApp icon | `cust_shop_inquiry` | WA | `shop_name` | Hi {shop_name}, I saw your shop page on {APP_NAME} and have a quick question. |
| Out-of-stock / custom item | `cust_item_inquiry` | WA | `shop_name`, `item_name` | Hi {shop_name}, is "{item_name}" currently available? |
| Post-checkout WhatsApp | `cust_order_sent` | WA | `shop_name`, `order_no`, `total`, `parchi_url` | Hi {shop_name}, I've sent order #{order_no} (*{total}*). Order link: ⏎ {parchi_url} |
| Parchi “Share screenshot” | `cust_payment_proof` | WA | `shop_name`, `amount`, `order_no`, `utr_note` | Hi {shop_name}, I have paid *{amount}* for order #{order_no}{utr_note}. Sharing the payment screenshot here. |

## 3. Owner → staff (1)

| Trigger | Key | Channel | Placeholders | Default body (`en`) |
|---|---|---|---|---|
| Add helper / staff | `staff_invite` | WA | `shop_name`, `role_label`, `invite_url` | Hi! You've been added to *{shop_name}* as {role_label}. Tap below to set up your login: ⏎ {invite_url} |

## 4. Platform → merchant

### Web Push (VAPID) - 9 templates

Every push is unlocked on all plans and rendered by
`render_push_template()` in `message_templates.py` (mirrored in
`PUSH_TEMPLATES` in `templates.ts`). `{renewal_price}` comes from the active
`base_qtr_v1` row in `billing_plans`.

| Trigger | Key | Plan | Copy |
|---|---|---|---|
| New storefront request | `push_new_order` | All | New order from {customer_name} ({total}) — tap to review |
| Customer marked paid | `push_payment_claim` | All | {customer_name} marked {amount} paid on #{order_no} — verify UPI |
| 8:30 PM daily summary (active days only) | `push_daily_summary` | All | Today: {cash_in} across {orders_count} bills · {pending_orders} orders pending · {khata_pending} pending in Khata{tomorrow_bookings_note} |
| Task / follow-up due | `push_task_due` | All | Reminder: {task_title} |
| Task assigned to staff | `push_task_assigned` | All | {assigned_by} assigned you a task: {task_title} |
| Accepted order #N in the quarter unlocks trial bonus | `push_trial_bonus_unlocked` | Trial | 90 extra free days unlocked! You completed {bonus_orders} orders — keep growing |
| 15d & 3d before `trial_ends_at` | `push_trial_ending` | Trial | {days_left} days left in your free trial · {orders} orders ({gmv}) handled — continue for {renewal_price} |
| Order #cap−2 of micro-free quarter | `push_order_limit_approaching` | Micro-Free | {orders_used} of {orders_limit} free quarterly orders used — upgrade anytime for unlimited bills |
| Renewal / grace nudge | `push_renewal_nudge` | Active / grace | Your shop page stays live — renew in 1 tap ({renewal_price}) for unlimited orders & seats |

`trial_ending` anchors to `trial_ends_at`, not a fixed day count, so it is
correct for both Day-90 and Day-180 (`trial_90_plus_90` bonus) cohorts.
One-shot markers live on `merchant_subscriptions` (`trial_nudge_15d_at`,
`trial_nudge_3d_at`, `trial_bonus_notified_at`,
`order_limit_notified_period`; migration 0059).

### Transactional email - strictly 2

| Key | When | Subject | Body |
|---|---|---|---|
| `email_password_reset` | Password reset (email/password accounts only) | Reset your {app_name} password | 15-minute single-use reset link |
| `email_platform_invoice` | After Razorpay capture | Your {app_name} receipt {invoice_no} | GST Tax Invoice (SAC 998314, CGST/SGST or IGST) when the invoice snapshot `is_gst_invoice` is set; otherwise a **Bill of Supply** with no SAC/tax lines |

## Engineering rules

1. **Digits-only `wa.me` numbers.** `toWaDigits()` strips `+`, spaces, dashes
   and leading zeros (`+91 98765-43210` → `919876543210`). Broadcasts
   (`storefront_share`, `storefront_picks_share`) omit the
   recipient so WhatsApp opens the contact/Status picker.
2. **Never hijack WhatsApp link previews.** The primary shop/parchi link
   stays isolated in Block 3 with no trailing punctuation; the viral footer
   is plain text (`_{prefix} {APP_NAME} · {APP_DOMAIN}_`) with no `https://`.
3. **SMS single-segment guard.** `toSmsText()` collapses a Mode A header to
   `{shop_name} ({Event} #{ref}):`, replaces `₹` → `Rs.`, em-dashes → `-`,
   curly quotes → straight, strips emoji **and WhatsApp `*bold*` / `_italic_`
   / `•` markers**, and **flattens newlines to single spaces** so multiline
   presets stay compact. It only appends ` - via {app_domain}` when the result
   stays ≤ 160 GSM-7 characters and the body does not already carry a platform
   URL. Devanagari is kept (Hindi SMS is UCS-2 by nature).
4. **Programmatic block lock.** Overrides are body-only (Block 2). The
   assembler wraps Blocks 1, 3 and 4 around the body in
   `buildCustomerMessage()` on the client and `render_template()` on the API;
   template overrides never change the header, link line or footer.
5. **Graceful missing-data collapse.** Empty optional tokens never leave
   double spaces, empty parentheses, dangling punctuation or stray blank
   lines before URL encoding (`collapseTemplateText` / `collapseBodyLines` and
   `collapse_template_text` / `collapse_body_lines`). An empty `{shop_tagline}`
   drops the whole tagline line.
6. **Daily-summary silence rule.** The 8:30 PM IST summary is skipped when a
   merchant had 0 orders, 0 payments and 0 bookings that day - an all-zero
   push trains merchants to mute notifications.
7. **Template editing is unlocked on all plans.** Settings → Message
   Templates is gated only by the `storefront.write` permission; header,
   link line and app-credit footer stay programmatically locked.
8. **No app wrapper on direct messages.** `cust_*` and `staff_invite` use
   `mode: "direct"` and are rendered verbatim.

## Adding or changing a template

1. Add/update the entry in `frontend/src/lib/templates.ts` (and the server
   default in `backend/src/app/message_templates.py` if the API renders it;
   push bodies go in both `PUSH_TEMPLATES` copies).
2. Call `buildCustomerMessage(key, language, variables, overrides)` at the
   trigger when the merchant's saved override is available. Pass `shop_name`
   for every customer message and `shop_tagline` for Mode B; pass the link
   variable named by `linkVariable`.
3. Update this table and the `en` / `hinglish` / `hi` presets
   (body only - never include the header, URL or footer in a preset).
4. Regenerate `backend/openapi.json` + `npm run gen:api` if the settings shape
   changed.
