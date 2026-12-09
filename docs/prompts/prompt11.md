This specification prompt locks in the Warm Paper UI/UX Design System for React 19.3 + Tailwind CSS v4, engineered for zero-learning-curve adoption by pen-and-paper micro-businesses across budget Android phones, iOS Safari PWAs, and desktop browsers.
# Specification: Warm Paper UI/UX Design System & Frictionless Interaction Patterns (React 19.3 + Tailwind CSS v4)

## 1. Product & Design Philosophy
Design and implement the complete UI/UX design system, Tailwind CSS v4 `@theme` token layer, accessible headless primitive wrappers, responsive application shell, bottom-sheet system, and plain-language microcopy registry for a mass-volume Indian micro-business SaaS PWA.

**Target User Reality:**
- Solo owners and small teams (kirana shops, home bakers, tutors, tailors, freelancers, repair technicians) migrating directly from **pen-and-paper registers, WhatsApp chats, and spreadsheets**.
- Primarily budget Android smartphones on patchy 4G (360px–412px viewports, one-thumb usage) plus desktop/laptop browsers and iOS Safari PWAs.
- **Core UX Standard ("Feels Familiar on Tap 1"):** Borrow existing muscle memory from **WhatsApp**, **GPay/PhonePe**, and a **clean paper register**. Zero ERP jargon, zero setup walls, zero visual noise, and reversible actions everywhere so users never fear making a mistake.

**Technical Stack & Performance Budget:**
- **React 19.3** (React Compiler enabled, `<ViewTransition>` for smooth native-feeling screen changes, `useOptimistic` for offline outbox chips) + **TypeScript (`strict: true`)**.
- **Tailwind CSS v4** (CSS-first `@theme` tokens in `src/styles/tokens.css`; zero legacy `tailwind.config.js` bloat).
- **Headless Accessibility Primitives:** Radix UI or Base UI (strictly NO heavy UI suites like MUI, Ant Design, or Chakra).
- **Icons:** `lucide-react` (1.75px stroke weight, tree-shaken) + minimal inline SVG brand/WhatsApp marks.
- **Bundle Budget:** Public Storefront & Digital Parchi routes MUST ship `< 90 KB` gzipped JS total and load first paint cleanly on a throttled 3G/4G budget phone.

---

## 2. Warm Paper Color System (Tailwind v4 `@theme` Tokens)

Avoid sterile pure-white/cold-gray enterprise SaaS palettes and loud promotional gradients. Use a calm, high-contrast **Warm Paper** palette with strict semantic color discipline so a merchant can scan dues, cash inflows, and urgent requests in under 1 second.

### A. Surface, Ink & Border Tokens (WCAG AA >= 4.5:1 Verified)
Define these directly inside `@theme` in `src/styles/tokens.css`:

