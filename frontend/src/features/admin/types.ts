/** Shapes returned by the founder admin API (backend/src/app/domains/admin). */

export interface AdminMerchantSummary {
  id: string;
  slug: string;
  display_name: string;
  status: string;
  currency: string;
  timezone: string;
  created_at: string;
  updated_at: string;
  plan_code: string | null;
  billing_interval: string | null;
  subscription_status: string | null;
  trial_ends_at: string | null;
  current_period_end: string | null;
  comp_until: string | null;
  comp_plan_code: string | null;
  orders_accepted_total: number;
  quarterly_accepted_orders: number;
  revenue_collected_paise: number;
  gmv_paise_total: number;
  active_items: number;
  manual_orders_this_month: number;
  khata_debits_this_month: number;
  last_order_at: string | null;
  extra_staff_seats: number;
}

export interface AdminMerchantList {
  items: AdminMerchantSummary[];
  total: number;
  limit: number;
  offset: number;
}

export interface AdminAuditEntry {
  id: string;
  actor_user_id: string | null;
  action: string;
  target_merchant_id?: string | null;
  details: Record<string, unknown>;
  created_at: string;
}

export interface AdminAuditList {
  items: AdminAuditEntry[];
  total: number;
  limit: number;
  offset: number;
}

export interface AdminMerchantRecord {
  id: string;
  slug: string;
  display_name: string;
  status: string;
  currency: string;
  timezone: string;
  created_at: string;
  updated_at: string;
}

export interface AdminMerchantDetail {
  merchant: AdminMerchantRecord;
  subscription: Record<string, unknown> | null;
  usage: Record<string, unknown> | null;
  audit: AdminAuditEntry[];
}

export interface AdminGrowthMetrics {
  window_days: number;
  cohort_size: number;
  activated: number;
  activation_rate_pct: number;
  weekly_active_habit_pct: number;
  trial_finished: number;
  trial_converted: number;
  paid_conversion_pct: number;
  definition: { activated: string; weekly_habit: string };
}

export interface AdminPlatformStats {
  shops_total: number;
  shops_active: number;
  shops_suspended: number;
  shops_new_30d: number;
  trial_shops: number;
  micro_shops: number;
  base_qtr_shops: number;
  base_yr_shops: number;
  paying_shops: number;
  trialing_shops: number;
  grace_period_shops: number;
  trials_ending_7d: number;
  orders_total: number;
  gmv_total_paise: number;
  active_items: number;
  revenue_30d_paise: number;
  revenue_total_paise: number;
  mrr_paise: number;
  renewals_ending_7d: number;
  near_cap_shops: number;
  dormant_shops: number;
}

/** Body for PATCH /admin/merchants/{id}/entitlements. */
export interface AdminMerchantUpdate {
  comp_until?: string | null;
  comp_plan_code?: "base_qtr_v1" | "base_yr_v1" | null;
  plan_limits?: Record<string, unknown> | null;
  override_notes?: string | null;
}

/** Body for POST /admin/merchants/{id}/manual-payment. */
export interface AdminManualPayment {
  amount_paise: number;
  plan_code: "base_qtr_v1" | "base_yr_v1";
  billing_interval: "quarterly" | "yearly";
  utr: string;
  note?: string | null;
}

export const PLAN_CODES = [
  "trial_90_plus_90",
  "micro_free",
  "base_qtr_v1",
  "base_yr_v1",
] as const;

export const PLAN_LABELS: Record<string, string> = {
  trial_90_plus_90: "Trial",
  micro_free: "Micro Free",
  base_qtr_v1: "Base · Quarterly",
  base_yr_v1: "Base · Yearly",
};

export interface AdminDailyPoint {
  day: string;
  new_shops: number;
  revenue_paise: number;
  orders: number;
}

export type AttentionFilter =
  | "trial_ending"
  | "grace"
  | "paying"
  | "suspended"
  | "renewing"
  | "near_cap"
  | "dormant";

export const ATTENTION_LABELS: Record<AttentionFilter, string> = {
  trial_ending: "Trials ending in 7 days",
  grace: "Payment failed (grace period)",
  paying: "Paying shops",
  suspended: "Suspended shops",
  renewing: "Paid plans ending in 7 days",
  near_cap: "Free shops near quarterly cap",
  dormant: "Dormant activated shops",
};

export interface PlanCatalogEntry {
  plan_code: string;
  billing_interval: string;
  display_name: string;
  base_price_paise: number;
  included_seats: number;
  extra_seat_price_paise: number;
  included_storage_mb?: number;
}

export interface PlanLimitField {
  key: string;
  label: string;
  kind: "number" | "boolean";
  hint: string;
}

/** Limits the API actually enforces per shop. */
export const LIVE_LIMIT_FIELDS: PlanLimitField[] = [
  { key: "max_staff", label: "Max staff (seats)", kind: "number", hint: "Prefer the Set seats action." },
  { key: "r2_storage_mb", label: "Media storage (MB)", kind: "number", hint: "Prefer the Set storage action." },
  { key: "max_quarterly_accepted_orders", label: "Accepted orders / quarter", kind: "number", hint: "Empty = unlimited." },
  { key: "max_images_per_item", label: "Images per item", kind: "number", hint: "" },
  { key: "max_khata_debits_mo", label: "Credit debits / month", kind: "number", hint: "" },
  { key: "history_window_days", label: "History window (days)", kind: "number", hint: "Empty = all history." },
];

/**
 * Every product feature is included on every plan (entitlements.py forces
 * these on after overrides), so setting them here can never take effect.
 */
export const FORCED_FEATURE_KEYS = [
  "gst_invoicing",
  "cost_price",
  "message_templates_edit",
  "recurring_bills",
  "money_tasks",
] as const;
