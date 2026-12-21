/**
 * Business identity used by the legal pages, footer and Razorpay onboarding
 * review. Fill these in before going live (or set the Vite variables).
 */
const env = import.meta.env as unknown as Record<string, string | undefined>;

function clean(value: string | undefined, fallback: string): string {
  return value?.trim() || fallback;
}

export const LEGAL = {
  entityName: clean(
    env.VITE_LEGAL_ENTITY_NAME,
    "[Add your registered business name]",
  ),
  address: clean(
    env.VITE_LEGAL_ADDRESS,
    "[Add your registered address, city, state and PIN]",
  ),
  supportEmail: clean(env.VITE_SUPPORT_EMAIL, "support@example.com"),
  supportPhone: clean(env.VITE_SUPPORT_PHONE, ""),
  grievanceOfficer: clean(env.VITE_GRIEVANCE_OFFICER, "[Grievance Officer name]"),
  grievanceEmail: clean(
    env.VITE_GRIEVANCE_EMAIL,
    env.VITE_SUPPORT_EMAIL?.trim() || "support@example.com",
  ),
  jurisdiction: clean(env.VITE_LEGAL_JURISDICTION, "New Delhi, Delhi"),
  lastUpdated: "21 December 2026",
} as const;

/** Bump whenever the Terms or Privacy copy changes materially. */
export const LEGAL_DOC_VERSION = "2026-12-21";
