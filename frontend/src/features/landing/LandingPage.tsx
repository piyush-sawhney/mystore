import {
  ArrowRight,
  BadgeCheck,
  Check,
  CloudOff,
  IndianRupee,
  ListOrdered,
  Package,
  QrCode,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Store,
  Users,
  Wallet,
  WifiOff,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useLocation, useSearchParams } from "react-router-dom";

import { api, tokenStore } from "../../api/client";
import { APP_DOMAIN, APP_NAME } from "../../lib/brand";
import { LEGAL } from "../../lib/legal";
import { cn } from "../../lib/utils";

interface PlanRow {
  plan_code: string;
  billing_interval: string;
  display_name: string;
  base_price_paise: number;
  included_seats: number;
  extra_seat_price_paise: number | null;
  period_days: number;
  kind: "base" | "addon";
  included_storage_mb: number;
}

const REFERRAL_KEY = "mystore.referral_slug";

/** Store ?ref=<shop-slug> so onboarding can credit the referring shop. */
function useReferralCapture(): void {
  const [params] = useSearchParams();
  useEffect(() => {
    const ref = params.get("ref");
    if (ref && /^[a-z0-9][a-z0-9-]{0,49}$/.test(ref)) {
      localStorage.setItem(REFERRAL_KEY, ref);
      // HttpOnly 30-day attribution cookie (the server sets it).
      void api.POST("/api/v1/public/referral-cookie", { body: { slug: ref } });
    }
  }, [params]);
}

/** /pricing and /faq are aliases of the landing page sections. */
function useSectionScroll(): void {
  const { pathname } = useLocation();
  useEffect(() => {
    if (pathname === "/pricing" || pathname === "/faq") {
      document
        .getElementById(pathname.slice(1))
        ?.scrollIntoView({ behavior: "smooth", block: "start" });
    } else {
      window.scrollTo(0, 0);
    }
  }, [pathname]);
}

function formatRupees(paise: number): string {
  return `₹${Math.round(paise / 100).toLocaleString("en-IN")}`;
}

function PlanPrice({ plan }: { plan: PlanRow }) {
  const label = plan.billing_interval === "yearly" ? "year" : "quarter";
  return (
    <p className="mt-2 flex items-baseline gap-1">
      <span className="text-2xl font-semibold tracking-tight">
        {formatRupees(plan.base_price_paise)}
      </span>
      <span className="text-[13px] text-ink-muted">/ {label}</span>
    </p>
  );
}

const FEATURES = [
  {
    icon: Store,
    title: "A shop page of your own",
    body: "Share one link on WhatsApp. Customers browse your items, send an order and track it - no app to install.",
  },
  {
    icon: ListOrdered,
    title: "Orders in one queue",
    body: "Storefront requests, walk-in bills and monthly accounts live together. Confirm, edit or decline in one tap.",
  },
  {
    icon: Users,
    title: "Khata that adds up",
    body: "Know who owes you and who has advance. Send a polite WhatsApp reminder without doing the math.",
  },
  {
    icon: Wallet,
    title: "Money without a notebook",
    body: "Record expenses, cash in and out, and see estimated profit for the month - all in plain language.",
  },
  {
    icon: Package,
    title: "Items, stock and photos",
    body: "Variants, add-ons, low-stock hints and time slots for services. Photos upload even on a slow connection.",
  },
  {
    icon: WifiOff,
    title: "Built for patchy 4G",
    body: "Keep billing in the browser when the internet drops, then sync automatically when it comes back.",
  },
] as const;

const STEPS = [
  {
    title: "Create your shop",
    body: "A name and a WhatsApp number are enough. Your page goes live immediately.",
  },
  {
    title: "Add what you sell",
    body: "Items, prices, stock and photos - or import the spreadsheet you already keep.",
  },
  {
    title: "Share your link",
    body: "Customers order from your page while you run everything from the dashboard.",
  },
] as const;

