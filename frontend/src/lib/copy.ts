/**
 * Plain-language microcopy registry.
 *
 * This is the single source of truth for merchant- and customer-facing words.
 * ERP/accounting jargon is banned in the UI (see docs/prompts/prompt11.md §7):
 * if a label needs a new term, add it here first instead of inlining it in a
 * component.
 */

export type NotifyLanguage = "en" | "hinglish" | "hi";

export const languageLabels: Record<NotifyLanguage, string> = {
  en: "EN",
  hinglish: "Hinglish",
  hi: "हिंदी",
};

type Template = (value: string) => string;

export interface EmptyStateCopy {
  title: string;
  body: string;
  cta: string;
}

export interface NotifyTemplate {
  en: Template;
  hinglish: Template;
  hi: Template;
}

export const copy = {
  appName: "MyStore",
  tagline: "Your shop, your customers, your page — all in one place.",

  // === Customers ---------------------------------------------------------
  customers: "Customers",
  statement: "Statement",
  pendingDue: "Pending Due",
  advance: "Advance",
  settled: "Settled",
  youGave: "You Gave",
  youGot: "You Got",
  reverseEntry: "Reverse Entry",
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
  addHelper: "Add Helper / Staff",
  helpers: "Helpers",

  // === Status labels (StatusBadge) -------------------------------------
  status: {
    requested: "New Request",
    soft_held: "Slot held",
    claimed: "Check UPI",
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
    partial: "Part Paid",
    unpaid: "Unpaid",
    declined: "Declined",
    canceled: "Canceled",
    rejected: "Rejected",
    voided: "Reversed",
    expired: "Expired",
    revoked: "Revoked",
    suspended: "Paused",
    out_of_stock: "Out of Stock",
    open: "Open",
    released: "Released",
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
      title: "No orders yet",
      body: "No orders yet. Share your page on WhatsApp or log a walk-in sale in seconds.",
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

  // === Post-action WhatsApp notifications ------------------------------
  notify: {
    orderConfirmed: {
      en: (number: string) =>
        `Hi! Your order ${number} is confirmed. We'll keep you updated here.`,
      hinglish: (number: string) =>
        `Namaste! Aapka order ${number} confirm ho gaya. Hum yahin update karte rahenge.`,
      hi: (number: string) =>
        `नमस्ते! आपका ऑर्डर ${number} कन्फर्म हो गया। हम यहीं अपडेट करते रहेंगे।`,
    } satisfies NotifyTemplate,
    paymentReceived: {
      en: (amount: string) => `Payment of ${amount} received. Thank you!`,
      hinglish: (amount: string) => `${amount} ka payment mil gaya. Dhanyavaad!`,
      hi: (amount: string) => `${amount} का भुगतान मिल गया। धन्यवाद!`,
    } satisfies NotifyTemplate,
    orderReady: {
      en: (number: string) => `Your order ${number} is ready!`,
      hinglish: (number: string) => `Aapka order ${number} taiyar hai!`,
      hi: (number: string) => `आपका ऑर्डर ${number} तैयार है!`,
    } satisfies NotifyTemplate,
  },
} as const;

export type Copy = typeof copy;
