# How the app works

## In plain words

MyStore is a pocket shop-counter for small Indian businesses - a kirana store,
a home baker, a tutor, a tailor, a repair technician. Instead of juggling a
paper register, a WhatsApp order book, and a notebook of who owes what, the
owner gets one app:

- a **shop page** customers can open from a WhatsApp link,
- an **order book** for requests, walk-in sales, payments and invoices,
- a **Khata** (the traditional Indian credit ledger) for "who owes me",
- a simple **money diary** for expenses and profit,
- and **team** accounts (owner / manager / staff) so a second person can use the same shop.

Everything is built for a ₹8,000 Android phone on patchy 4G, with one thumb.

> **In plain words:** it is the paper register, the order WhatsApp and the
> payment reminder, merged into one app that a shopkeeper can learn in minutes.

## Who uses it

| Person | What they do |
|---|---|
| **Merchant owner** | Sets up the shop, adds items, takes orders, records payments, manages the team and billing. |
| **Manager / staff** | Uses the shop day to day. The role decides what they can see (staff never see buying cost or profit; managers also never see profit). |
| **Customer (no login)** | Opens the shop link, browses items, sends an order request, tracks it, claims a UPI payment. |

## The moving parts

```mermaid
flowchart LR
    subgraph Client["On the phone / desktop"]
        PWA["React 19 PWA<br/>workspace · storefront · tracking"]
        SW["Service worker<br/>precached app shell"]
        PWA --- SW
    end

    subgraph Server["FastAPI backend"]
        API["JSON API<br/>/api/v1"]
        OG["OG/SPA pages<br/>/ :slug · /o/:token · /app"]
        WORKER["Background worker<br/>reminders · billing · sweeps"]
        API --- WORKER
    end

    subgraph Data["Data & services"]
        PG[("PostgreSQL 19<br/>RLS tenant isolation")]
        R2[("Cloudflare R2<br/>item photos")]
        RZP["Razorpay<br/>payments + webhooks"]
        WA["WhatsApp / SMS<br/>deep links"]
    end

    PWA -->|HTTPS JSON| API
    OG --> PWA
    API --> PG
    WORKER --> PG
    API --> R2
    RZP -->|signed webhook| API
    PWA -.->|"wa.me links"| WA
    WORKER -.->|Web Push| PWA
```

| Piece | Technology | Lives in |
|---|---|---|
| Web app | React 19, TypeScript (strict), Tailwind CSS v4, Vite, PWA service worker | `frontend/` |
| API server | Python 3.14, FastAPI, Pydantic v2, psycopg 3 | `backend/src/app/` |
| Database | PostgreSQL 19, 38 tables, forced Row-Level Security | `backend/db/migrations/` |
| Background work | A small asyncio cron loop (no Redis/Celery) | `backend/src/app/worker/` |
| File storage | S3-compatible bucket (Cloudflare R2) with presigned uploads | `backend/src/app/domains/catalog/` |
| Payments | Razorpay orders + HMAC-verified webhooks | `backend/src/app/domains/billing/` |

## What the app can do

```mermaid
mindmap
  root((MyStore))
    Shop setup
      Short onboarding (shop, offerings, customers)
      Public shop page
      Change your link
    Catalog
      Items and categories
      Variants, add-ons
      Stock tracking
      Photos
      Time slots
    Selling
      Walk-in bill
      Storefront requests
      Confirm, edit, complete
      GST invoice
      Recurring bills
    Khata
      You gave / you got
      Pending due / advance
      Reverse an entry
      WhatsApp reminder
    Money
      Expenses and income
      Cash in / out
      Estimated profit
    Team
      Invite team members
      Owner, manager, staff
    SaaS billing
      Free trial
      Shagun plans
      GST invoice
      1-tap data export
```

### Options vs add-ons

- A **variant** is a complete configuration of the item (size, weight, duration,
  colour) with its own price, stock and duration. If an item has any active
  variant, one **must** be chosen - customers, walk-in bills and the order
  editor all follow the same rule.
- A **modifier / add-on** sits on top of a usable base item ("extra cheese",
  "gift wrap"). It is optional unless its group is marked required or has a
  minimum selection.
