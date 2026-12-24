# Message templates (WhatsApp / SMS / Push / Email)

Everything MyStore sends runs on **₹0 messaging infrastructure**: native OS
links (`wa.me`, `sms:`, `tel:`, `navigator.share`) for human-to-human messages
and free **VAPID Web Push** for platform alerts. We never send WhatsApp or SMS
ourselves - the merchant (or customer) taps a pre-filled link.

## Where templates live

| Surface | Source of truth |
|---|---|
| WhatsApp / SMS deep links | `frontend/src/lib/templates.ts` (+ `customerLinks.ts` for the URL builders) |
| Merchant body overrides | `merchants.settings.message_templates` (flat `{key: text}`, body only) |
| Server-rendered WhatsApp links | `backend/src/app/message_templates.py` |
| Settings UI | Settings → Message templates (owner/manager) |

Every customer-facing template ships with **English (`en`)**, **Hinglish
(`hinglish`)** and **Hindi (`hi`)** presets. A merchant override is one shared
body used in every language. Client-generated customer messages append the
platform footer where supported; server-rendered messages may use their own
formatting. The footer's brand name comes from `frontend/src/lib/brand.ts`.

## Placeholders

`{snake_case}` tokens are replaced at render time. Missing optional tokens
(`{reason}`, `{utr_note}`, `{balance_note}`, `{upi_or_store_note}`…) are
collapsed away - no double spaces, empty `()` or dangling punctuation.

## 1. Merchant → customer (14)

| Trigger | Key | Channel | Placeholders | Default body (`en`) |
|---|---|---|---|---|
| Share my page | `storefront_share` | WA/SMS | `shop_name`, `store_url` | Visit {shop_name} to browse our items and send your order: {store_url} |
| Share picks | `storefront_picks_share` | WA/SMS | `shop_name`, `tag_label`, `items_summary`, `picks_url` | {tag_label} at {shop_name}: {items_summary}. See details & order here: {picks_url} |
| Confirm request / new bill | `order_confirmed` | WA/SMS | `customer_name`, `shop_name`, `order_no`, `total`, `parchi_url` | Hi {customer_name}, your order #{order_no} ({total}) is confirmed by {shop_name}. View slip & pay via UPI: {parchi_url} |
| Decline request | `order_declined` | WA/SMS | `customer_name`, `shop_name`, `order_no`, `reason` | Hi {customer_name}, sorry we cannot take order #{order_no} at {shop_name} right now ({reason}). Please message us for alternatives. |
| Edit confirmed order | `order_updated` | WA/SMS | `customer_name`, `order_no`, `total`, `parchi_url` | Hi {customer_name}, your order #{order_no} has been updated. New total: {total}. Updated slip: {parchi_url} |
| Order ready / completed | `order_ready` | WA/SMS | `customer_name`, `shop_name`, `order_no`, `balance_note`, `parchi_url` | Hi {customer_name}, your order #{order_no} from {shop_name} is ready! {balance_note} Details: {parchi_url} |
| Cancel order | `order_cancelled` | WA/SMS | `customer_name`, `shop_name`, `order_no`, `refund_note` | Hi {customer_name}, order #{order_no} with {shop_name} has been cancelled. {refund_note} |
| Verify payment / log cash | `payment_received` | WA/SMS | `customer_name`, `shop_name`, `amount`, `order_no`, `balance_note`, `parchi_url` | Thank you {customer_name}! Received {amount} for order #{order_no} at {shop_name}. {balance_note} Receipt: {parchi_url} |
| Share printable / GST bill | `invoice_ready` | WA/SMS | `customer_name`, `shop_name`, `invoice_no`, `total`, `bill_url` | Hi {customer_name}, your bill #{invoice_no} ({total}) from {shop_name} is ready to view/print: {bill_url} |
| Recurring bill | `recurring_bill` | WA/SMS | `customer_name`, `shop_name`, `period_label`, `total`, `parchi_url` | Hi {customer_name}, your {period_label} bill ({total}) from {shop_name} is ready. View & pay via UPI: {parchi_url} |
| Khata due reminder | `khata_reminder` | WA/SMS | `customer_name`, `shop_name`, `due_amount`, `upi_or_store_note` | Hi {customer_name}, gentle reminder from {shop_name}: a balance of {due_amount} is pending on your account. {upi_or_store_note} |
| Khata “You Got” receipt | `khata_payment_ack` | WA/SMS | `customer_name`, `shop_name`, `amount`, `remaining_due` | Thank you {customer_name}! Received {amount} at {shop_name}. Updated balance: {remaining_due}. |
| Booking reminder | `booking_reminder` | WA/SMS | `customer_name`, `shop_name`, `item_name`, `slot_time`, `parchi_url` | Hi {customer_name}, reminder for your {item_name} booking with {shop_name} on {slot_time}. Details: {parchi_url} |
| Win-back “Say hi” action | `customer_winback` | WA/SMS | `customer_name`, `shop_name` | Hi {customer_name}, hope you're doing well! Just checking in from {shop_name}. Let us know if we can help with anything. |

