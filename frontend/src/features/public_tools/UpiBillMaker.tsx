import { Plus, Printer, Trash2 } from "lucide-react";
import { QRCodeCanvas } from "qrcode.react";
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";

import { APP_NAME } from "../../lib/brand";

interface BillLine {
  id: number;
  name: string;
  qty: string;
  price: string;
}

const inputClass =
  "h-11 w-full rounded-xl border border-border-subtle bg-surface px-3 text-[15px] outline-none focus:ring-2 focus:ring-brand-200";

function toPaise(value: string): number {
  const amount = Number(value.replace(/[^0-9.]/g, ""));
  return Number.isFinite(amount) ? Math.round(amount * 100) : 0;
}

function inr(paise: number): string {
  return `₹${(paise / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
}

/** Free, no-login UPI bill / digital parchi generator - everything client-side. */
export function UpiBillMaker() {
  const [shop, setShop] = useState("My Shop");
  const [upi, setUpi] = useState("");
  const [note, setNote] = useState("Bill");
  const [discount, setDiscount] = useState("");
  const [lines, setLines] = useState<BillLine[]>([
    { id: 1, name: "Item", qty: "1", price: "" },
  ]);

  const nextId = useMemo(
    () => lines.reduce((max, line) => Math.max(max, line.id), 0) + 1,
    [lines],
  );
  const subtotal = lines.reduce(
    (sum, line) => sum + toPaise(line.price) * Math.max(0, Number(line.qty) || 0),
    0,
  );
  const discountPaise = Math.min(toPaise(discount), subtotal);
  const total = subtotal - discountPaise;
  const upiLink = upi.trim()
    ? `upi://pay?pa=${encodeURIComponent(upi.trim())}&pn=${encodeURIComponent(
        shop || "Shop",
      )}&am=${(total / 100).toFixed(2)}&cu=INR&tn=${encodeURIComponent(note || "Bill")}`
    : null;

  const update = (id: number, patch: Partial<BillLine>) =>
    setLines((current) =>
      current.map((line) => (line.id === id ? { ...line, ...patch } : line)),
    );

  return (
    <div className="min-h-dvh bg-canvas px-4 py-8 text-ink-primary">
      <div className="mx-auto max-w-xl">
        <header className="flex items-center justify-between">
          <Link to="/" className="text-[15px] font-semibold">
            {APP_NAME}
          </Link>
          <Link to="/signup" className="text-[13px] font-medium text-brand-600 underline">
            Create your shop
          </Link>
        </header>
        <h1 className="mt-8 text-3xl font-semibold tracking-tight">
          Free UPI bill maker
        </h1>
        <p className="mt-2 text-[15px] text-ink-secondary">
          Make a clean digital parchi with a UPI QR. Nothing is uploaded - it all
          stays in your browser.
        </p>

        <div className="mt-6 space-y-3 rounded-2xl border border-border-subtle bg-surface p-4 shadow-card print:hidden">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-[13px] text-ink-secondary">
              Shop name
              <input className={`${inputClass} mt-1`} value={shop} onChange={(e) => setShop(e.target.value)} />
            </label>
            <label className="block text-[13px] text-ink-secondary">
              UPI ID (optional QR)
              <input
                className={`${inputClass} mt-1`}
                placeholder="shop@upi"
                value={upi}
                onChange={(e) => setUpi(e.target.value)}
              />
            </label>
          </div>

          <div className="space-y-2">
            {lines.map((line) => (
              <div key={line.id} className="grid grid-cols-[1fr_4rem_6rem_2.75rem] gap-2">
                <input
                  aria-label="Item name"
                  className={inputClass}
                  placeholder="Item"
                  value={line.name}
                  onChange={(e) => update(line.id, { name: e.target.value })}
                />
                <input
                  aria-label="Quantity"
                  className={inputClass}
                  inputMode="decimal"
                  value={line.qty}
                  onChange={(e) => update(line.id, { qty: e.target.value })}
                />
                <input
                  aria-label="Price in rupees"
                  className={inputClass}
                  inputMode="decimal"
                  placeholder="₹"
                  value={line.price}
                  onChange={(e) => update(line.id, { price: e.target.value })}
                />
                <button
                  aria-label="Remove item"
                  onClick={() =>
                    setLines((current) =>
                      current.length === 1
                        ? current
                        : current.filter((entry) => entry.id !== line.id),
                    )
                  }
                  className="grid h-11 w-11 place-items-center rounded-xl border border-border-subtle text-ink-muted"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            ))}
          </div>
          <button
            onClick={() =>
              setLines((current) => [
                ...current,
                { id: nextId, name: "", qty: "1", price: "" },
              ])
            }
            className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-border-subtle px-3 text-[13px] font-medium"
          >
            <Plus className="h-4 w-4" /> Add item
          </button>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-[13px] text-ink-secondary">
              Discount (₹)
              <input
                className={`${inputClass} mt-1`}
                inputMode="decimal"
                value={discount}
                onChange={(e) => setDiscount(e.target.value)}
              />
            </label>
            <label className="block text-[13px] text-ink-secondary">
              Payment note
              <input className={`${inputClass} mt-1`} value={note} onChange={(e) => setNote(e.target.value)} />
            </label>
          </div>
        </div>

        <article className="print-sheet mx-auto mt-4 max-w-md rounded-2xl border border-border-subtle bg-surface p-5 text-[13px] shadow-card print:mt-0 print:border-0 print:shadow-none">
          <header className="border-b border-border-strong pb-2 text-center">
            <h2 className="text-lg font-semibold uppercase tracking-wide">{shop || "My Shop"}</h2>
            <p className="text-ink-secondary">Digital Parchi</p>
          </header>
          <table className="mt-3 w-full">
            <thead>
              <tr className="text-left text-ink-secondary">
                <th>Item</th>
                <th className="text-right">Qty</th>
                <th className="text-right">Amount</th>
              </tr>
            </thead>
            <tbody>
              {lines.filter((line) => line.name || line.price).map((line) => (
                <tr key={line.id}>
                  <td>{line.name || "Item"}</td>
                  <td className="text-right">{line.qty}</td>
                  <td className="text-right tabular">
                    {inr(toPaise(line.price) * (Number(line.qty) || 0))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="mt-3 space-y-1 border-t border-border-strong pt-2">
            <p className="flex justify-between">
              <span>Subtotal</span> <span className="tabular">{inr(subtotal)}</span>
            </p>
            {discountPaise > 0 ? (
              <p className="flex justify-between text-positive-700">
                <span>Discount</span> <span className="tabular">-{inr(discountPaise)}</span>
              </p>
            ) : null}
            <p className="flex justify-between text-base font-semibold">
              <span>Total</span> <span className="tabular">{inr(total)}</span>
            </p>
          </div>
          {upiLink ? (
            <div className="mt-4 flex flex-col items-center gap-1">
              <QRCodeCanvas value={upiLink} size={160} level="M" marginSize={2} />
              <p className="text-[11px] text-ink-muted">Scan to pay {upi}</p>
            </div>
          ) : null}
          <p className="mt-4 text-center text-[11px] text-ink-muted">
            Powered by {APP_NAME} · this is not a tax invoice
          </p>
        </article>

        <div className="mt-4 flex justify-center gap-2 print:hidden">
          <button
            onClick={() => window.print()}
            className="inline-flex h-11 items-center gap-1.5 rounded-xl bg-brand-600 px-4 text-[15px] font-medium text-white"
          >
            <Printer className="h-4 w-4" /> Print / Save PDF
          </button>
        </div>

        <div className="mt-8 rounded-2xl bg-brand-600 p-5 text-center text-white">
          <p className="text-[15px] font-medium">
            Save your items, track Khata & take WhatsApp orders automatically.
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
