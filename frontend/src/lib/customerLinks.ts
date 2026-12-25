/**
 * WhatsApp / SMS / call deep links. WhatsApp buttons are the only place the
 * WhatsApp green is allowed, so their URLs live here too.
 *
 * Messaging is ₹0 infrastructure: these are native OS links, nothing is sent
 * by the app itself.
 */

import { APP_DOMAIN, APP_NAME } from "./brand";
import { BRANDING_FOOTERS } from "./templates";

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

const BRANDING_LINE = new RegExp(
  `\\n\\n[\\u2014-]\\s*(${Object.values(BRANDING_FOOTERS)
    .map((line) => line.replace(/^[\u2014-]\s*/, "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("|")})\\s*$`,
);

/** Escaped domain, so dots and ports are matched literally. */
const DOMAIN_PATTERN = new RegExp(
  APP_DOMAIN.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
  "i",
);

const EMOJI =
  /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}\u{200D}]/gu;

/**
 * SMS-safe text: one ₹ symbol, emoji or em-dash flips an SMS to UCS-2 and
 * doubles the carrier cost. Devanagari is kept (Hindi SMS is UCS-2 anyway).
 */
export function toSmsText(text: string): string {
  const body = text.replace(BRANDING_LINE, "");
  const clean = body
    .replace(/₹\s?/g, "Rs.")
    .replace(/[\u2014\u2013]/g, "-")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/\u2026/g, "...")
    .replace(/\u00a0/g, " ")
    .replace(EMOJI, "")
    .replace(/\*([^*\n]+)\*/g, "$1")
    .replace(/\n+/g, " ")
    .replace(/ {2,}/g, " ")
    .trim();
  // The platform footer only joins a plain GSM-7 message that still fits one
  // 160-character segment, and only when the message does not already carry
  // a platform URL.
  const isGsm7 = /^[\x00-\x7F]*$/.test(clean);
  const withFooter = `${clean} - Powered by ${APP_NAME}`;
  if (isGsm7 && !DOMAIN_PATTERN.test(clean) && withFooter.length <= 160) return withFooter;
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
