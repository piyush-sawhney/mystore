/**
 * Phone helpers shared by every phone input (onboarding, customers,
 * settings, orders, storefront checkout, local mode).
 *
 * Display convention: a fixed "+91" prefix adornment with the national
 * number in the input. `nationalPhone` strips whatever prefix the stored
 * value carries (E.164 +91…, 0091…, trunk 0, or a bare national number) so
 * the field never shows "+91 +91…". `canonicalPhone` returns the E.164
 * form for submit/storage; it is idempotent, so values that arrive already
 * canonical (picked customers, contact picker, saved buyer) pass through
 * unchanged, and non-India "+" numbers are preserved as dialled.
 */
export function nationalPhone(value: string): string {
  let cleaned = value.trim().replace(/[^\d+]/g, "");
  if (cleaned.startsWith("00")) cleaned = `+${cleaned.slice(2)}`;
  const digits = cleaned.startsWith("+") ? cleaned.slice(1).replace(/\D/g, "") : cleaned.replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) return digits.slice(2);
  if (digits.length === 11 && digits.startsWith("0")) return digits.slice(1);
  return digits;
}

export function canonicalPhone(value: string): string {
  const raw = value.trim();
  if (!raw) return "";
  let cleaned = raw.replace(/[^\d+]/g, "");
  if (cleaned.startsWith("00")) cleaned = `+${cleaned.slice(2)}`;
  if (cleaned.startsWith("+")) {
    const digits = cleaned.slice(1).replace(/\D/g, "");
    return digits ? `+${digits}` : "";
  }
  const digits = cleaned.replace(/\D/g, "");
  if (!digits) return "";
  if (digits.length === 10) return `+91${digits}`;
  if (digits.length === 11 && digits.startsWith("0")) return `+91${digits.slice(1)}`;
  return `+${digits}`;
}
