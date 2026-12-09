/**
 * WhatsApp / SMS deep links. WhatsApp buttons are the only place the
 * WhatsApp green is allowed, so their URLs live here too.
 */

/** Digits with an Indian country code when the number looks local. */
function toDialable(phone?: string | null): string {
  let digits = (phone ?? "").replace(/\D/g, "");
  if (!digits) return "";
  if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  if (digits.length === 10) digits = `91${digits}`;
  return digits;
}

/** Chat with a customer/shop number, message prefilled. */
export function waLink(phone: string | null | undefined, text: string): string {
  const target = toDialable(phone);
  const base = target ? `https://wa.me/${target}` : "https://wa.me/";
  return `${base}?text=${encodeURIComponent(text)}`;
}

/** Share to any WhatsApp chat (no recipient) - used by Share Page. */
export function waShareLink(text: string): string {
  return `https://wa.me/?text=${encodeURIComponent(text)}`;
}

/** SMS composer with a prefilled body (cross-platform separator). */
export function smsLink(phone: string | null | undefined, text: string): string {
  return `sms:${toDialable(phone)}?&body=${encodeURIComponent(text)}`;
}

/** tel: link for the Call button. */
export function telLink(phone: string | null | undefined): string {
  return `tel:${toDialable(phone)}`;
}