- Items with nothing to configure just use their base price.

## The main screens

| Web path | Screen | Who sees it |
|---|---|---|
| `/login`, `/signup` | Sign in / create account | Anyone |
| `/onboarding` | Create the shop (name, WhatsApp, what you sell) | New owner |
| `/join/:token` | Accept a team invite | Invited person |
| `/app` | Redirects to `/app/orders` (the main page). Opens in **local mode** (no account) with an optional sign-in. | Everyone |
| `/app/today` | Today summary: tappable count cards (pending requests, claims, today's orders/sales, meetings, active/unpaid, dues) that deep-link to the work screens | Team |
| `/app/orders` | Orders (main page): requests/active/done/cancelled, unpaid toggle, claims section, new orders | Team |
| `/app/customers` | Khata: dues, advances, statements | Team |
| `/app/items` | Catalog + "my business page" share card | Team |
| `/app/appointments` | Day timeline and month calendar for appointments, blocking time and rescheduling | Team |
| `/app/appointments/settings` | Appointment booking switch, opening hours and appointment books | Team |
| `/app/money` | Expenses / Payment Received entry, cash ledger, with a Categories sheet and an owner-only Finance tab (profit, GST) | Team (Categories owner/manager; Finance tab owner-only) |
| `/app/tasks` | Reminders and repeating tasks | Team |
| `/app/settings` | Shop details, UPI, GST, slug, security, notifications | Team |
| `/app/message-templates` | Chat/SMS wording overrides, opened from Quick settings | Team (edit needs `storefront.write`) |
| `/app/export` | Download the shop's data as CSV files in a ZIP for a chosen time period | Owner/manager (`subscription.manage`) |
| `/app/team` | Team members and invites | Owner/manager |
| `/app/billing` | Plan, payments, GST bills | Owner |
| `/:slug` | Public shop page | Customers |
| `/o/:token` | Order tracking ("Digital Parchi") | Customer with the link |
| `/o/:token/bill` | Printable receipt / GST invoice | Customer with the link |

> **No login wall:** opening the app without an account lands on a fully usable
> local counter. Items, customers, Khata and orders live in the browser
> (IndexedDB) and never leave the device. Signing in is optional: it unlocks the
> server-backed workspace, the shareable shop page, team accounts and billing. After
> signing in, the app offers once to import the local shop into the account and
> clears the browser copy only after a clean import.

## A core journey: from shop link to paid order

```mermaid
sequenceDiagram
    actor C as Customer
    participant S as Storefront
    participant A as API
    participant D as PostgreSQL
    actor M as Merchant

    C->>S: Opens /:slug (WhatsApp link)
    S->>A: GET /api/v1/public/s/:slug
    A->>D: Read public catalog (private fields never leave the DB layer)
    D-->>A: Public items, categories, shop info
    A-->>S: Public DTO
    C->>S: Adds items, taps "Send Request"
    S->>A: POST /api/v1/public/s/:slug/orders
    A->>D: Create order + soft-hold slot + find/create customer
    A-->>S: Order number + tracking token
    S-->>C: Tracking link
    M->>A: Confirms the order in /app/orders
    A->>D: Deduct stock, add Khata charge, spawn recurring bill
    C->>A: POST /api/v1/public/o/:token/claim
    A->>D: Record "customer says they paid"
    M->>A: Verifies the UPI claim
    A->>D: Mark payment verified, recompute paid status
    C->>A: GET /api/v1/public/o/:token
    A-->>C: Paid + digital delivery unlocked
```

## Money, in plain words

- All money is stored as **integer paise** (₹1 = 100 paise). Floating-point
  rupees are never trusted, because 0.1 + 0.2 is not 0.3 in a computer.
- The UI formats paise the Indian way: **₹1,25,000**, never ₹125,000.
- **Khata** has two directions: *You Gave* (customer owes you) and *You Got*
  (they paid). A running balance is kept per customer.
- A ledger entry is **never edited or deleted**. Mistakes are fixed by adding a
  mirror-image **reversal** entry, so the history always adds up.
- **Estimated profit** = confirmed sales (without GST and deposits) − buying
  cost of items sold − operating expenses. Personal withdrawals are shown
  separately and never reduce profit.
- **Expense categories** are just labels for grouping. Every shop starts with
  four (Stock, Rent, Staff, Other Expense); the owner can add, hide or delete
  them from the Categories sheet on the Money page, and an entry never needs
  one. Payment Received has its own separate category list.
- **Expenses are only expenses.** Money comes in from order payments (logged
  on the order or confirming a customer's "I paid" claim) or from the separate
  **Payment Received** action on the Money page (owner/manager). The Expenses
  form never records a payment received.
- A money entry (Expenses or Payment Received) can optionally be **linked to an
  order and/or a customer**. Linked entries are listed on the order for owners
  and managers so an order's money can be checked against it.

## Team roles, in plain words

| Role | Can do | Cannot do |
|---|---|---|
| **Owner** | Everything: settings, billing, team, profit, cost price, dangerous actions | Nothing is hidden |
| **Manager** | Run the shop: items, orders, Khata, staff management | Change the shop, billing, profit, personal money |
| **Staff** | Take orders, read items, collect Khata payments, verify payments, tasks assigned to them | Invite people, change settings, see profit or buying cost |

The backend checks permissions on every request (`backend/src/app/middleware/rbac.py`),
and the UI simply does not render what the person cannot use.

## Safety and privacy

- **Every shop's rows are isolated in the database** using PostgreSQL
  Row-Level Security. Even if the API forgot a `WHERE merchant_id = ...`, the
  database would return nothing. The API connects as three low-privilege roles
  (`app_runtime`, `app_worker`, `app_admin`) - never as a superuser.
- **Public pages get a stripped view.** Cost price, internal notes, customer
  lists and digital delivery links never appear in the storefront or tracking
  responses until an order is paid.
- **Passwords** are hashed with Argon2; sessions are short-lived access tokens
  plus rotating refresh tokens.
- **Payments** are only marked paid by the merchant verifying them, or by a
  Razorpay webhook whose HMAC signature checks out.
- **Admin endpoints** are limited to platform admins and audit every action.

## Live order updates

The merchant Home and Orders views check for new storefront orders about every
15 seconds while their tab is visible. The check uses a tenant-scoped,
indexed latest-order marker; a changed marker refreshes the order list and
pending-order summary. Web Push remains the background alert path.

Polling load depends on active browser tabs, not registered shops: 1,000 active
tabs produce about 67 HTTP checks per second on average; each check still uses
normal workspace authorization, so this is not a database-query estimate.
Reconsider SSE if measured polling/database cost exceeds the service budget or
updates need to arrive faster than the polling interval. SSE would also require
shared event fan-out across API instances; it is not currently configured.

## The API at a glance

The API is documented automatically by FastAPI at `/api/v1/docs` (in
non-production) and described by `backend/openapi.json`. It is grouped by tag:

| Tag | Area |
|---|---|
| `auth` | Register, login, Google, refresh, logout, me, push subscriptions |
| `merchants` | Onboarding, settings, slug, team and invites |
| `catalog` / `catalog-public` | Items, categories, variants, stock, modifiers, media, slots |
| `customers` | Khata customers, ledger, block, reminder, summary |
| `orders` / `orders-public` | Workspace orders, invoices, payments, recurring plans; public requests and tracking |
| `money-tasks` | Expenses, cashflow, profit, tasks and today's queue |
| `billing` / `billing-public` / `billing-webhook` | Plans, checkout, seats, payments, export, Razorpay |
| `admin` | Founder admin: merchant list/detail, entitlements, audit |
| `ops` | `/healthz` and `/readyz` |

Errors follow one shape everywhere (RFC 9457 "problem details"):
`application/problem+json` with `type`, `title`, `status`, `detail`,
`instance` and a stable machine-readable `code`.

## Where to go next

- The tables behind these features: [Data model and entities](01-data-model.md)
- Using the app as a shopkeeper: [User guide](03-user-guide.md)
- Running it on your machine: [Local development](04-local-development.md)
- Putting it on a server: [Deployment](05-deployment.md)
