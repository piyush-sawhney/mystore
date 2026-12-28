/**
 * Plain-language microcopy registry.
 *
 * This is the single source of truth for merchant- and customer-facing words.
 * ERP/accounting jargon is banned in the UI (see docs/prompts/prompt11.md §7):
 * if a label needs a new term, add it here first instead of inlining it in a
 * component.
 */

import { APP_NAME } from "./brand";

export type NotifyLanguage = "en" | "hinglish" | "hi";

export const languageLabels: Record<NotifyLanguage, string> = {
  en: "EN",
  hinglish: "Hinglish",
  hi: "हिंदी",
};

export interface EmptyStateCopy {
  title: string;
  body: string;
  cta: string;
}

export const copy = {
  appName: APP_NAME,
  tagline: "Your shop, your customers, your page — all in one place.",

  // === Customers ---------------------------------------------------------
  customers: "Customers",
  statement: "Statement",
  pendingDue: "Pending Due",
  advance: "Advance",
  settled: "Settled",
  youGave: "You Gave",
  youGot: "You Got",
  reverseEntry: "Cancel entry",
  remindOnWhatsApp: "Remind on WhatsApp",

  // === Items / catalog ---------------------------------------------------
  items: "Items",
  options: "Options",
  addOns: "Add-ons",
  buyingCost: "Buying Cost",
  outOfStock: "Out of Stock • Tap to inquire",
  lowStock: "Low Stock",

  // === Orders / payments ------------------------------------------------
  newRequests: "New Requests",
  walkInSale: "Walk-in Cash Sale",
  customerMarkedPaid: "Customer marked Paid — Check UPI",
  regularBills: "Regular / Monthly Bills",

  // === Money / expenses ------------------------------------------------
  estProfit: "Est. Profit",
  cashIn: "Cash In",
  cashOut: "Cash Out",
  cashAdded: "Cash Added",
  personalWithdrawal: "Personal Withdrawal (Owner)",
  moneyIn: "Money In",
  moneyOut: "Money Out",

  // === Team ------------------------------------------------------------
  team: "Team",
  roleLabels: {
    owner: "Owner",
    manager: "Manager",
    staff: "Staff",
  } as Record<string, string>,

  // === Status labels (StatusBadge) -------------------------------------
  status: {
    requested: "Requested",
    soft_held: "Awaiting confirmation",
    claimed: "Payment to check",
    pending: "Pending",
    pending_sync: "Pending sync",
    low_stock: "Low Stock",
    confirmed: "Confirmed",
    in_progress: "In Progress",
    accepted: "Accepted",
    verified: "Paid",
    paid: "Paid",
    active: "Active",
    completed: "Done",
    trialing: "Free Trial",
    grace_period: "Grace Period",
    partial: "Partially Paid",
    unpaid: "Unpaid",
    declined: "Declined",
    canceled: "Canceled",
    cancelled: "Cancelled",
    rejected: "Rejected",
    voided: "Cancelled",
    expired: "Expired",
    revoked: "Revoked",
    suspended: "Paused",
    out_of_stock: "Out of Stock",
    open: "Open",
    released: "Time released",
    paused: "Paused",
    ended: "Ended",
    downgraded: "Downgraded",
    overpaid: "Advance Paid",
  } as Record<string, string>,

  // === Empty states (one sentence + one CTA, never a dead blank screen) --
  empty: {
    items: {
      title: "No items yet",
      body: "Add your first item with just a name and price — your shop page goes live automatically.",
      cta: "Add First Item",
    },
    orders: {
      title: "No orders or bills yet",
      body: "Share your page to receive customer orders, or create a bill for a walk-in sale.",
      cta: "New Bill",
    },
    customers: {
      title: "No customers yet",
      body: "All clear! No pending dues right now. Add a customer to start tracking dues.",
      cta: "Add Customer",
    },
    tasks: {
      title: "Nothing pending",
      body: "Nothing pending for today. Add a quick reminder so you never miss a follow-up.",
      cta: "Add Reminder",
    },
    money: {
      title: "No money entries yet",
      body: "Record cash in or an expense and your daily total updates automatically.",
      cta: "Add Expense",
    },
    search: {
      title: "Nothing found",
      body: "Try a shorter name or the phone number.",
      cta: "Clear search",
    },
  } satisfies Record<string, EmptyStateCopy>,
} as const;

export type Copy = typeof copy;

/** Human-friendly role name for UI copy and invite messages. */
export function roleLabel(role: string): string {
  return copy.roleLabels[role] ?? role.charAt(0).toUpperCase() + role.slice(1);
}