const FAQS = [
  {
    q: "Do my customers need to install an app?",
    a: "No. They open your shop link in any browser, browse your items and place an order. They can track it and see the bill from the same link.",
  },
  {
    q: "Does it work without internet?",
    a: "The workspace is built offline-first: you can keep billing and recording entries in your browser, and it syncs when you reconnect. The public shop page needs a connection.",
  },
  {
    q: "How do I get paid?",
    a: "You keep your own UPI ID and QR - money comes directly to you, not through us. The app records the payment against the order and khata.",
  },
  {
    q: "What happens after the free trial?",
    a: "You can stay on the free plan with basic limits (10 orders a month), or pick Base for unlimited orders - ₹301 a quarter or ₹1,100 a year. Your data is never deleted when a plan ends.",
  },
  {
    q: "Can my staff use it too?",
    a: "Yes. Invite helpers and give them a role - a helper never sees buying cost or profit unless you allow it.",
  },
  {
    q: "Can I take my data out?",
    a: "Always. One tap exports your customers, khata, items, orders, payments, money and tasks as CSV files - even on the free plan.",
  },
] as const;

export function LandingPage() {
  useReferralCapture();
  useSectionScroll();
  const signedIn = tokenStore.isAuthenticated();
  const [plans, setPlans] = useState<PlanRow[]>([]);
  const [interval, setInterval] = useState<"quarterly" | "yearly">("quarterly");

  useEffect(() => {
    let alive = true;
    void (async () => {
      const { data } = await api.GET("/api/v1/public/plans");
      if (alive && data) setPlans(data as unknown as PlanRow[]);
    })();
    return () => {
      alive = false;
    };
  }, []);

  const paidPlans = plans
    .filter(
      (plan) =>
        plan.kind === "base" &&
        plan.billing_interval === interval &&
        plan.plan_code.startsWith("base_"),
    )
    .sort((a, b) => a.base_price_paise - b.base_price_paise);

  return (
    <div className="min-h-dvh bg-canvas text-ink-primary">
      <header className="sticky top-0 z-30 border-b border-border-subtle bg-canvas/90 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 md:px-6">
          <Link to="/" className="flex min-h-11 items-center gap-2">
            <span className="grid h-9 w-9 place-items-center rounded-xl bg-brand-600 text-base font-semibold text-white">
              ₹
            </span>
            <span className="text-base font-semibold tracking-tight">{APP_NAME}</span>
          </Link>
          <nav className="hidden items-center gap-6 text-[15px] text-ink-secondary md:flex">
            <a href="#features" className="hover:text-ink-primary">Features</a>
            <a href="#how-it-works" className="hover:text-ink-primary">How it works</a>
            <a href="#pricing" className="hover:text-ink-primary">Pricing</a>
            <a href="#faq" className="hover:text-ink-primary">FAQ</a>
            <Link to="/tools" className="hover:text-ink-primary">Free tools</Link>
          </nav>
          <div className="flex items-center gap-2">
            {signedIn ? (
              <Link
                to="/app"
                className="inline-flex min-h-11 items-center gap-1 rounded-xl bg-brand-600 px-4 text-[15px] font-medium text-white hover:bg-brand-700"
              >
                Open app <ArrowRight className="h-4 w-4" />
              </Link>
            ) : (
              <>
                <Link
                  to="/app"
                  className="hidden min-h-11 items-center rounded-xl px-3 text-[15px] font-medium text-ink-secondary hover:bg-surface-subtle md:inline-flex"
                >
                  Try the app
                </Link>
                <Link
                  to="/login"
                  className="hidden min-h-11 items-center rounded-xl px-3 text-[15px] font-medium text-ink-secondary hover:bg-surface-subtle sm:inline-flex"
                >
                  Log in
                </Link>
                <Link
                  to="/signup"
                  className="inline-flex min-h-11 items-center gap-1 rounded-xl bg-brand-600 px-4 text-[15px] font-medium text-white hover:bg-brand-700"
                >
                  Start free <ArrowRight className="h-4 w-4" />
                </Link>
              </>
            )}
          </div>
        </div>
      </header>

      <main>
        {/* Hero */}
        <section className="mx-auto grid max-w-6xl gap-10 px-4 pb-16 pt-12 md:grid-cols-2 md:items-center md:px-6 md:pb-24 md:pt-20">
          <div>
            <p className="inline-flex items-center gap-1.5 rounded-full border border-brand-200 bg-brand-50 px-3 py-1 text-[13px] font-medium text-brand-700">
              <Sparkles className="h-3.5 w-3.5" /> Made for Indian small shops
            </p>
            <h1 className="mt-4 text-4xl font-semibold leading-[1.1] tracking-tight md:text-5xl">
              Run your whole shop from one page.
            </h1>
            <p className="mt-4 max-w-xl text-[17px] leading-relaxed text-ink-secondary">
              Orders, khata, items and money in one pocket-sized app. Your customers
              order from your own link - they never install anything.
            </p>
            <div className="mt-6 flex flex-wrap items-center gap-3">
              <Link
                to="/signup"
                className="inline-flex min-h-12 items-center gap-2 rounded-xl bg-brand-600 px-5 text-[15px] font-medium text-white hover:bg-brand-700"
              >
                Create your shop <ArrowRight className="h-4 w-4" />
              </Link>
              <Link
                to="/app"
                className="inline-flex min-h-12 items-center gap-2 rounded-xl border border-border-strong bg-surface px-5 text-[15px] font-medium text-ink-primary hover:bg-surface-subtle"
              >
                Try it without signing in
              </Link>
            </div>
            <ul className="mt-6 flex flex-wrap gap-x-5 gap-y-2 text-[13px] text-ink-muted">
              {["Free to start", "No card needed", "Works offline"].map((line) => (
                <li key={line} className="flex items-center gap-1.5">
                  <Check className="h-3.5 w-3.5 text-positive-700" /> {line}
                </li>
              ))}
            </ul>
          </div>

          {/* Pure-CSS dashboard preview - no image weight on a 4G phone. */}
          <div className="relative mx-auto w-full max-w-md">
            <div className="absolute -inset-3 -z-10 rounded-[2rem] bg-brand-50" />
            <div className="overflow-hidden rounded-2xl border border-border-subtle bg-surface shadow-card">
              <div className="flex items-center justify-between border-b border-border-subtle px-4 py-3">
                <div className="flex items-center gap-2">
                  <span className="grid h-8 w-8 place-items-center rounded-full bg-brand-50 text-xs font-semibold text-brand-700">
                    SG
                  </span>
                  <div>
                    <p className="text-[13px] font-semibold">Sharma General Store</p>
                    <p className="text-[11px] text-ink-muted">{APP_DOMAIN}/sharma-store</p>
                  </div>
                </div>
                <span className="rounded-full border border-positive-200 bg-positive-50 px-2 py-0.5 text-[11px] font-medium text-positive-700">
                  Open
                </span>
              </div>
              <div className="grid grid-cols-3 gap-2 p-3">
                {[
                  { label: "New orders", value: "4", tone: "attention" },
                  { label: "To collect", value: "₹2,450", tone: "default" },
                  { label: "Khata due", value: "₹8,120", tone: "default" },
                ].map((tile) => (
                  <div
                    key={tile.label}
                    className={cn(
                      "rounded-xl border p-2.5",
                      tile.tone === "attention"
                        ? "border-attention-200 bg-attention-50"
                        : "border-border-subtle bg-surface-subtle",
                    )}
                  >
                    <p className="text-[10px] text-ink-secondary">{tile.label}</p>
                    <p className="mt-0.5 text-base font-semibold tabular">
                      {tile.value}
                    </p>
                  </div>
                ))}
              </div>
              <div className="space-y-2 px-3 pb-3">
                {[
                  { name: "Anita", item: "2 × Atta 5kg", amount: "₹520", status: "New" },
                  { name: "Ravi", item: "1 × Milk pack", amount: "₹68", status: "Paid" },
                  { name: "Meena", item: "Monthly khata", amount: "₹1,240", status: "Due" },
                ].map((row) => (
                  <div
                    key={row.name}
                    className="flex items-center justify-between rounded-xl border border-border-subtle px-3 py-2"
                  >
                    <div>
                      <p className="text-[13px] font-medium">{row.name}</p>
                      <p className="text-[11px] text-ink-muted">{row.item}</p>
                    </div>
                    <div className="text-right">
                      <p className="text-[13px] font-semibold tabular">{row.amount}</p>
                      <p className="text-[10px] text-ink-muted">{row.status}</p>
                    </div>
                  </div>
                ))}
              </div>
              <div className="flex items-center justify-between border-t border-border-subtle bg-surface-subtle px-3 py-2 text-[11px] text-ink-muted">
                <span className="flex items-center gap-1">
                  <CloudOff className="h-3 w-3" /> 2 entries waiting to sync
                </span>
                <span>Saved on this phone</span>
              </div>
            </div>
          </div>
        </section>

        {/* Trust strip */}
        <section className="border-y border-border-subtle bg-surface">
          <div className="mx-auto grid max-w-6xl grid-cols-2 gap-4 px-4 py-6 text-[13px] text-ink-secondary md:grid-cols-4 md:px-6">
            {[
              { icon: Smartphone, label: "Runs on a ₹8,000 Android" },
              { icon: WifiOff, label: "Offline-first billing" },
              { icon: QrCode, label: "Your own UPI QR" },
              { icon: ShieldCheck, label: "Your data stays yours" },
            ].map(({ icon: Icon, label }) => (
              <p key={label} className="flex items-center gap-2">
                <Icon className="h-4 w-4 text-brand-600" /> {label}
              </p>
            ))}
          </div>
        </section>

        {/* Features */}
        <section id="features" className="mx-auto max-w-6xl scroll-mt-20 px-4 py-16 md:px-6 md:py-24">
          <div className="max-w-2xl">
            <p className="text-[13px] font-medium uppercase tracking-wide text-brand-700">
              Everything in one place
            </p>
            <h2 className="mt-2 text-3xl font-semibold tracking-tight">
              The paper register, the order book and the reminder - merged.
            </h2>
            <p className="mt-3 text-[17px] leading-relaxed text-ink-secondary">
              Every screen is built for one thumb, plain language and a phone that
              is not always online.
            </p>
          </div>
          <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {FEATURES.map(({ icon: Icon, title, body }) => (
              <div
                key={title}
                className="rounded-2xl border border-border-subtle bg-surface p-5 shadow-card"
              >
                <span className="grid h-10 w-10 place-items-center rounded-xl bg-brand-50 text-brand-700">
                  <Icon className="h-5 w-5" strokeWidth={1.75} />
                </span>
                <h3 className="mt-3 text-base font-semibold">{title}</h3>
                <p className="mt-1 text-[15px] leading-relaxed text-ink-secondary">{body}</p>
              </div>
            ))}
          </div>
        </section>

        {/* How it works */}
        <section
          id="how-it-works"
          className="scroll-mt-20 border-y border-border-subtle bg-surface-subtle"
        >
          <div className="mx-auto max-w-6xl px-4 py-16 md:px-6 md:py-24">
            <h2 className="text-3xl font-semibold tracking-tight">Live in three steps</h2>
            <div className="mt-8 grid gap-4 md:grid-cols-3">
              {STEPS.map((step, index) => (
                <div
                  key={step.title}
                  className="rounded-2xl border border-border-subtle bg-surface p-5 shadow-card"
                >
                  <span className="grid h-8 w-8 place-items-center rounded-full bg-brand-600 text-sm font-semibold text-white">
                    {index + 1}
                  </span>
                  <h3 className="mt-3 text-base font-semibold">{step.title}</h3>
                  <p className="mt-1 text-[15px] leading-relaxed text-ink-secondary">
                    {step.body}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Pricing */}
        <section id="pricing" className="mx-auto max-w-6xl scroll-mt-20 px-4 py-16 md:px-6 md:py-24">
          <div className="max-w-2xl">
            <p className="text-[13px] font-medium uppercase tracking-wide text-brand-700">
              Simple pricing
            </p>
            <h2 className="mt-2 text-3xl font-semibold tracking-tight">
              Start free. Upgrade when the shop grows.
            </h2>
            <p className="mt-3 text-[17px] leading-relaxed text-ink-secondary">
              Every paid plan includes unlimited items and orders. GST is included
              in the price you see - no surprise at checkout.
            </p>
            <div className="mt-5 inline-flex rounded-full border border-border-subtle bg-surface p-1 text-[13px] font-medium">
              {(["quarterly", "yearly"] as const).map((value) => (
                <button
                  key={value}
                  onClick={() => setInterval(value)}
                  className={cn(
                    "min-h-9 rounded-full px-4 capitalize transition-colors",
                    interval === value
                      ? "bg-brand-600 text-white"
                      : "text-ink-secondary hover:bg-surface-subtle",
                  )}
                >
                  {value}
                </button>
              ))}
            </div>
          </div>
          <div className="mt-8 grid gap-4 md:grid-cols-3">
            <div className="flex flex-col rounded-2xl border border-border-subtle bg-surface p-5 shadow-card">
              <h3 className="text-base font-semibold">Free trial</h3>
              <p className="mt-2 flex items-baseline gap-1">
                <span className="text-2xl font-semibold tracking-tight">₹0</span>
                <span className="text-[13px] text-ink-muted">for 90 days</span>
              </p>
              <ul className="mt-4 flex-1 space-y-2 text-[15px] text-ink-secondary">
                {["Full workspace", "Up to 3 team seats", "All core features"].map((line) => (
                  <li key={line} className="flex items-start gap-2">
                    <Check className="mt-0.5 h-4 w-4 shrink-0 text-positive-700" /> {line}
                  </li>
                ))}
              </ul>
              <Link
                to="/signup"
                className="mt-5 inline-flex min-h-11 items-center justify-center rounded-xl border border-border-strong bg-surface px-4 text-[15px] font-medium hover:bg-surface-subtle"
              >
                Start free
              </Link>
            </div>

            {paidPlans.map((plan, index) => (
              <div
                key={`${plan.plan_code}-${plan.billing_interval}`}
                className={cn(
                  "flex flex-col rounded-2xl border bg-surface p-5 shadow-card",
                  index === 0 ? "border-brand-200 ring-1 ring-brand-200" : "border-border-subtle",
                )}
              >
                <div className="flex items-center justify-between">
                  <h3 className="text-base font-semibold">
                    Base · {plan.billing_interval === "yearly" ? "Yearly" : "Quarterly"}
                  </h3>
                  {index === 0 ? (
                    <span className="rounded-full bg-brand-50 px-2 py-0.5 text-[11px] font-medium text-brand-700">
                      Popular
                    </span>
                  ) : null}
                </div>
                <PlanPrice plan={plan} />
                <p className="mt-1 text-[13px] text-ink-muted capitalize">
                  Billed {plan.billing_interval} · {plan.included_seats} owner seat
                  {plan.included_seats === 1 ? "" : "s"} included
                </p>
                <ul className="mt-4 flex-1 space-y-2 text-[15px] text-ink-secondary">
                  {[
                    "Unlimited confirmed orders",
                    "1 GB media storage",
                    "Every feature unlocked",
                    "Your shop page stays live",
                  ].map((line) => (
                    <li key={line} className="flex items-start gap-2">
                      <Check className="mt-0.5 h-4 w-4 shrink-0 text-positive-700" /> {line}
                    </li>
                  ))}
                </ul>
                <p className="mt-3 text-[13px] text-ink-muted">
                  Extra seats and storage from ₹{plan.billing_interval === "yearly" ? "181" : "51"}.
                </p>
                <Link
                  to="/signup"
                  className="mt-5 inline-flex min-h-11 items-center justify-center rounded-xl bg-brand-600 px-4 text-[15px] font-medium text-white hover:bg-brand-700"
                >
                  Choose Base {plan.billing_interval === "yearly" ? "Yearly" : "Quarterly"}
                </Link>
              </div>
            ))}
            {paidPlans.length === 0 ? (
              <div className="flex flex-col justify-center rounded-2xl border border-dashed border-border-strong p-5 text-[15px] text-ink-secondary">
                <IndianRupee className="h-5 w-5 text-brand-600" />
                <p className="mt-2">
                  Paid plans are shown inside the app. Start the free trial now and
                  upgrade whenever you like.
                </p>
              </div>
            ) : null}
          </div>
          <p className="mt-4 text-[13px] text-ink-muted">
            Payments are handled by Razorpay. Cancel any time - see the{" "}
            <Link to="/refund-policy" className="text-brand-600 underline">
              refund & cancellation policy
            </Link>
            .
          </p>
        </section>

        {/* FAQ */}
        <section id="faq" className="scroll-mt-20 border-t border-border-subtle bg-surface">
          <div className="mx-auto max-w-3xl px-4 py-16 md:px-6 md:py-24">
            <h2 className="text-3xl font-semibold tracking-tight">Questions, answered</h2>
            <div className="mt-6 divide-y divide-border-subtle">
              {FAQS.map((faq) => (
                <details key={faq.q} className="group py-4">
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-[15px] font-medium">
                    {faq.q}
                    <span className="text-ink-muted transition-transform group-open:rotate-45">
                      +
                    </span>
                  </summary>
                  <p className="mt-2 text-[15px] leading-relaxed text-ink-secondary">
                    {faq.a}
                  </p>
                </details>
              ))}
            </div>
          </div>
        </section>

        {/* Closing CTA */}
        <section className="mx-auto max-w-6xl px-4 py-16 md:px-6 md:py-20">
          <div className="rounded-2xl bg-brand-600 px-6 py-10 text-center text-white md:px-10">
            <h2 className="text-2xl font-semibold tracking-tight md:text-3xl">
              Your shop deserves its own page.
            </h2>
            <p className="mx-auto mt-2 max-w-xl text-[15px] text-white/80">
              Set it up in two fields. Share the link. Get back to serving customers.
            </p>
            <Link
              to="/signup"
              className="mt-5 inline-flex min-h-12 items-center gap-2 rounded-xl bg-white px-5 text-[15px] font-medium text-brand-700 hover:bg-brand-50"
            >
              Create your free shop <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
        </section>
      </main>

      <footer className="border-t border-border-subtle bg-surface">
        <div className="mx-auto grid max-w-6xl gap-8 px-4 py-10 md:grid-cols-4 md:px-6">
          <div className="md:col-span-2">
            <div className="flex items-center gap-2">
              <span className="grid h-8 w-8 place-items-center rounded-lg bg-brand-600 text-sm font-semibold text-white">
                ₹
              </span>
              <span className="text-base font-semibold">{APP_NAME}</span>
            </div>
            <p className="mt-3 max-w-sm text-[13px] leading-relaxed text-ink-secondary">
              A pocket shop-counter for Indian micro-businesses. Built to feel like
              WhatsApp and a paper register - not enterprise software.
            </p>
            <p className="mt-4 text-[13px] text-ink-muted">
              {LEGAL.entityName}
              <br />
              {LEGAL.address}
              <br />
              <a href={`mailto:${LEGAL.supportEmail}`} className="underline">
                {LEGAL.supportEmail}
              </a>
              {LEGAL.supportPhone ? <> · {LEGAL.supportPhone}</> : null}
            </p>
          </div>
          <div>
            <p className="text-[13px] font-semibold uppercase tracking-wide text-ink-muted">
              Product
            </p>
            <ul className="mt-3 space-y-2 text-[15px] text-ink-secondary">
              <li><Link to="/app" className="hover:text-ink-primary">Open the app</Link></li>
              <li><Link to="/login" className="hover:text-ink-primary">Log in</Link></li>
              <li><Link to="/signup" className="hover:text-ink-primary">Create a shop</Link></li>
              <li><Link to="/tools" className="hover:text-ink-primary">Free tools</Link></li>
              <li><a href="#pricing" className="hover:text-ink-primary">Pricing</a></li>
            </ul>
          </div>
          <div>
            <p className="text-[13px] font-semibold uppercase tracking-wide text-ink-muted">
              Legal & help
            </p>
            <ul className="mt-3 space-y-2 text-[15px] text-ink-secondary">
              <li><Link to="/privacy" className="hover:text-ink-primary">Privacy Policy</Link></li>
              <li><Link to="/terms" className="hover:text-ink-primary">Terms of Service</Link></li>
              <li><Link to="/refund-policy" className="hover:text-ink-primary">Refund & Cancellation</Link></li>
              <li><Link to="/shipping-policy" className="hover:text-ink-primary">Delivery Policy</Link></li>
              <li><Link to="/contact" className="hover:text-ink-primary">Contact Us</Link></li>
            </ul>
          </div>
        </div>
        <div className="border-t border-border-subtle">
          <div className="mx-auto flex max-w-6xl flex-col gap-2 px-4 py-5 text-[13px] text-ink-muted md:flex-row md:items-center md:justify-between md:px-6">
            <p>© {new Date().getFullYear()} {LEGAL.entityName}. All rights reserved.</p>
            <p className="flex items-center gap-1.5">
              <BadgeCheck className="h-4 w-4 text-positive-700" /> Made in India · Prices include GST
            </p>
          </div>
        </div>
      </footer>
    </div>
  );
}