```css
@import "tailwindcss";

@theme {
  /* === Surfaces (Warm Paper Hierarchy) === */
  --color-canvas: #FAF8F5;          /* Warm paper page background */
  --color-surface: #FFFFFF;         /* Crisp card / sheet / register row */
  --color-surface-subtle: #F3EFE8;  /* Recessed pills, input fills, secondary chips */
  --color-surface-hover: #ECE6DC;   /* Subtle interactive press/hover */
  --color-overlay: rgb(28 25 23 / 0.45); /* Calm warm-charcoal backdrop for bottom sheets */

  /* === Ink (Warm Stone — Never Harsh #000000) === */
  --color-ink-primary: #1C1917;     /* Main titles, rupee amounts, primary copy */
  --color-ink-secondary: #57534E;   /* Labels, timestamps, subtitles */
  --color-ink-muted: #78716C;       /* Placeholders, disabled text, branding footer */
  --color-ink-inverse: #FFFFFF;     /* Text on primary / semantic solid buttons */

  /* === Borders & Dividers === */
  --color-border-subtle: #E7E2D8;   /* Standard card & list dividers */
  --color-border-strong: #D6CFC2;   /* Input outlines, active card borders */

  /* === Brand Primary (Trustworthy Deep Slate-Teal — Distinct from WhatsApp Green) === */
  --color-brand-600: #0F5C5C;       /* Primary CTA background (One per screen) */
  --color-brand-700: #0B4646;       /* Primary CTA hover/pressed */
  --color-brand-50: #EDF7F6;        /* Active tab / selected chip tint */
  --color-brand-200: #B8DFDC;       /* Focus ring / selected outline */

  /* === Strict Semantic Tokens (Never Used Decoratively) === */
  /* Positive: Money Received, Paid, Advance Credit, Available */
  --color-positive-700: #15803D;
  --color-positive-50: #ECFDF3;
  --color-positive-200: #BBF7D0;

  /* WhatsApp Action Channel (Reserved strictly for wa.me buttons) */
  --color-whatsapp-600: #16A34A;
  --color-whatsapp-700: #15803D;
  --color-whatsapp-50: #F0FDF4;

  /* Attention: New Storefront Request, Unverified UPI Claim, Low Stock, Pending Sync */
  --color-attention-700: #B45309;
  --color-attention-50: #FFFBEB;
  --color-attention-200: #FDE68A;

  /* Danger / Due: Pending Khata Due, Overdue Task, Out of Stock, Destructive Void */
  --color-danger-700: #B91C1C;
  --color-danger-50: #FEF2F2;
  --color-danger-200: #FECACA;
}

B. Color Usage Invariants
 * One Primary CTA Rule: Never place two solid --color-brand-600 buttons side-by-side on the same card or sheet. Secondary actions use --color-surface with --color-border-strong outline or ghost text.
 * Semantic Integrity:
   * --color-positive-* = Paid, Money Collected, Customer Advance (balance_paise < 0), Shop Live.
   * --color-attention-* = Needs merchant tap right now (requested order, claimed UPI payment, low_stock, offline Pending sync).
   * --color-danger-* = Customer Owes Money (balance_paise > 0), Overdue Task, out_of_stock, Cancel/Void.
   * --color-whatsapp-* = Exclusively for wa.me share/message actions so merchants spot WhatsApp buttons reflexively.
 * Light Mode Only in v1: Optimize contrast and outdoor daylight readability (shops and delivery streets) on the Warm Paper light palette rather than splitting QA effort across half-baked dark mode.
3. Typography, tabular-nums & Indian Number Formatting
A. Font Stack (Fast & Zero Layout Shift)
 * Primary UI Font: Inter Variable (self-hosted WOFF2 Latin subset, font-display: swap) with system fallback -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif.
 * Hindi / Devanagari Fallback: "Noto Sans Devanagari", system-ui loaded lazily only when Hindi templates/labels are rendered—never bloat the initial English/Hinglish storefront download.
B. Type Scale & Register Discipline
| Role | Token / Classes | Line Height | Usage |
|---|---|---|---|
| Hero Money Figure | text-2xl sm:text-3xl font-semibold tracking-tight tabular-nums | 1.15 | Today's Cash In, Total Pending Dues, Order Grand Total |
| Screen Title | text-xl font-semibold tracking-tight | 1.25 | Top bar title, Customer Name, Storefront Shop Name |
| Section / Card Title | text-base font-semibold | 1.35 | Card headers, Bottom Sheet titles, Item Names |
| Body / List Primary | text-[15px] font-normal | 1.45 | Notes, order items, message previews (readable without squinting) |
| Money Row Amount | text-[15px] font-semibold tabular-nums | 1.3 | Price tags, Khata balances, expense amounts |
| Meta / Supporting | text-[13px] font-normal text-ink-secondary | 1.35 | Timestamps, variant labels, order numbers, phone numbers |
| Badge / Pill / Tab Label | text-xs font-medium | 1.2 | Status badges, bottom nav labels, offline chip (never go smaller than 12px) |
C. Mandatory Numeric & Currency Rules
 * Always tabular-nums: Apply Tailwind's tabular-nums (font-variant-numeric: tabular-nums) on every rupee amount, quantity, stock counter, date/time, and invoice/order number via a dedicated <MoneyAmount> component so numbers align vertically like a paper ledger.
 * Indian Number Grouping (en-IN): Format paise using Intl.NumberFormat('en-IN') (e.g., ₹1,25,000, never ₹125,000). Drop trailing .00 for whole rupees (₹850 instead of ₹850.00), while keeping exact two-decimal display whenever paise is non-zero (₹850.50) or inside finalized GST tax invoices.
 * Zero-Math Input Fields: Money inputs accept whole rupees or decimals naturally and convert cleanly to integer paise on blur/submit (Math.round(val * 100)), using inputMode="decimal" on mobile so the numeric keypad opens immediately.
4. Spacing, Touch Ergonomics & 4-Tab Responsive Shell
A. One-Thumb Mobile Ergonomics
 * Minimum Touch Target: Every tappable button, icon action (WhatsApp/Call/SMS), checkbox, and pill MUST be at least 44px × 44px (min-h-11 min-w-11), with >= 8px gap between adjacent icon buttons to prevent mis-taps on 360px screens.
 * Radii & Elevation:
   * Cards & Sheets: rounded-2xl (16px) with crisp 1px solid var(--color-border-subtle) and ultra-subtle warm shadow (shadow-[0_1px_2px_rgba(28,25,23,0.04)]).
   * Inputs & Primary Buttons: rounded-xl (12px), height 44px–48px (h-11 / h-12).
   * Status Badges & Filter Pills: rounded-full.
 * Safe Areas: Respect env(safe-area-inset-top) and env(safe-area-inset-bottom) for iOS standalone PWA mode and Android gesture bars.
B. 4-Tab Responsive Workspace Shell (No 25-Item ERP Sidebars)
Mobile Layout (< 768px)
 * Sticky Compact Top Bar (h-14):
   * Left: Shop switcher trigger / Page title.
   * Right: Always-accessible Share Page pill button (with WhatsApp/Share icon) + Shop Avatar button (opens Settings, GST toggle, Staff, Billing, Logout).
   * Quiet Offline/Sync Banner docks cleanly right beneath the top bar only when offline or when outbox.length > 0 ("Offline • 2 entries waiting to sync").
 * Main Content Column: Single column (px-4 pt-3 pb-24, max-w-2xl mx-auto).
 * Fixed 4-Tab Bottom Navigation Bar (h-16 + safe-area-bottom):
   * Home (Shop Counter — pending requests strip, quick actions + New Bill / + Expense, today's bookings & tasks, Today's Cash In + Pending Dues summary cards)
   * Orders (Filter pills: Requests, Active, Unpaid, Done + inline WhatsApp/Call buttons)
   * Customers (Search + Khata status tabs: All, Pending Dues, Advance + 1-tap Remind)
   * Items (Catalog list + pinned My Business Page preview/share card)
   * Show subtle numeric badge dots ONLY on Home (pending requests + unverified UPI claims count) and Orders (open requests count). Never spam badges across all tabs.
   * Money (Cash In / Expenses / Est. Profit) and Tasks open cleanly from the Home summary cards without crowding the 4-tab bar.
Desktop / Tablet Layout (>= 768px)
 * Compact Left Navigation Rail (w-60, warm --color-surface with border-r border-border-subtle):
   * Top: Shop Name + Workspace Switcher + permanent Share My Page button.
   * Primary 4 items mirroring mobile (Home, Orders, Customers, Items) + 2 quiet secondary items (Money, Tasks) separated by a subtle divider, plus Settings pinned at the bottom.
 * Centered Readable Content Workspace (max-w-5xl): Never stretch forms or lists wall-to-wall across a 1920px monitor; use clean master-detail split views on lg+ (e.g., Orders list on left, Order detail pane on right) while keeping all quick creation flows in drawers/dialogs.
5. Bottom-Sheet Architecture & Key Interactive Patterns
Keep merchants anchored in context—prefer slide-up sheets over full-page navigation jumps for quick operational actions.
A. <AdaptiveSheet> Component (Mobile Bottom Sheet <-> Desktop Dialog / Side Drawer)
 * Mobile (< 768px): Slides up from bottom (rounded-t-2xl), drag handle bar at top, max height 90dvh, sticky header + sticky primary action footer above virtual keyboard, backdrop tap or swipe-down dismiss.
 * Desktop (>= 768px): Automatically renders as a centered modal (max-w-lg rounded-2xl) for short actions (Add Expense, Log Payment, Notify Sheet) or a calm right-side drawer (w-[440px]) for multi-field forms (Add Item, Quick Bill).
 * Focus & Keyboard Safety: Full focus trap, Escape to close, auto-focus primary numeric/text input on open.
B. 5 Signature Frictionless Sheets
 * 3-Field Quick-Add Sheets (Must Fit Without Scrolling on 667px Mobile Height):
   * Add Item: [Photo Tap Box] + Item Name + ₹ Price + collapsed "More details ▾" accordion (Options/Variants, Add-ons, Stock, Time Slots, Buying Cost, GST).
   * Add Expense: Large centered ₹ Amount input + 1-tap Category chips (Rent, Stock, Delivery, Utilities, Other) + UPI | Cash segmented toggle + optional "Add bill note / party ▾".
   * Log Payment (Khata / Order): Prefilled ₹ Amount (editable for partial payment) + UPI | Cash | Bank pills + optional UTR/note + single Save Payment CTA.
 * Inline Creation Without Context Loss: Inside New Bill, if a merchant searches a customer name or item that doesn't exist, offer a 1-tap "+ Add 'Rohan' as new customer" or "+ Add custom item" inline sheet that returns directly to the active bill with the new entry already selected.
 * Post-Action Notify Sheet (Non-Blocking):
   * Slides up automatically after Confirm Order, Decline, Save Order Edit, Verify Payment, Finalize Invoice, or Generate Monthly Bill.
   * Anatomy: Green checkmark title ("Order #ORD-1042 confirmed") + top-right Skip button → 1-tap language pills [ EN | Hinglish | हिंदी ] → collapsible 2-line message preview (tap to tweak) with locked muted footer preview (— Sent via app.in) → Primary WhatsApp (--color-whatsapp-600) + secondary SMS (or Copy Text if no phone). Auto-dismisses on launch.
 * Undo Toast & Reversible Confirmation:
   * Quick actions (Complete Task, Archive Item, Snooze Reminder) execute optimistically and show a 5-second bottom toast ("Task done • Undo") positioned cleanly above the bottom nav bar.
   * Financial reversals (Cancel/Reverse Khata Entry, Cancel Confirmed Order, Void Expense) use a calm confirmation sheet explaining in plain words what will happen ("This will add a reversing entry of -₹500 so your register stays accurate").
 * Offline & Optimistic Sync Indicators:
   * Outbox-queued cards display a small amber pill (Pending sync) using React 19 useOptimistic.
   * Online-required forms (Booking submit, Finalize GST Invoice) keep saving form drafts quietly to IndexedDB and turn the submit CTA into a calm disabled state: "Draft saved — tap to submit when back online".
6. Progressive Disclosure & Day-1 Simplicity Matrix
Never expose backend complexity until the merchant signals they need it:
| Feature / Domain | Day-1 Default State | Trigger That Reveals UI |
|---|---|---|
| Onboarding | 2 inputs ONLY: Business Name + WhatsApp Number | Immediate redirect to live Home + working app.in/{slug} link |
| UPI ID Setup | Hidden during signup | Inline prompt the first time merchant taps "Request Payment" or "My Business Page" |
| GST / HSN / Buyer GSTIN | feature_flags.gst = false -> 100% hidden across Catalog, Customers, Orders & Money | Merchant flips "I charge GST" toggle in Settings |
| Catalog Axes (Variants, Add-ons, Stock, Time Slots, Digital Link, Lead Time) | Collapsed inside "More details ▾" accordion on Item form | Merchant expands section and enables specific toggle |
| Buying Cost & Est. Profit | Hidden on Money Home (shows simple Cash In / Expenses first) | Merchant enters Buying Cost on at least one item (and role is Owner) |
| Staff & Roles | Hidden on Solo Free plan (max_staff = 1) | Merchant opens Settings -> Helpers / Staff or upgrades |
| Role-Based UI Redaction | Automatic via authContext.permissions | Staff never see Buying Cost, Est. Profit, Owner Drawings, UPI Settings, or Void/Cancel controls (cleanly omitted, never shown as dead locked buttons) |
| PWA Install & Push Nudge | Never shown on first page load | Triggered after first completed order or item added; on iOS Safari browser tab shows 2-step "Share -> Add to Home Screen" card instead of calling Notification.requestPermission() |
7. Plain-Language Microcopy Dictionary (Mandatory Enforcement)
Implement a centralized copy constants file (src/lib/copy.ts) and enforce these exact user-facing terms across every label, empty state, and tooltip—strictly ban ERP/accounting jargon in the merchant and customer UI:
| Internal Schema / Code Term | Banned UI Copy | Mandatory Plain-Language UI Copy |
|---|---|---|
| customer_ledger_entries | Ledger, Journal, Accounts Receivable | Khata / Statement |
| balance_paise > 0 | Receivable, Debit Balance | Pending Due (₹1,200 due) |
| balance_paise < 0 | Credit Balance, Liability | Advance (₹500 advance) |
| manual_debit / manual_credit | Post Debit / Post Credit | You Gave / You Got |
| voidLedgerEntry | Void Transaction | Reverse Entry |
| catalog_items / variants / modifiers | SKU, Catalog Matrix, Modifiers | Items, Options (e.g., Size/Weight), Add-ons |
| cost_price_paise / cogs | COGS, Unit Cost, Gross Margin | Buying Cost, Est. Profit |
| orders (status = 'requested') | Leads, Pipeline, Unprocessed Orders | New Requests |
| customer_id = NULL order | Anonymous Guest Transaction | Walk-in Cash Sale |
| order_payments (status = 'claimed') | Unreconciled Payment Claim | Customer marked Paid — Check UPI |
| recurring_plans | Subscription Billing Schedule | Regular / Monthly Bills |
| money_entries (non_operating) | Non-Operating Equity Outflow | Personal Withdrawal (Owner) / Cash Added |
| merchant_invites | Tenant RBAC Invitation | Add Helper / Staff |
| is_out_of_stock | Inventory Depleted (Blocked) | Out of Stock • Tap to inquire |
Warm, Action-Oriented Empty States (Zero Dead Blank Screens)
Every empty list renders a single calm card (no giant cartoon illustrations) with 1 sentence + 1 direct CTA:
 * Empty Items: "Add your first item with just a name and price — your shop page goes live automatically." → [+ Add First Item]
 * Empty Orders: "No orders yet. Share your page on WhatsApp or log a walk-in sale in seconds." → [+ New Bill] · [Share My Page]
 * Empty Khata Dues: "All clear! No pending dues right now."
 * Empty Tasks: "Nothing pending for today. Add a quick reminder so you never miss a follow-up." → [+ Add Reminder]
8. Customer View ("Digital Parchi") & Viral Branding Tokens
The public storefront (/:slug, /:slug/i/:itemSlug) and order tracking page (/o/:publicToken, /o/:publicToken/bill) must feel cleaner and faster than an e-commerce marketplace—like a trustworthy local shop's digital slip (parchi).
A. Public Storefront (/:slug)
 * Compact Trust Header: Shop Logo/Initials avatar + Shop Name + calm Open/Closed pill + WhatsApp icon + Call icon (rendered ONLY when show_call_button = true).
 * Effortless Browsing: Sticky horizontal category pills + search bar + crisp item cards (left thumbnail or clean text-only layout when no photo exists, bold tabular-nums price, subtle Low Stock / Out of Stock pill that NEVER disables ordering).
 * Sticky Bottom Cart Pill: Appears smoothly once >= 1 item is added ("2 items • ₹850 | Review Request →").
 * Zero-Login Request Sheet: Asks ONLY for Your Name + WhatsApp Number (plus Address/Slot only when required by selected items) → single primary button Send Request → instant confirmation screen with tracking link + optional "Send details on WhatsApp" button.
B. Digital Parchi Order Tracking (/o/:publicToken) & Printable Bill (/o/:publicToken/bill)
 * Styled like a crisp physical receipt centered on the Warm Paper canvas (max-w-md mx-auto, subtle top receipt edge/header):
   * Shop Name + Order Number (#ORD-1042) + compact 3-step horizontal progress indicator (Requested → Confirmed → Done).
   * Clean itemized list with tabular-nums right-aligned prices and bold Total / Balance Due.
   * Payment Card (when unpaid/partial): Primary Pay ₹850 via UPI button (mobile upi://pay) + inline client-rendered QR code (for desktop/second phone) + copyable UPI ID → right below, two paired actions: I've Paid (opens optional UTR sheet) and Share Screenshot on WhatsApp (--color-whatsapp-600).
   * Digital Delivery Card: Appears cleanly with a green accent ONLY once paid/₹0.
 * Printable Receipt / GST Invoice (/o/:publicToken/bill): Pure semantic HTML + @media print CSS (forces white background, pure black ink, tabular-nums, crisp borders, hides buttons, formats cleanly on both A4 and 80mm thermal printers at ₹0 server PDF cost).
C. Static Viral Self-Marketing Footer (Built Into the Design System)
 * <PlatformBrandingFooter surface="storefront | tracking | bill" merchantSlug={slug} />:
   * Controlled by plan_limits.show_platform_branding (default true on Free / ₹49/mo / ₹101/yr tiers).
   * Storefront: Quiet centered pill at page bottom (bg-surface-subtle border border-border-subtle text-ink-secondary text-xs rounded-full px-3.5 py-2): "Create your free business page on app.in →" linking to https://app.in/start?ref={slug}&src=storefront.
   * Order Tracking: Clean muted strip beneath the Digital Parchi: "Powered by app.in • Free orders & billing for small businesses" (src=tracking).
   * Printable Bill: Subtle 1-line muted footer (10px, --color-ink-muted) below the merchant signature block: "Generated with app.in" (never interferes with GSTIN or statutory invoice fields).
9. Deliverables Requested
Please generate:
 * frontend/src/styles/tokens.css: Complete Tailwind CSS v4 @theme design tokens (Warm Paper colors, typography, spacing, radii, shadows, safe-area utilities, and @media print receipt/GST invoice rules).
 * Core Design System Primitives (frontend/src/components/ui/):
   * Button.tsx (enforcing min-h-11 touch targets, primary, secondary, whatsapp, danger, ghost variants + loading state).
   * MoneyAmount.tsx (tabular-nums, Indian en-IN paise formatting, optional positive/due semantic coloring).
   * StatusBadge.tsx (strict semantic mapping for orders, payments, stock, Khata, and offline Pending sync).
   * AdaptiveSheet.tsx (mobile bottom sheet with drag handle + desktop centered modal / side drawer built on Radix/Base UI).
   * AccordionSection.tsx (calm "More details ▾" progressive disclosure wrapper).
   * EmptyStateCard.tsx & UndoToast.tsx.
 * App Shell & Signature Interaction Components:
   * WorkspaceShell.tsx (4-tab mobile bottom nav + compact desktop left rail + persistent Share Page top bar + offline/outbox status pill).
   * PostActionNotifySheet.tsx (non-blocking sheet with [ EN | Hinglish | हिंदी ] pills, editable preview, locked static branding footer line, and stateless WhatsApp/SMS/Copy actions).
   * PlatformBrandingFooter.tsx (storefront, tracking, and bill variants with referral attribution query params).
 * frontend/src/lib/copy.ts: Complete plain-language microcopy dictionary and empty-state copy registry enforcing zero ERP jargon across the entire frontend.

---

<ElicitationsGroup message="Your Warm Paper Design System prompt is ready for React 19 + Tailwind v4. What would you like to tackle next?">
  <Elicitation label="Wireframe the 4 core screens tap-by-tap (Home, Orders, Khata, Storefront)" query="Walk through the exact visual layout, component hierarchy, and tap-by-tap flows for our 4 core screens (Home, Orders/Quick Bill, Customers/Khata, and Public Storefront/Digital Parchi) using this Warm Paper design system."/>
  <Elicitation label="Write the SaaS Billing & Razorpay UPI AutoPay spec prompt" query="Let's complete the final missing spec prompt: SaaS Billing (merchant_subscriptions lifecycle, Razorpay UPI AutoPay webhooks for ₹49/mo and ₹101/yr plans, plan_limits enforcement including show_platform_branding, and gentle grace-period downgrade rules)."/>
  <Elicitation label="Compile a master prompt index & build order for coding agents" query="Create a clean master build roadmap listing every specification prompt we designed in the exact order to feed them into a coding agent from empty repo to production launch."/>
</ElicitationsGroup>
<ElicitationsGroup message="Talk about this with Gemini Live">
<Elicitation label="Try a real-time voice conversation" query="Try a real-time voice conversation" query_intent="OPEN_LIVE_MODE" />
</ElicitationsGroup>