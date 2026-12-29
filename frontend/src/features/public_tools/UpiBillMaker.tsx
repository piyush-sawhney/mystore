import { Plus, Printer, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";

import { api } from "../../api/client";
import { APP_NAME } from "../../lib/brand";
import { BillView } from "../tracking/BillView";

interface BillLine {
  id: number;
  name: string;
  qty: string;
  price: string;
}

const inputClass =
  "spatial-field h-11 w-full rounded-xl px-3 text-[15px] outline-none";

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
  const [upiAllowed, setUpiAllowed] = useState(true);
  const [lines, setLines] = useState<BillLine[]>([
    { id: 1, name: "Item", qty: "1", price: "" },
  ]);

  useEffect(() => {
    let cancelled = false;
    void api.GET("/api/v1/public/runtime-config").then(({ data, error }) => {
      if (!cancelled && !error && data) {
        const config = data as { upi_on_bills?: boolean };
        setUpiAllowed(config.upi_on_bills !== false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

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
  const upiLink = upiAllowed && upi.trim()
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
        <h1 className="spatial-title mt-8 text-3xl font-semibold">
          Free UPI bill maker
        </h1>
        <p className="mt-2 text-[15px] text-ink-secondary">
          Make a clean digital parchi with a UPI QR. Nothing is uploaded - it all
          stays in your browser.
        </p>

        <div className="mt-6 space-y-3 spatial-card rounded-2xl p-4 shadow-e3 print:hidden">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-[13px] text-ink-secondary">
              Shop name
              <input className={`${inputClass} mt-1`} value={shop} onChange={(e) => setShop(e.target.value)} />
            </label>
            {upiAllowed ? (
              <label className="block text-[13px] text-ink-secondary">
                UPI ID (optional QR)
                <input
                  className={`${inputClass} mt-1`}
                  placeholder="Enter UPI ID"
                  value={upi}
                  onChange={(e) => setUpi(e.target.value)}
                />
              </label>
            ) : (
              <p className="flex items-center text-[13px] text-ink-muted">
                UPI QR on bills is temporarily unavailable. You can still make a
                text-only bill.
              </p>
            )}
          </div>

          <div className="space-y-2">
            {lines.map((line) => (
              <div key={line.id} className="grid grid-cols-[1fr_4rem_2.75rem] gap-2 sm:grid-cols-[1fr_4rem_6rem_2.75rem]">
                <input
                  aria-label="Item name"
                  className={`${inputClass} col-span-2 sm:col-span-1`}
                  placeholder="Enter item name"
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
                  className={`${inputClass} col-span-2 sm:col-span-1`}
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
                  className="spatial-icon-key grid h-11 w-11 place-items-center rounded-xl text-ink-muted"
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
            className="spatial-key spatial-key-secondary inline-flex h-10 items-center gap-1.5 rounded-xl px-3 text-[13px] font-medium"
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

        <div className="mt-4 print:mt-0">
          <BillView
            merchantName={shop || "My Shop"}
            docLabel="Digital Parchi"
            dateIso={new Date().toISOString()}
            items={lines
              .filter((line) => line.name || line.price)
              .map((line) => ({
                name: line.name || "Item",
                qty: line.qty,
                rateLabel: line.price ? inr(toPaise(line.price)) : "",
                amountPaise: toPaise(line.price) * (Number(line.qty) || 0),
              }))}
            subtotalPaise={subtotal}
            discountPaise={discountPaise}
            grandTotalPaise={total}
            upiQrValue={upiLink}
            upiQrLabel={upiAllowed && upi.trim() ? `Scan to pay ${upi}` : null}
            footerNote={`Powered by ${APP_NAME} · this is not a tax invoice`}
          />
        </div>

        <div className="mt-4 flex justify-center gap-2 print:hidden">
          <button
            onClick={() => window.print()}
            className="inline-flex h-11 items-center gap-1.5 spatial-key spatial-key-primary rounded-xl px-4 text-[15px] font-medium text-ink-inverse"
          >
            <Printer className="h-4 w-4" /> Print / Save PDF
          </button>
        </div>

        <div className="mt-8 rounded-2xl bg-brand-600 p-5 text-center text-ink-inverse">
          <p className="text-[15px] font-medium">
            Save your items, track credit & take orders automatically.
          </p>
          <Link
            to="/signup"
            className="mt-3 inline-flex min-h-11 items-center rounded-xl bg-ink-inverse px-4 text-[15px] font-medium text-brand-700"
          >
            Create your free shop in 60s →
          </Link>
        </div>
      </div>
    </div>
  );
}
