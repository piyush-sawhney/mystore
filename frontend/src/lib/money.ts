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

function groupIndianDigits(digits: string): string {
  if (digits.length <= 3) return digits;
  const lastThree = digits.slice(-3);
  const rest = digits.slice(0, -3);
  return `${rest.replace(/\B(?=(\d{2})+(?!\d))/g, ",")},${lastThree}`;
}

/**
 * Format a rupee draft for a text input while keeping it editable: digits, one
 * decimal point and at most two decimals survive; the whole-rupee part uses
 * Indian grouping ("125000" -> "1,25,000", "1250.50" -> "1,250.50").
 */
export function formatRupeeInput(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return "";
  const raw = String(value).replace(/[^\d.]/g, "");
  if (!raw) return "";
  const [wholeRaw = "", ...decimalParts] = raw.split(".");
  const hasDecimal = raw.includes(".");
  const wholeDigits = wholeRaw.replace(/^0+(?=\d)/, "") || (hasDecimal ? "0" : "");
  const grouped = wholeDigits ? groupIndianDigits(wholeDigits) : "";
  if (!hasDecimal) return grouped;
  return `${grouped}.${decimalParts.join("").slice(0, 2)}`;
}

export type PricingMode = "fixed" | "starts_from" | "ask_price";

/**
 * Customer-facing label for one item. An unpriced item is never rendered as
 * ₹0: ask_price always reads "Ask for Price", and a fixed item at 0 is
 * genuinely "Free".
 */
export function formatItemPriceLabel(
  pricingMode: string | null | undefined,
  paise: number | null | undefined,
): string {
  if (pricingMode === "ask_price" || paise === null || paise === undefined) {
    return "Ask for Price";
  }
  if (pricingMode === "starts_from") {
    return `Starts from ${formatPaise(paise)}`;
  }
  if (paise === 0) return "Free";
  return formatPaise(paise);
}

const ONES = [
  "",
  "One",
  "Two",
  "Three",
  "Four",
  "Five",
  "Six",
  "Seven",
  "Eight",
  "Nine",
  "Ten",
  "Eleven",
  "Twelve",
  "Thirteen",
  "Fourteen",
  "Fifteen",
  "Sixteen",
  "Seventeen",
  "Eighteen",
  "Nineteen",
];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];

function twoDigitWords(n: number): string {
  if (n < 20) return ONES[n];
  return `${TENS[Math.floor(n / 10)]}${n % 10 ? ` ${ONES[n % 10]}` : ""}`;
}

function threeDigitWords(n: number): string {
  if (n < 100) return twoDigitWords(n);
  const rest = n % 100;
  const head = `${ONES[Math.floor(n / 100)]} Hundred`;
  return rest ? `${head} ${twoDigitWords(rest)}` : head;
}

/** Indian-system words for an integer paise amount, e.g. "Rupees One Thousand Two Hundred Fifty only". */
export function amountInWords(paise: number): string {
  const total = Number.isFinite(paise) ? Math.max(0, Math.round(paise)) : 0;
  const rupees = Math.floor(total / 100);
  const paisePart = total % 100;
  if (rupees === 0) {
    return paisePart ? `Rupees ${twoDigitWords(paisePart)} Paise only` : "Rupees Zero only";
  }
  let rest = rupees;
  const parts: string[] = [];
  const crore = Math.floor(rest / 10_000_000);
  if (crore) {
    parts.push(`${twoDigitWords(crore)} Crore`);
    rest %= 10_000_000;
  }
  const lakh = Math.floor(rest / 100_000);
  if (lakh) {
    parts.push(`${twoDigitWords(lakh)} Lakh`);
    rest %= 100_000;
  }
  const thousand = Math.floor(rest / 1000);
  if (thousand) {
    parts.push(`${twoDigitWords(thousand)} Thousand`);
    rest %= 1000;
  }
  if (rest) parts.push(threeDigitWords(rest));
  const words = parts.join(" ");
  return `Rupees ${words}${paisePart ? ` and ${twoDigitWords(paisePart)} Paise` : ""} only`;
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
  const hasAsk = lines.some((line) => line.pricingMode === "ask_price");
  const hasStarting = lines.some((line) => line.pricingMode === "starts_from");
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
      secondary: "Final total set by shop on acceptance",
      needsConfirmation: true,
    };
  }
  return { primary: formatPaise(knownTotal), secondary: null, needsConfirmation: false };
}
