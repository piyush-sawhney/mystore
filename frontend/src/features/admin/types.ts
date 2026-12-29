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
  comp_active?: boolean;
  has_overrides?: boolean;
  orders_accepted_total: number;
  quarterly_accepted_orders: number;
  revenue_collected_paise: number;
  gmv_paise_total: number;
  active_items: number;
  manual_orders_this_month: number;
  khata_debits_this_month: number;
  last_order_at: string | null;
  extra_staff_seats: number;
  extra_storage_packs?: number;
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
  actor_email?: string | null;
  actor_ip?: string | null;
  actor_user_agent?: string | null;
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

export interface AdminUsageAggregates {
  seats_active: number;
  storage_bytes_used: number;
  quarterly_accepted_orders: number;
  orders_accepted_30d: number;
  invoices_paid_count: number;
  invoices_paid_paise: number;
}

export interface AdminEntitlements {
  effective_plan: string;
  status: string;
  in_grace_period: boolean;
  days_remaining: number;
  trial_ends_at: string | null;
  current_period_end: string | null;
  max_active_seats: number;
  limits: Record<string, unknown>;
  plan_price_paise: number;
  extra_staff_seats: number;
  scheduled_extra_staff_seats: number | null;
  autopay_enabled: boolean;
  active_seats_count: number;
  quarterly_accepted_orders: number;
  storage_bytes_used: number;
  max_storage_bytes: number;
}

export interface AdminInvoice {
  id: string;
  payment_purpose: string;
  target_plan_code: string | null;
  target_interval: string | null;
  status: string;
  gross_amount_paise: number;
  subtotal_paise: number;
  net_payable_paise: number;
  payment_method: string | null;
  razorpay_payment_id: string | null;
  platform_invoice_number: string | null;
  paid_at: string | null;
  created_at: string;
}

export interface AdminCreditEntry {
  id: string;
  delta_paise: number;
  source: string;
  note: string | null;
  created_by: string | null;
  created_at: string;
}

export interface AdminPlanDefault {
  plan_code: string;
  billing_interval: string;
  display_name: string;
  base_price_paise: number;
  included_seats: number;
  included_storage_mb?: number;
  default_limits?: Record<string, unknown>;
}

export interface AdminPlatformDefaults {
  trial_days: number;
  trial_bonus_days: number;
  trial_bonus_orders: number;
  micro_free_order_cap: number;
  micro_free_storage_mb: number;
  is_gst_registered: boolean;
  gst_rate_bps: number;
}

