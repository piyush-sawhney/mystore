import { configValue } from "./runtime-config";

/**
 * Business identity used by the legal pages, footer and Razorpay onboarding
 * review. Fill these in per deployment (runtime env) before going live; the
 * Vite variables remain as build-time fallbacks.
 */
const env = import.meta.env as unknown as Record<string, string | undefined>;

export const LEGAL = {
  entityName: configValue(
    "legalEntityName",
    env.VITE_LEGAL_ENTITY_NAME,
    "[Add your registered business name]",
  ),
  address: configValue(
    "legalAddress",
    env.VITE_LEGAL_ADDRESS,
    "[Add your registered address, city, state and PIN]",
  ),
  supportEmail: configValue(
    "supportEmail",
    env.VITE_SUPPORT_EMAIL,
    "support@example.com",
  ),
  supportPhone: configValue("supportPhone", env.VITE_SUPPORT_PHONE, ""),
  grievanceOfficer: configValue(
    "grievanceOfficer",
    env.VITE_GRIEVANCE_OFFICER,
    "[Grievance Officer name]",
  ),
  grievanceEmail: configValue(
    "grievanceEmail",
    env.VITE_GRIEVANCE_EMAIL,
    configValue("supportEmail", env.VITE_SUPPORT_EMAIL, "support@example.com"),
  ),
  jurisdiction: configValue(
    "legalJurisdiction",
    env.VITE_LEGAL_JURISDICTION,
    "New Delhi, Delhi",
  ),
  lastUpdated: "21 December 2026",
} as const;

/** Bump whenever the Terms or Privacy copy changes materially. */
export const LEGAL_DOC_VERSION = "2026-12-21";
