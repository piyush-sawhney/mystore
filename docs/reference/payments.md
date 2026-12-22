# Payments & Razorpay

Two money flows, kept strictly apart:

| Flow | Who pays | Who receives | Integration |
|---|---|---|---|
| **Platform subscription** | Shop owner pays for the Base plan / add-ons | The platform | Razorpay one-time Orders (this document) |
| **Shop sales** | A customer pays a shop | The shop's own UPI / cash | The shop's UPI ID and QR - the platform never touches the money |

The platform is a software tool. It is not a marketplace, delivery carrier or
payment aggregator for merchant-customer transactions, and it holds no
customer wallet or stored-value balance.

## Plans & 3 knobs

All features are unlocked on every plan. Only three limits exist: **monthly
confirmed orders**, **media storage** and **team seats**. Prices live in
`billing_plans` (versioned rows), never in application code.

| Plan / add-on | Code | Price |
|---|---|---|
| Free trial (90 + 90 days) | `trial_90_plus_90` | ₹0 |
| Micro Free | `micro_free` | ₹0 (10 orders/month, 25 MB, owner seat) |
| Base quarterly | `base_qtr_v1` | ₹301 |
| Base yearly | `base_yr_v1` | ₹1,100 |
| Extra seat quarterly / yearly | `seat_qtr_v1` / `seat_yr_v1` | ₹51 / ₹181 |
| Extra 2 GB quarterly / yearly | `storage_2gb_qtr_v1` / `storage_2gb_yr_v1` | ₹101 / ₹351 |

The trial gets +90 bonus days once, automatically, when the shop confirms its
10th order (configurable in `platform_billing_config`).

## What is implemented

```text
Browser                          FastAPI                         Razorpay
  │  POST /billing/checkout        │                               │
  ├───────────────────────────────►│  quote + invoice (pending)    │
  │                                │  POST /v1/orders (Basic auth)  │
  │                                ├──────────────────────────────►│
  │   { order_id, key_id, amount }  │                               │
  │◄───────────────────────────────┤                               │
  │  checkout.js opens ────────────────────────────── UPI / card ──►│
  │  handler(payment_id, order_id, signature)                       │
  │  POST /billing/checkout/verify  │  HMAC + GET /v1/payments/{id}  │
  ├───────────────────────────────►├──────────────────────────────►│
  │                                │  webhook payment.captured     │
  │                                │◄──────────────────────────────┤
  │  poll GET /billing/payments/id  │  settle invoice + grant period│
  │◄───────────────────────────────┤                               │
```

- The **Key Secret stays on the server**; the browser only gets the Key ID.
- The browser callback is never trusted alone: `POST /billing/checkout/verify`
  checks `HMAC-SHA256(order_id + "|" + payment_id, key_secret)` and then
  confirms the payment with Razorpay's Fetch Payment API.
- The **signed webhook is the source of truth** for granting a plan. Events are
  idempotent by `x-razorpay-event-id`, amounts are checked against the invoice,
  and every event is audited in `billing_webhook_events`.
- Orders use `capture: "automatic"`.
- Referral credits are applied **before** the Razorpay order: `subtotal -
  LEAST(credit balance, subtotal)`. A ₹0 total skips Razorpay and activates
  through a security-definer function.
- Every paid invoice queues a row in `billing_invoice_deliveries`; the app
  serves the invoice download today, and an email/PDF provider can consume the
  outbox later.

## Configuration

```bash
# backend/.env
RAZORPAY_KEY_ID=rzp_test_xxxxxxxxxxxx
RAZORPAY_KEY_SECRET=xxxxxxxxxxxxxxxxxxxxxxxx
RAZORPAY_WEBHOOK_SECRET=a-long-random-string-at-least-32-chars
# Dormant unless you re-enable UPI AutoPay:
RAZORPAY_AUTOPAY_ENABLED=false
RAZORPAY_PLAN_IDS={"base_qtr_v1:quarterly":"plan_..."}
```

| Variable | Meaning |
|---|---|
| `RAZORPAY_KEY_ID` | Public Key ID (`rzp_test_…` in sandbox, `rzp_live_…` live). |
| `RAZORPAY_KEY_SECRET` | Server-only secret for Basic auth and checkout signatures. |
| `RAZORPAY_WEBHOOK_SECRET` | Secret set on the webhook in the Razorpay Dashboard. |
| `RAZORPAY_AUTOPAY_ENABLED` | `false` by default: the product uses one-time payments. |
| `RAZORPAY_PLAN_IDS` | Only used when AutoPay is re-enabled. |

Without keys in a non-production environment, checkout creates a `local_…`
order (`provider: "local"`) so the rest of the flow can be developed. In
production, missing keys return `PAYMENTS_NOT_CONFIGURED` (503).

