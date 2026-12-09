/**
 * Indian money helpers. Every rupee figure in the UI flows through these so
 * grouping is always en-IN (₹1,25,000 - never ₹125,000) and paise stay integers.
 */

const inrWhole = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
});

const inrExact = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export interface FormatPaiseOptions {
  /** Always show two decimals (finalized GST invoices). */
  exact?: boolean;
}

/**
 * Format integer paise as rupees. Whole amounts drop ".00" (₹850); any
 * non-zero paise (₹850.50) or `exact: true` keeps both decimals.
 */
export function formatPaise(paise: number, options: FormatPaiseOptions = {}): string {
  const safe = Number.isFinite(paise) ? Math.round(paise) : 0;
  const needsDecimals = options.exact === true || safe % 100 !== 0;
  return (needsDecimals ? inrExact : inrWhole).format(safe / 100);
}

/**
 * Zero-math input parsing: accepts "850", "850.5", "₹1,250.50", "1,250".
 * Returns integer paise, rounded once at the edge.
 */
export function rupeesToPaise(value: string | number | null | undefined): number {
  if (value === null || value === undefined || value === "") return 0;
  const numeric =
    typeof value === "number" ? value : Number(value.replace(/[₹,\s]/g, ""));
  if (!Number.isFinite(numeric)) return 0;
  return Math.round(numeric * 100);
}

/** Paise back to a plain rupee string for prefilled inputs ("850.5" -> "850.5"). */
export function paiseToRupees(paise: number | null | undefined): string {
  const safe = Number(paise ?? 0);
  if (!Number.isFinite(safe)) return "";
  return safe % 100 === 0 ? String(safe / 100) : (safe / 100).toFixed(2);
}
