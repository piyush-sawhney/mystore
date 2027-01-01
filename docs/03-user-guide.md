# User guide

This guide is for shop owners and their team. It explains the app screen by
screen, in plain words, with no technical background needed.

> **Golden rule:** nothing you type is ever "lost" by a wrong tap. Credit entries
> are never edited or deleted - a mistake is fixed with a **Reverse Entry**, so
> the history always adds up.

## Contents

1. [Your first five minutes](#1-your-first-five-minutes)
2. [Create your shop](#2-create-your-shop)
3. [Add your items](#3-add-your-items)
4. [Share your shop page](#4-share-your-shop-page)
5. [Take and manage orders](#5-take-and-manage-orders)
6. [The Digital Parchi](#6-the-digital-parchi)
7. [Customers and Credit](#7-customers-and-credit)
8. [Money: expenses, cash and profit](#8-money-expenses-cash-and-profit)
9. [Tasks and reminders](#9-tasks-and-reminders)
10. [Team and roles](#10-team-and-roles)
11. [Regular / monthly bills](#11-regular--monthly-bills)
12. [Your plan and billing](#12-your-plan-and-billing)
13. [Working without internet](#13-working-without-internet)
14. [Shop settings](#14-shop-settings)
15. [Common mistakes and how to fix them](#15-common-mistakes-and-how-to-fix-them)
16. [Questions shopkeepers ask](#16-questions-shopkeepers-ask)

---

## 1. Your first five minutes

1. Open the app link in your phone browser (Chrome on Android works best).
2. You land on **Home** - and you can already use it. No account is required.
   This is **local mode**: items, customers and bills are saved inside this
   browser only.
3. When you want the shareable shop page, team accounts, or a second device, tap
   **Sign in** and create an account (email + password, or Google).

Local mode is a real counter, not a demo: many shops start by billing a
customer first and signing up later. After you sign in, the app offers once to
bring your local shop into your account.

> **Android tip:** use the browser menu → *Add to Home screen*. The app then
> opens like a normal app and gets a place on your home screen. In local mode
> (before you sign in) the counter also keeps working without internet.

## 2. Create your shop

1. Sign up with your email and password (or Google).
2. Onboarding asks for your **shop name** and **WhatsApp number**, what you
   sell (products, services, or both — including subscriptions for either,
   and appointments for services), and whether you store customer addresses
   or bill other businesses (B2B). Everything can change later in Settings.
3. Your shop page is live immediately at a link like
   `https://yourdomain/shyam-kirana`. A customer can open it without any login.

You can rename the shop or change its link later in **Settings** (a link can
change once per 24 hours, and old links keep redirecting forever).

## 3. Add your items

Open **Items** → **Add item**:

| Field | What it means |
|---|---|
| Name | What the customer sees, e.g. "Chocolate truffle cake" |
| Price | Selling price in ₹ |
| Photo | Optional; one good photo sells better than five bad ones |
| Category | Optional grouping, e.g. Bakery → Cakes |
| Visibility | **Public** (on your shop page) or **Only me** (internal) |

**Buying Cost** is private. Staff never see it; the owner uses it to compute
profit.

### Choices vs extras

- **Choices** (this item only) - when the item comes in different complete
  versions (500 g / 1 kg, size S / M / L) each with its own price and stock.
  If an item has choices, a customer **must** pick one.
- **Extras** (reusable across items) - add-ons on top of the item ("extra
  cheese +₹30", "gift wrap +₹20"). They are shared groups you attach to any
  item; optional unless you mark the group as required.

A service is always your choice: appointment slots, a weekly/monthly plan,
or a plain service customers simply order ("just enquire"). Products can be
subscriptions too. If you start adding an item and close the
sheet, the draft is kept on this device — **Discard draft** starts over.

### Stock, photos and time slots

- Turn on **stock tracking** for physical items. Every sale, cancel or manual
  adjustment writes a line in the item's stock history - nothing changes
  silently.
- Items with a **time slot** (a class, a service, a repair visit) get a
  duration and appear in the Schedule; customers can book a free slot.
- A sold-out public item can show as *Out of Stock - tap to inquire* instead of
  disappearing.

## 4. Share your shop page

From **Items** (the share card) or **Settings**:

- **WhatsApp** - sends your shop link with a ready-made message.
- **QR / poster** - print a QR code for your counter, your bill book or your
  packaging.
- **Share picks** - share a few chosen items instead of the whole shop; the
  preview on WhatsApp shows exactly those items.

The shop link is the same for everyone. Your page shows only what you marked
**public**: prices, photos, and your WhatsApp number for questions.

## 5. Take and manage orders

You get orders from two places:

- **Storefront requests** - a customer added items on your shop page and sent a
  request. It appears in **Orders → New Requests**.
- **Walk-in sale** - you tap **New Order** and build the order yourself at the
  counter: add items from your catalog (or a custom item), set options, add-ons,
  time slot, an optional **Delivery date** on any item line, discount, extra
  charges, delivery mode, notes and an optional payment, then save it as an
  order or as a request. Delivery dates are set by the shop per item; customers
  do not pick a delivery date on the storefront.

### The life of an order

1. **Requested** - read it, then accept or cancel it.
2. When you accept, stock is deducted, a credit charge is added (if you bill to
   credit), and a booking slot is held.
3. **Accepted** while you make or prepare.
4. **Completed** when you hand over or finish the work.

You can mark an accepted order completed even when payment is still pending;
the payment badge shows the balance separately. Every status change asks for
confirmation before it is applied.

Completed orders can be reopened: open the completed order and use **Reopen**
to move it back to **Accepted**. Reopening does not change stock, Khata,
payments or the invoice.

Cancelling before completion frees the stock and slot again. If you cancel by
mistake, the **Undo** toast restores it immediately; after the toast expires,
open the cancelled order and use **Restore**. Restore puts the order back to
its previous status and re-applies stock, Khata and booking slots. If the
order has an invoice, the cancel dialog asks whether to **Also cancel the
invoice**: leave it off to keep the invoice active and allow restore later, or
turn it on to issue a credit note. Once the invoice is credited, the order
cannot be restored - create a new order for that customer instead. To cancel a
completed order, reopen it to Accepted first.

### Payments

- Record cash or UPI payments against the bill at any time.
- A customer can tap "I paid" from their tracking page. You then see
  **"Customer marked Paid - Check UPI"** - check your bank/UPI app, then
  **Verify** or **Reject**. Never mark it paid just because they said so.
- The bill status follows the money automatically: *Unpaid → Part Paid →
  Paid → Advance Paid*.

### GST invoice

Invoices are created through the **Mark completed** flow: when completing an
order you can choose to create a GST invoice (when GST is enabled in Settings)
or a normal bill / receipt. It includes your GSTIN, HSN codes per line and the
CGST/SGST/IGST split. Invoicing is independent of payment, so an order can be
completed and invoiced before payment is collected.

Once issued, the invoice is frozen - amounts never change, but the **Order
Note** on it stays editable. To cancel an invoice, the order must be cancelled:
in the cancel dialog you can choose **Cancel invoice**, which issues a credit
note (new number, same series) while keeping the invoice number for audit. If
you keep the invoice active when cancelling, a **Cancel invoice** action is
available on the cancelled order.

## 6. The Digital Parchi

Every order gets a tracking link (`/o/...`). The customer can:

- see the order status and payment status,
- see the latest paper-slip style receipt,
- open the printable bill / GST invoice,
- add a booking to their phone calendar (or Google Calendar),
- claim a UPI payment,
- unlock digital delivery (a file, a code, a menu card) once it is paid.

Send it in one tap. It is the "where is my order?" answer, so
your phone stays quiet.

## 7. Customers and Credit

Credit is your notebook of what each customer owes you.

- **You Gave** = the customer owes you (sale on credit, payment you made).
- **You Got** = the customer paid you (or you took something back).
- Each customer has a running balance: **Pending Due** (they owe you) or
  **Advance** (they paid ahead).

What you can do:

| Action | Why |
|---|---|
| **Statement** | A clean list of every entry - perfect to share as a screenshot |
| **Remind on WhatsApp** | Sends the due amount with a ready message |
| **Cancel entry** | Fixes a mistake (reason required); the original stays and a correction entry is added |
| **Block** | Stop taking orders from a customer who does not pay |
| **Delete customer** | Permanently removes a customer who has no orders or khata history. Customers with orders or ledger entries keep their record so past bills and statements stay intact |

Phone numbers are stored in one standard format, so the same number written
differently still matches the same customer. Tap a customer to open their own
page (balance, orders, notes, profile). There are exactly two notes: the
**Order Note** (this order only) and the **Customer Note (internal)** (team
only, on every order for that customer — editable from the order itself).
Import from contacts can pick several customers at once, with a preview
before anything is saved.

## 8. Money: expenses, cash and profit

**Money** is your daily cash diary:

- **Expenses** (the **Expenses** button) is always an expense - stock, rent,
  staff salary, chai, transport. Expenses and Payment Received have separate
  category lists; manage them in **Money → Categories**, or create a category
  right from the Expenses / Payment Received form while recording an entry.
- Every money entry can optionally be **linked to an order** and/or a
  **customer**. Picking an order fills the customer from that order; a
  cancelled order is allowed but shows a warning. Linked entries appear on the
  order (for owners and managers) so you can reconcile what moved against it.
- **Payment Received** (the **Payment Received** button on the Money page,
  owner/manager only) records a payment received that is not an order payment,
  such as cash you added to the shop. It uses the same form as Expenses, with
  its own category list, and counts in Cash In and Other income.
- Payments against an order are logged from the order itself (or verified from
  a customer's "I paid" claim) - that is the normal way money comes in.
- **Personal Withdrawal (Owner)** - you take money home. This is *not* an
  expense and never reduces profit.
- **Est. Profit** - confirmed sales (without GST) − buying cost of sold items −
  operating expenses. It is an estimate for decisions, not a tax filing.

## 9. Tasks and reminders

**Tasks** holds quick reminders: "call Ramesh about the 500 due", "order
packaging", "close the shop". A repeating task creates the next one when you
complete it. You can also get browser notifications for reminders you allow.
For a customer with money due, use **Set credit follow-up** to add a reminder
linked to them without retyping their name. On a due or overdue task, choose
**Later today**, **Tomorrow**, or **Next week** to move it quickly; a scheduled
reminder keeps its time when moved to another day. If its time has already
passed, **Later today** reschedules it for 30 minutes from now.

## 10. Team and roles

Open **Team** and tap **Invite**. You get a one-time link to send on
WhatsApp; the other person opens it at `/join/...` and sets their own password.

| Role | Can do | Cannot do |
|---|---|---|
| **Owner** | Everything, including billing, team, profit, dangerous actions | Nothing is hidden |
| **Manager** | Run the shop: items, orders, credit, staff management | Change the shop, billing, see profit |
| **Staff** | Take orders, read items, collect credit payments, verify payments, do assigned tasks | Invite people, change settings, see profit or buying cost |

The person's role is checked on the server for every action - hiding a button
is not the security.

## 11. Regular / monthly bills

For tiffin plans, classes or memberships, set up a **recurring plan**
on an order — or directly from **Orders → Bills due → New subscription**
(pick a customer, attach a product or service item or price it freely).
Plans appear under **Regular / Monthly Bills** with a next due date;
**Generate** creates the next order in one tap, so you do not rebuild the same
bill every month. Every recurring line on an accepted order gets its own plan.

## 12. Your plan and billing

- Every shop starts with a 90-day free trial (plus 90 bonus days once, at your
  10th accepted order within a quarter), then the free Micro plan or Base
  (₹301/quarter or ₹1,100/year). Extra seats and storage are optional add-ons.
- **Billing** shows your plan, payments and GST invoices for the app itself.
- Your shop data is yours: **Settings → Export** downloads a full copy at any
  time, on every plan.

## 13. Working without internet

What works offline depends on whether you have signed in:

- **Local mode (no sign-in):** items, customers and orders are saved only in
  this browser, so the counter keeps working without internet with the same
  New Order flow (items, options, customer, discount, charges, notes and
  payment). This data stays on this device — it is not backed up on the server
  — until you sign in and choose to import it into your account.
- **Signed-in workspace:** needs an internet connection. The installed app
  may still open offline, but lists won't load and changes can't be saved,
  and nothing is queued to sync later. Wait for the connection (the app
  shows "You're offline") and try again. Losing the connection does not
  sign you out: the app reloads your shop when you're back online.
- **Public shop page:** always needs internet, for customers too.

Keep the app installed (Add to Home screen) for one-tap access. Customers
can install your shop page from its **Add app** button — it lands on their
home screen with your shop name and logo, opening your page.

## 14. Shop settings

**Shop settings** holds your shop profile and page together. Sections, in order:

- **Basic Shop Detail** — name, number, tagline, description, Google review
  link, shop page link and shop address. The shop page link is shown read-only
  as your full public URL with a small edit button; editing opens a highlighted
  panel where you set the link shown to customers. The shop address has a
  toggle: turning it on reveals the address details (area/locality only or full
  address).
- **Links** — website/Instagram/Google Maps links shown on your page.
- **What you offer** — products, services and subscriptions.
- **Customers** — save addresses, B2B billing (customer GSTIN).
- **Payment setup** — UPI details, UPI QR and lock controls, GST details and
  invoice prefix. Legal name is asked only when "I charge GST" is on. The UPI
  security note is highlighted.

Opening hours and appointment books live on their own **Appointment settings**
page, opened with one tap from **Appointment settings** in the menu. It holds
the appointment booking switch, the show/hide option and weekly opening hours
(if "Show opening hours on my page" is on, at least one day must have hours;
the default for a day is 09:00–21:00), and appointment books and capacity. The
**Appointments** menu entry opens the day/month schedule directly. Turning
appointments off is blocked while active appointment items exist — archive them
first.

Security, App & notifications, Appearance and Sign out are not part of Shop
settings. Appearance and Sign out are in **Quick settings** (Appearance opens
the theme options inline).

The menu starts with the **Shop open** switch, then (when appointments are
enabled) an Appointments section with **Appointments** and **Appointment
settings**, then **Quick settings**: Shop settings, Appearance, Message
templates, Export data, Plan & Billing and Team. The Quick settings header
shows the shop logo, full shop name and an edit icon (the name is never
truncated); signing out is at the bottom. Message templates and the other
Quick settings open outside Shop settings. In Message templates you edit only
the message body — the shop name header, event label, link line and app credit
are added automatically and cannot be changed. Turning appointments off is
blocked while active appointment items exist — archive them first.

**Export data** opens a page where you pick a time period (all time, presets
or custom dates) and download one ZIP with UTF-8 CSV files: customers, khata,
items, orders, order items, payments, money entries, tasks and appointments.
Transactions are limited to the chosen period (in your shop timezone);
customers and items are always exported in full. The export is free on every
plan.

## 15. Common mistakes and how to fix them

| Mistake | Fix |
|---|---|
| Wrong credit amount | **Cancel entry** (reason required), then enter the correct one |
| Wrong payment marked verified | Cancel the payment with a reason; never edit the ledger |
| Wrong item price on a bill | Edit the order *before* it is completed or invoiced |
| Customer says "I paid" but you see no money | Check UPI, then **Reject** - do not verify blindly |
| Team member sees too much | Change their role in Team (Staff hides buying cost and profit; Manager hides profit) |

## 16. Questions shopkeepers ask

**Does it work without internet?** Partly. The no-sign-in counter saves to
this browser and works offline (sign in later to import it). The signed-in
workspace and your public shop page need a connection, and nothing is queued
to sync later.

**Can a customer change my shop page?** No. They can only browse and send a
request; nothing is confirmed until you confirm it.

**Who can see my customers' phone numbers?** Only your shop's team. The public
shop page never shows the customer list.

**What happens if I delete an item?** Past bills stay correct: each bill kept a
snapshot of the name, price and tax at sale time.

**Is my data only in my phone?** In local mode, yes. After you sign in, it is in
your shop account on the server - and you can export it any time.

**Can two people use the same shop?** Yes - invite team members; each has their own
login and role.
