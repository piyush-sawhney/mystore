import { ArrowRight, ReceiptText, QrCode } from "lucide-react";
import { Link } from "react-router-dom";

import { APP_NAME } from "../../lib/brand";

const TOOLS = [
  {
    to: "/tools/upi-bill-maker",
    icon: ReceiptText,
    title: "UPI bill maker",
    body: "Make a clean digital parchi with a UPI QR. Print it or save it as a PDF.",
  },
  {
    to: "/tools/shop-qr-poster",
    icon: QrCode,
    title: "Shop QR poster",
    body: "Create a counter standee or WhatsApp status card with your shop QR.",
  },
] as const;

export function ToolsIndex() {
  return (
    <div className="min-h-dvh bg-canvas px-4 py-8 text-ink-primary">
      <div className="mx-auto max-w-2xl">
        <header className="flex items-center justify-between">
          <Link to="/" className="text-[15px] font-semibold">
            {APP_NAME}
          </Link>
          <Link to="/signup" className="text-[13px] font-medium text-brand-600 underline">
            Create your shop
          </Link>
        </header>
        <h1 className="mt-8 text-3xl font-semibold tracking-tight">Free shop tools</h1>
        <p className="mt-2 text-[15px] text-ink-secondary">
          No account needed. Everything runs in your browser and nothing is uploaded.
        </p>
        <div className="mt-6 grid gap-3 sm:grid-cols-2">
          {TOOLS.map(({ to, icon: Icon, title, body }) => (
            <Link
              key={to}
              to={to}
              className="group rounded-2xl border border-border-subtle bg-surface p-5 shadow-card transition hover:border-brand-200"
            >
              <span className="grid h-10 w-10 place-items-center rounded-xl bg-brand-50 text-brand-700">
                <Icon className="h-5 w-5" strokeWidth={1.75} />
              </span>
              <h2 className="mt-3 flex items-center gap-1 text-base font-semibold">
                {title}
                <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
              </h2>
              <p className="mt-1 text-[15px] leading-relaxed text-ink-secondary">{body}</p>
            </Link>
          ))}
        </div>
        <div className="mt-8 rounded-2xl bg-brand-600 p-5 text-center text-white">
          <p className="text-[15px] font-medium">
            Keep items, Khata and orders in one place after you try the tools.
          </p>
          <Link
            to="/signup"
            className="mt-3 inline-flex min-h-11 items-center rounded-xl bg-white px-4 text-[15px] font-medium text-brand-700"
          >
            Create your free shop in 60s →
          </Link>
        </div>
      </div>
    </div>
  );
}