Ad-hoc **Call** and **WhatsApp chat** buttons open bare `tel:` and
`wa.me/{digits}` links - no template needed.

## 2. Customer → merchant (4)

Opened from the shop page or Digital Parchi so the merchant immediately has
context.

| Trigger | Key | Channel | Placeholders | Default body (`en`) |
|---|---|---|---|---|
| Shop-page WhatsApp icon | `cust_shop_inquiry` | WA | `shop_name` | Hi {shop_name}, I saw your page on app.in and have a quick question. |
| Out-of-stock / custom item | `cust_item_inquiry` | WA | `shop_name`, `item_name` | Hi {shop_name}, is "{item_name}" available? |
| Post-checkout WhatsApp | `cust_order_sent` | WA | `shop_name`, `order_no`, `total`, `parchi_url` | Hi {shop_name}, I just sent order #{order_no} ({total}). Link: {parchi_url} |
| Parchi “Share screenshot” | `cust_payment_proof` | WA | `shop_name`, `amount`, `order_no`, `utr_note` | Hi {shop_name}, I have paid {amount} for order #{order_no}{utr_note}. Sharing the payment screenshot here. |

## 3. Owner → staff & referral (2)

| Trigger | Key | Channel | Placeholders | Default body (`en`) |
|---|---|---|---|---|
| Add helper / staff | `staff_invite` | WA | `shop_name`, `role_label`, `invite_url` | Hi! You've been added to {shop_name} as {role_label}. Tap to join: {invite_url} |
| Refer another business | `merchant_referral` | WA | `shop_name`, `referral_url` | I manage {shop_name}'s orders & Khata on app.in - super simple and free to start. Set up your shop page here: {referral_url} |

## 4. Platform → merchant

### Web Push (VAPID) - 7 templates

| Trigger | Key | Plan | Copy |
|---|---|---|---|
| New storefront request | `push_new_order` | Always on | New order from {customer_name} ({total}) — tap to review |
| Customer marked paid | `push_payment_claim` | Always on | {customer_name} marked {amount} paid on #{order_no} — verify UPI |
| 8:30 PM daily summary | `push_daily_summary` | Always on | Today: {cash_in} collected · {pending_orders} orders pending |
| Task / follow-up due | `push_task_due` | Always on | Reminder: {task_title} |
| Day 75 trial recap | `push_trial_day75` | Trial | 15 days left! You handled {orders} orders & {gmv} — continue to keep unlimited orders and tools |
| Renewal / grace nudge | `push_renewal_nudge` | Active / grace | Your shop page stays live — renew in 1 tap to keep unlimited tools |
| Referral reward unlocked | `push_referral_earned` | Always on | Referral credit unlocked! A shop you referred made its first payment |

### Transactional email - strictly 2

| Key | When | Subject | Body |
|---|---|---|---|
| `email_password_reset` | Password reset (email/password accounts only) | Reset your MyStore password | 15-minute reset link |
| `email_platform_invoice` | After Razorpay capture | Your MyStore receipt {invoice_no} | All-in GST receipt (SAC 998314, CGST/SGST or IGST split) |

## Engineering rules

1. **Digits-only `wa.me` numbers.** `toWaDigits()` strips `+`, spaces, dashes
   and leading zeros (`+91 98765-43210` → `919876543210`). Broadcasts
   (`storefront_share`, `storefront_picks_share`, `merchant_referral`) omit the
   recipient so WhatsApp opens the contact/Status picker.
2. **Never hijack WhatsApp link previews.** The primary `app.in` link stays in
   the body; the viral footer is plain text with no `https://`.
3. **SMS single-segment guard.** `toSmsText()` replaces `₹` → `Rs.`, em-dashes
   → `-`, curly quotes → straight, strips emoji, and only appends
   ` - via app.in` when the result stays ≤ 160 GSM-7 characters and the body
   does not already contain an app.in URL. Devanagari is kept (Hindi SMS is
   UCS-2 by nature).
4. **Programmatic footer lock.** Overrides are body-only. Client-generated
   customer messages append the footer in `buildCustomerMessage()` where the
   audience policy applies; template overrides never change it. The backend
   renderer does not append this footer.
5. **Graceful missing-data collapse.** Empty optional tokens never leave double
   spaces, empty parentheses or dangling punctuation before URL encoding.

## Adding or changing a template

1. Add/update the entry in `frontend/src/lib/templates.ts` (and the server
   default in `backend/src/app/message_templates.py` if the API renders it).
2. Call `buildCustomerMessage(key, language, variables, overrides)` at the
   trigger when the merchant's saved override is available.
3. Update this table.
4. Regenerate `backend/openapi.json` + `npm run gen:api` if the settings shape
   changed.