export interface AdminMerchantDetail {
  merchant: AdminMerchantRecord;
  subscription: Record<string, unknown> | null;
  usage: Record<string, unknown> | null;
  audit: AdminAuditEntry[];
  usage_aggregates: AdminUsageAggregates;
  entitlements: AdminEntitlements | null;
  invoices: AdminInvoice[];
  credit_ledger: AdminCreditEntry[];
  credit_balance_paise: number;
  plan_defaults: AdminPlanDefault[];
  platform_defaults: AdminPlatformDefaults;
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
  shops_new_7d: number;
  shops_new_90d: number;
  trials_ending_24h: number;
  trials_ending_30d: number;
  comped_shops: number;
  overridden_shops: number;
  active_shops_7d: number;
  active_shops_30d: number;
  storage_used_bytes_total: number;
  snapshot_last_updated_at: string | null;
  stale_snapshot_shops: number;
  arr_paise: number;
  revenue_this_month_paise: number;
  manual_revenue_30d_paise: number;
  online_revenue_30d_paise: number;
  refunded_amount_paise: number;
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

/** Body for POST /admin/merchants/{id}/plan. */
export interface AdminChangePlanRequest {
  plan_code: "trial_90_plus_90" | "micro_free" | "base_qtr_v1" | "base_yr_v1";
  period_end?: string | null;
  days?: number | null;
  reason: string;
}

/** Body for POST /admin/merchants/{id}/credit. */
export interface AdminAdjustCreditRequest {
  delta_paise: number;
  note: string;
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
  base: "Base (effective)",
};

export const EFFECTIVE_PLAN_LABELS: Record<string, string> = {
  base: "Base",
  trial_90_plus_90: "Trial",
  micro_free: "Micro Free",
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
  | "dormant"
  | "comped"
  | "overridden"
  | "new_7d";

export const ATTENTION_LABELS: Record<AttentionFilter, string> = {
  trial_ending: "Trials ending in 7 days",
  grace: "Payment failed (grace period)",
  paying: "Paying shops",
  suspended: "Suspended shops",
  renewing: "Paid plans ending in 7 days",
  near_cap: "Free shops near quarterly cap",
  dormant: "Dormant activated shops",
  comped: "Comped shops",
  overridden: "Shops with limit overrides",
  new_7d: "New shops (7 days)",
};

export interface PlanCatalogEntry {
  plan_code: string;
  billing_interval: string;
  display_name: string;
  base_price_paise: number;
  included_seats: number;
  extra_seat_price_paise?: number | null;
  included_storage_mb?: number;
  period_days?: number;
  default_limits?: Record<string, unknown>;
  kind?: string;
}

export interface AdminPlansOverview {
  plans: PlanCatalogEntry[];
  config: AdminPlatformDefaults & { updated_at?: string };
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

export interface AdminAccount {
  id: string;
  email: string | null;
  status: string;
  mfa_enabled: boolean;
  created_at: string;
  last_admin_action_at: string | null;
  is_you: boolean;
}

export interface AdminAuthCounts {
  logins: number;
  login_failures: number;
  mfa_verifies: number;
  mfa_failures: number;
  registrations: number;
  password_resets: number;
  passkey_events: number;
  session_revocations: number;
  rate_limited: number;
  admin_access_denied: number;
}

export interface AdminAuthMetrics {
  last_24h: AdminAuthCounts;
  last_7d: AdminAuthCounts;
  last_30d: AdminAuthCounts;
}

export interface AdminSecurityPosture {
  app_env: string;
  admin_host_configured: boolean;
  admin_host: string | null;
  network_allowlist_configured: boolean;
  network_allowlist_count: number;
  admin_rate_limit_per_minute: number;
  auth_rate_limit_enabled: boolean;
  mfa_secret_key_configured: boolean;
}

export interface AdminTopIp {
  ip_address: string | null;
  failures: number;
}

export interface AdminAuthEvent {
  id: string;
  event: string;
  ip_address: string | null;
  user_agent: string | null;
  email_hash_prefix: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
}

export interface AdminSecurityOverview {
  posture: AdminSecurityPosture;
  admins: AdminAccount[];
  metrics: AdminAuthMetrics;
  top_failed_ips: AdminTopIp[];
  recent_events: AdminAuthEvent[];
  failed_logins_last_hour: number;
  burst_warning: boolean;
}

export interface AdminAuthEventList {
  items: AdminAuthEvent[];
  total: number;
  limit: number;
  offset: number;
}

export const AUTH_EVENT_LABELS: Record<string, string> = {
  login: "Sign-in succeeded",
  login_failed: "Sign-in failed",
  register: "Registered",
  mfa_verify: "Two-factor passed",
  mfa_verify_failed: "Two-factor failed",
  mfa_setup_started: "Two-factor setup started",
  mfa_enabled: "Two-factor turned on",
  mfa_disabled: "Two-factor turned off",
  password_reset_requested: "Password reset requested",
  password_reset: "Password reset completed",
  logout: "Signed out",
  logout_all: "Signed out everywhere",
  session_revoked: "Session revoked",
  passkey_added: "Passkey added",
  passkey_removed: "Passkey removed",
  email_verified: "Email verified",
  email_verification_resent: "Verification email resent",
  rate_limited: "Rate limit hit",
  admin_access_denied: "Admin access denied",
};

export interface AdminPlatformControl {
  key: string;
  enabled: boolean;
  reason: string | null;
  updated_by: string | null;
  updated_at: string;
}

export interface AdminPlatformControlRequest {
  enabled: boolean;
  reason: string;
}

export type ItemBlockReasonCode =
  | "prescription_drugs"
  | "narcotics"
  | "weapons"
  | "sexual_content"
  | "vulgarity"
  | "counterfeit_or_fraud"
  | "wildlife"
  | "other";

export const ITEM_BLOCK_REASONS: { value: ItemBlockReasonCode; label: string }[] = [
  { value: "prescription_drugs", label: "Prescription drugs / medicines" },
  { value: "narcotics", label: "Narcotics / controlled substances" },
  { value: "weapons", label: "Weapons / explosives" },
  { value: "sexual_content", label: "Sexual content / adult services" },
  { value: "vulgarity", label: "Vulgarity / abuse" },
  { value: "counterfeit_or_fraud", label: "Counterfeit / fraud" },
  { value: "wildlife", label: "Wildlife products" },
  { value: "other", label: "Other policy violation" },
];

export const ITEM_BLOCK_REASON_LABELS: Record<string, string> = Object.fromEntries(
  ITEM_BLOCK_REASONS.map((entry) => [entry.value, entry.label]),
);

export interface AdminItem {
  item_id: string;
  merchant_id: string;
  merchant_slug: string;
  merchant_name: string;
  item_name: string;
  description: string;
  category_name: string | null;
  visibility: string;
  base_price_paise: number | null;
  is_blocked: boolean;
  block_id: string | null;
  reason_code: ItemBlockReasonCode | null;
  merchant_message: string | null;
  internal_note: string | null;
  blocked_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface AdminItemList {
  items: AdminItem[];
  total: number;
  limit: number;
  offset: number;
}

export interface AdminItemBlockRequest {
  reason_code: ItemBlockReasonCode;
  merchant_message: string;
  internal_note?: string | null;
}

export interface AdminShopReportRow {
  merchant_id: string;
  slug: string;
  display_name: string;
  status: string;
  plan_code: string | null;
  subscription_status: string | null;
  created_at: string;
  orders_count: number;
  gmv_paise: number;
  revenue_paise: number;
  active_items: number;
  blocked_items: number;
  last_order_at: string | null;
}

export interface AdminItemReportRow {
  item_id: string;
  merchant_id: string;
  merchant_name: string;
  item_name: string;
  category_name: string | null;
  visibility: string;
  is_blocked: boolean;
  block_reason_code: ItemBlockReasonCode | null;
  orders_count: number;
  units_sold: number;
  sales_paise: number;
  last_sold_at: string | null;
}

export interface AdminReportPage<T> {
  items: T[];
  total: number;
  limit: number;
  offset: number;
  since: string;
  until: string;
}