Platform GST identity and trial/referral knobs live in the
`platform_billing_config` table (single row), not in application code.

## Sandbox (test mode)

Razorpay has **no separate sandbox URL**. Use the same API base
(`https://api.razorpay.com/v1`) with keys generated while the Dashboard is in
**Test Mode**. No money moves.

1. Create an account at <https://dashboard.razorpay.com> and switch the
   Dashboard toggle to **Test Mode**.
2. Account & Settings → API Keys → Generate Key. Put the `rzp_test_…` Key ID
   and secret in `backend/.env`, then restart the API.
3. Account & Settings → Webhooks → Add New Webhook:
   - URL: `https://<your-public-host>/api/v1/webhooks/razorpay`
   - Secret: the same value as `RAZORPAY_WEBHOOK_SECRET` (32+ random chars)
   - Events: `payment.authorized`, `payment.captured`, `payment.failed`,
     `order.paid`, `refund.created`, `refund.failed`, and (only if AutoPay is
     enabled) the `subscription.*` events.
   - Test mode asks for the default OTP **754081** when creating, editing or
     deleting a webhook.
   - Webhooks must be public HTTPS on port 80/443. For local development use a
     tunnel (`cloudflared tunnel --url http://localhost:8000` or ngrok).
4. Test instruments:

   | Method | Value | Result |
   |---|---|---|
   | UPI | `success@razorpay` | Payment succeeds |
   | UPI | `failure@razorpay` | Payment fails |
   | UPI | `pending@razorpay` | Stays pending - exercises webhooks |
   | Visa debit | `4100 2800 0000 1007` | Success (future expiry, random CVV) |
   | Mastercard credit | `5555 5100 0008 1006` | Success |
   | Visa | `4100 2800 0006 0003` | Declined |

### What sandbox cannot test

Real saved cards/UPI VPAs, real mandate approval in a bank app, UPI Intent app
switching, real SMS/email, settlements and analytics are live-only.

## Testing the webhook without Razorpay

In a non-production environment with **no** `RAZORPAY_WEBHOOK_SECRET`, the
signature check is intentionally skipped. Every event still needs a unique id:

```bash
curl -X POST http://localhost:8000/api/v1/webhooks/razorpay \
  -H 'content-type: application/json' \
  -H 'x-razorpay-event-id: evt-local-001' \
  -d '{
    "event": "payment.captured",
    "payload": {"payment": {"entity": {
      "id": "pay_local_001",
      "order_id": "<razorpay_order_id from checkout>",
      "amount": 30100,
      "method": "upi",
      "notes": {"billing_payment_id": "<invoice id from checkout>"}
    }}}
  }'
```

Replaying the same event id returns `{"status":"duplicate"}`. A failed
processing attempt returns HTTP 500 so Razorpay retries it; the retry is safe
because the event row is keyed by the provider event id.

## Go-live checklist

- [ ] Razorpay account activated (KYC) and **live** keys generated.
- [ ] Website has working Terms, Privacy, Refund & Cancellation, Delivery and
      Contact pages, linked in the footer (Razorpay reviews these).
- [ ] Pricing is visible publicly and matches checkout.
- [ ] Support email/phone and the legal entity/address are filled in
      (`VITE_LEGAL_*`).
- [ ] Live webhook points at `/api/v1/webhooks/razorpay`, secret set, events
      subscribed.
- [ ] `platform_billing_config` has the correct GST registration, state code,
      legal name and GSTIN (or GST left off for a Bill of Supply).
- [ ] Automatic capture enabled.
- [ ] Razorpay webhook IPs allowed by the firewall (fetch the current list from
      Razorpay's "IPs and Certificates" page at launch).
- [ ] One live canary payment made and refunded before announcing.

## Troubleshooting

| Symptom | Likely cause |
|---|---|
| `PAYMENTS_NOT_CONFIGURED` | Keys missing in `backend/.env`, or the app was not restarted. |
| `PAYMENT_SIGNATURE_INVALID` | Wrong Key Secret, or a tampered checkout response. |
| `PAYMENT_ORDER_MISMATCH` / `PAYMENT_AMOUNT_MISMATCH` | Payment belongs to another order, or the price changed mid-checkout. |
| Invoice stays `pending` | Webhook not delivered. Check the Razorpay webhook logs, the tunnel and `billing_webhook_events`. |
| `MONTHLY_ORDER_LIMIT_REACHED` | Free plan hit 10 confirmed orders this month - upgrade; the shop page still accepts requests. |
| `STORAGE_QUOTA_EXCEEDED` | Media usage is over the plan quota - upgrade or delete old photos. Existing photos stay live. |
| `INSUFFICIENT_CREDITS` | The credit balance changed between checkout and settlement - retry. |
