/**
 * WhatsApp / SMS / call deep links. WhatsApp buttons are the only place the
 * WhatsApp green is allowed, so their URLs live here too.
 *
 * Messaging is ₹0 infrastructure: these are native OS links, nothing is sent
 * by the app itself.
 */

import { APP_DOMAIN } from "./brand";
import { APP_CREDIT_PREFIXES } from "./templates";

/**
 * Digits only, for wa.me: strips +, spaces, dashes and leading zeros, and
 * adds India's 91 to a bare 10-digit number.
 */
export function toWaDigits(phone?: string | null): string {
  let digits = (phone ?? "").replace(/\D/g, "");
  if (!digits) return "";
  digits = digits.replace(/^0+/, "");
  if (!digits) return "";
  if (digits.length === 10) digits = `91${digits}`;
  return digits;
}

/** Chat with a customer/shop number, message prefilled. */
export function waLink(phone: string | null | undefined, text: string): string {
  const target = toWaDigits(phone);
  const base = target ? `https://wa.me/${target}` : "https://wa.me/";
  return `${base}?text=${encodeURIComponent(text)}`;
}

/** Share to any WhatsApp chat (no recipient) - opens the contact picker. */
export function waShareLink(text: string): string {
  return `https://wa.me/?text=${encodeURIComponent(text)}`;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Locked Block 4 lines: `_<prefix> ..._` */
const FOOTER_PREFIXES = Object.values(APP_CREDIT_PREFIXES).map(escapeRegExp).join("|");
const FOOTER_LINE = new RegExp(`^_(${FOOTER_PREFIXES})[^_\\n]*_$`);

/** Escaped domain, so dots and ports are matched literally. */
const DOMAIN_PATTERN = APP_DOMAIN
  ? new RegExp(escapeRegExp(APP_DOMAIN), "i")
  : null;

const EMOJI =
  /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}\u{200D}]/gu;

/**
 * SMS-safe text: one ₹ symbol, emoji or em-dash flips an SMS to UCS-2 and
 * doubles the carrier cost. Devanagari is kept (Hindi SMS is UCS-2 anyway).
 *
 * Mode A headers collapse to `{shop_name} ({Event} #{ref}):`; bold/italic/
 * bullet markers are stripped, newlines flatten to single spaces, and
 * `- via {app_domain}` is appended only if the result stays within the
 * 160-character GSM-7 single-segment limit.
 */
export function toSmsText(text: string): string {
  const lines = text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  if (lines.length && FOOTER_LINE.test(lines[lines.length - 1])) {
    lines.pop();
  }

  let header = "";
  if (lines.length && /^\*[^*\n]+\*$/.test(lines[0])) {
    const shopName = lines.shift()!.slice(1, -1).trim();

    // Mode B: second line is the italic tagline; it lives in Block 1 and
    // would eat the SMS budget, so SMS drops it.
    if (lines.length && /^_[^_\n]+_$/.test(lines[0])) {
      lines.shift();
    }

    const eventMatch = (lines[0] ?? "").match(/^(.+?)\s+·\s+(#\S+)$/);
    if (eventMatch) {
      header = `${shopName} (${eventMatch[1].trim()} ${eventMatch[2]}):`;
      lines.shift();
    } else {
      header = `${shopName}:`;
    }
  }

  const body = lines
    .join(" ")
    .replace(/₹\s?/g, "Rs.")
    .replace(/[\u2014\u2013]/g, "-")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/\u2026/g, "...")
    .replace(/\u00a0/g, " ")
    .replace(EMOJI, "")
    .replace(/\*([^*\n]+)\*/g, "$1")
    .replace(/_([^_\n]+)_/g, "$1")
    .replace(/•\s*/g, "")
    .replace(/\s+/g, " ")
    .trim();

  const clean = [header, body].filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
  const withFooter = `${clean} - via ${APP_DOMAIN}`;

  // The platform footer only joins a plain GSM-7 message that still fits one
  // 160-character segment, and only when the message does not already carry
  // a platform URL.
  if (
    APP_DOMAIN &&
    /^[\x00-\x7F]*$/.test(clean) &&
    !(DOMAIN_PATTERN && DOMAIN_PATTERN.test(clean)) &&
    withFooter.length <= 160
  ) {
    return withFooter;
  }
  return clean;
}

/** SMS composer with a prefilled, single-segment-guarded body. */
export function smsLink(phone: string | null | undefined, text: string): string {
  return `sms:${toWaDigits(phone)}?&body=${encodeURIComponent(toSmsText(text))}`;
}

/** tel: link for the Call button. */
export function telLink(phone: string | null | undefined): string {
  return `tel:${toWaDigits(phone)}`;
}
