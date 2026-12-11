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

export type PricingMode = "fixed" | "starting_from" | "on_request";

/**
 * Customer-facing label for one item. An unpriced item is never rendered as
 * ₹0: on_request always reads "Ask for Price", and a fixed item at 0 is
 * genuinely "Free".
 */
export function formatItemPriceLabel(
  pricingMode: string | null | undefined,
  paise: number | null | undefined,
): string {
  if (pricingMode === "on_request" || paise === null || paise === undefined) {
    return "Ask for Price";
  }
  if (pricingMode === "starting_from") {
    return `Starts from ${formatPaise(paise)}`;
  }
  if (paise === 0) return "Free";
  return formatPaise(paise);
}

export interface CartSummaryLine {
  pricingMode?: string | null;
  lineTotalPaise?: number | null;
}

export interface CartSummary {
  primary: string;
  secondary: string | null;
  needsConfirmation: boolean;
}

/**
 * One formatter shared by the storefront sticky pill, the checkout request
 * sheet and the Digital Parchi while an order is still `requested`.
 */
export function formatCartSummary(lines: CartSummaryLine[]): CartSummary {
  if (lines.length === 0) {
    return { primary: formatPaise(0), secondary: null, needsConfirmation: false };
  }
  const hasAsk = lines.some((line) => line.pricingMode === "on_request");
  const hasStarting = lines.some((line) => line.pricingMode === "starting_from");
  const knownTotal = lines.reduce((sum, line) => sum + (line.lineTotalPaise ?? 0), 0);

  if (hasAsk && !hasStarting && knownTotal === 0) {
    return {
      primary: "Price on confirmation",
      secondary: "Shop will share final price shortly",
      needsConfirmation: true,
    };
  }
  if (hasAsk) {
    const base = hasStarting ? `Est. ${formatPaise(knownTotal)}+` : formatPaise(knownTotal);
    return {
      primary: hasStarting ? `${base} & custom items` : `${base} + custom items`,
      secondary: "Shop will confirm final total",
      needsConfirmation: true,
    };
  }
  if (hasStarting) {
    return {
      primary: `Est. ${formatPaise(knownTotal)}+`,
      secondary: "Final total confirmed by shop",
      needsConfirmation: true,
    };
  }
  return { primary: formatPaise(knownTotal), secondary: null, needsConfirmation: false };
}
