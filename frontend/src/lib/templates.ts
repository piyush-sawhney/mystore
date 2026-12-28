/**
 * Outbound message catalog + renderer.
 *
 * Everything here runs on ₹0 messaging: native OS links (wa.me, sms:, tel:)
 * for human-to-human messages and VAPID Web Push for platform alerts.
 *
 * Two message layouts share one 4-block assembler:
 *   1. Merchant/brand header (locked)
 *   2. Body & facts (merchant-editable)
 *   3. Isolated CTA + primary link (locked)
 *   4. App credit footer (locked)
 *
 * Merchant body overrides live in `merchants.settings.message_templates`.
 * Overrides only replace Block 2; header, link line and footer can never be
 * overridden.
 *
 * Keep `PUSH_TEMPLATES` / `EMAIL_TEMPLATES` in sync with
 * `backend/src/app/message_templates.py` (see docs/reference/message-templates.md).
 */

import { APP_DOMAIN, APP_NAME } from "./brand";

export type NotifyLanguage = "en" | "hinglish" | "hi";

export const notifyLanguages: NotifyLanguage[] = ["en", "hinglish", "hi"];

export const languageNames: Record<NotifyLanguage, string> = {
  en: "English",
  hinglish: "Hinglish",
  hi: "हिंदी",
};

export type TemplateChannel = "whatsapp" | "sms" | "both";

export type TemplateKey =
  // Merchant -> customer.
  | "storefront_share"
  | "storefront_picks_share"
  | "order_accepted"
  | "order_updated"
  | "order_ready"
  | "order_cancelled"
  | "payment_received"
  | "invoice_ready"
  | "recurring_bill"
  | "khata_reminder"
  | "khata_payment_ack"
  | "booking_reminder"
  | "customer_winback"
  | "booking_rescheduled"
  // Customer -> merchant.
  | "cust_shop_inquiry"
  | "cust_item_inquiry"
  | "cust_order_sent"
  | "cust_payment_proof"
  // Owner -> staff.
  | "staff_invite";

export type TemplateVariables = Record<string, string | number | null | undefined>;

/**
 * transactional: merchant header + event ref + facts (Mode A)
 * promotional: merchant letterhead + optional tagline (Mode B)
 * direct: customer-to-merchant / staff messages, no app wrapper at all
 */
export type TemplateMode = "transactional" | "promotional" | "direct";

export type AppCreditKind = "digital_parchi" | "sent_via" | "online_page" | "none";

export interface MessageTemplate {
  key: TemplateKey;
  label: string;
  channel: TemplateChannel;
  /** Who receives it - used by the settings UI and footer policy. */
  audience: "customer" | "shop" | "team" | "peer";
  mode: TemplateMode;
  /** Mode A: the locked event label under the shop name. */
  eventLabel?: Record<NotifyLanguage, string>;
  /** Mode A: variable used after `#` in the event line. */
  refVariable?: string;
  /** Block 2 presets and merchant override - body only. */
  presets: Record<NotifyLanguage, string>;
  /** Variables that may be inserted into Block 2. */
  variables: string[];
  /** Block 3: localized lead-in above the isolated link. */
  cta?: Record<NotifyLanguage, string>;
  /** Block 3: variable holding the primary URL. */
  linkVariable?: string;
  /** Block 4: contextual app credit prefix. */
  footer: AppCreditKind;
}

/** Locked Block 4 prefixes. {app_name} and {app_domain} are injected at render time. */
export const APP_CREDIT_PREFIXES: Record<Exclude<AppCreditKind, "none">, string> = {
  digital_parchi: "Digital Parchi via",
  sent_via: "Sent via",
  online_page: "Online page on",
};

/**
 * Block 4 app credit. Plain text domain, never https://, so WhatsApp keeps
 * the rich preview on the shop / Digital Parchi URL in Block 3.
 */
export function appCreditLine(kind: AppCreditKind): string {
  if (kind === "none") return "";
  const brand = APP_DOMAIN ? `${APP_NAME} · ${APP_DOMAIN}` : APP_NAME;
  return `_${APP_CREDIT_PREFIXES[kind]} ${brand}_`;
}

export const MESSAGE_TEMPLATES: Record<TemplateKey, MessageTemplate> = {
  // -------------------------------------------------------------------------
  // Mode B - Promotional & share cards (tagline letterhead)
  // -------------------------------------------------------------------------
  storefront_share: {
    key: "storefront_share",
    label: "Share my shop page",
    channel: "both",
    audience: "customer",
    mode: "promotional",
    footer: "online_page",
    linkVariable: "store_url",
    cta: {
      en: "Browse items & order directly:",
      hinglish: "Items dekhein aur seedha order karein:",
      hi: "आइटम देखें और सीधे ऑर्डर करें:",
    },
    variables: [],
    presets: {
      en: "Fresh stock, ready to order.",
      hinglish: "Naya stock, order ke liye taiyaar.",
      hi: "नया स्टॉक, ऑर्डर के लिए तैयार।",
    },
  },
  storefront_picks_share: {
    key: "storefront_picks_share",
    label: "Share picks",
    channel: "both",
    audience: "customer",
    mode: "promotional",
    footer: "online_page",
    linkVariable: "picks_url",
    cta: {
      en: "See photos & order directly:",
      hinglish: "Photos dekhein aur seedha order karein:",
      hi: "फोटो देखें और सीधे ऑर्डर करें:",
    },
    variables: ["tag_label", "items_summary"],
    presets: {
      en: "*{tag_label}*\n{items_summary}",
      hinglish: "*{tag_label}*\n{items_summary}",
      hi: "*{tag_label}*\n{items_summary}",
    },
  },
  customer_winback: {
    key: "customer_winback",
    label: "Say hi to an inactive customer",
    channel: "both",
    audience: "customer",
    mode: "promotional",
    footer: "sent_via",
    linkVariable: "store_url",
    cta: {
      en: "See what's new:",
      hinglish: "Dekhein kya naya hai:",
      hi: "देखें क्या नया है:",
    },
    variables: ["customer_name"],
    presets: {
      en: "Hi {customer_name}, it's been a while! Fresh stock is waiting for you.",
      hinglish: "Namaste {customer_name}, kaafi din ho gaye! Naya stock aapka intezaar kar raha hai.",
      hi: "नमस्ते {customer_name}, काफी दिन हो गए! नया स्टॉक आपका इंतज़ार कर रहा है।",
    },
  },

  // -------------------------------------------------------------------------
  // Mode A - Transactional slips (merchant header + event label)
  // -------------------------------------------------------------------------
  order_accepted: {
    key: "order_accepted",
    label: "Order accepted",
    channel: "both",
    audience: "customer",
    mode: "transactional",
    eventLabel: {
      en: "Order Confirmed",
      hinglish: "Order Confirmed",
      hi: "ऑर्डर कन्फर्म",
    },
    refVariable: "order_no",
    footer: "digital_parchi",
    linkVariable: "parchi_url",
    cta: {
      en: "View Digital Parchi & pay via UPI:",
      hinglish: "Digital Parchi dekhein aur UPI se pay karein:",
      hi: "डिजिटल पर्ची देखें और UPI से पेमेंट करें:",
    },
    variables: ["customer_name", "total"],
    presets: {
      en: "Hi {customer_name}, your order is confirmed.\n• Total: *{total}*",
      hinglish: "Namaste {customer_name}, aapka order confirm ho gaya hai.\n• Total: *{total}*",
      hi: "नमस्ते {customer_name}, आपका ऑर्डर कन्फर्म हो गया है।\n• कुल राशि: *{total}*",
    },
  },
  order_updated: {
    key: "order_updated",
    label: "Order updated",
    channel: "both",
    audience: "customer",
    mode: "transactional",
    eventLabel: {
      en: "Order Updated",
      hinglish: "Order Updated",
      hi: "ऑर्डर अपडेट",
    },
    refVariable: "order_no",
    footer: "digital_parchi",
    linkVariable: "parchi_url",
    cta: {
      en: "View updated slip:",
      hinglish: "Updated Parchi dekhein:",
      hi: "अपडेट की गई पर्ची देखें:",
    },
    variables: ["customer_name", "total"],
    presets: {
      en: "Hi {customer_name}, your order has been updated.\n• Updated total: *{total}*",
      hinglish: "Namaste {customer_name}, aapka order update ho gaya hai.\n• Naya total: *{total}*",
      hi: "नमस्ते {customer_name}, आपका ऑर्डर अपडेट कर दिया गया है।\n• नया कुल: *{total}*",
    },
  },
  order_ready: {
    key: "order_ready",
    label: "Order ready",
    channel: "both",
    audience: "customer",
    mode: "transactional",
    eventLabel: {
      en: "Order Ready",
      hinglish: "Order Ready",
      hi: "ऑर्डर तैयार",
    },
    refVariable: "order_no",
    footer: "digital_parchi",
    linkVariable: "parchi_url",
    cta: {
      en: "View order slip:",
      hinglish: "Order details dekhein:",
      hi: "ऑर्डर विवरण देखें:",
    },
    variables: ["customer_name", "balance_note"],
    presets: {
      en: "Hi {customer_name}, good news — your order is ready!\n{balance_note}",
      hinglish: "Namaste {customer_name}, khushkhabri — aapka order taiyaar hai!\n{balance_note}",
      hi: "नमस्ते {customer_name}, खुशखबरी — आपका ऑर्डर तैयार है!\n{balance_note}",
    },
  },
  order_cancelled: {
    key: "order_cancelled",
    label: "Order cancelled",
    channel: "both",
    audience: "customer",
    mode: "transactional",
    eventLabel: {
      en: "Order Cancelled",
      hinglish: "Order Cancelled",
      hi: "ऑर्डर रद्द",
    },
    refVariable: "order_no",
    footer: "digital_parchi",
    variables: ["customer_name", "refund_note"],
    presets: {
      en: "Hi {customer_name}, your order has been cancelled.\n{refund_note}",
      hinglish: "Namaste {customer_name}, aapka order cancel ho gaya hai.\n{refund_note}",
      hi: "नमस्ते {customer_name}, आपका ऑर्डर रद्द कर दिया गया है।\n{refund_note}",
    },
  },
  payment_received: {
    key: "payment_received",
    label: "Payment received",
    channel: "both",
    audience: "customer",
    mode: "transactional",
    eventLabel: {
      en: "Payment Received",
      hinglish: "Payment Received",
      hi: "पेमेंट प्राप्त",
    },
    refVariable: "order_no",
    footer: "digital_parchi",
    linkVariable: "parchi_url",
    cta: {
      en: "View receipt:",
      hinglish: "Receipt yahan dekhein:",
      hi: "रसीद देखें:",
    },
    variables: ["customer_name", "amount", "balance_note"],
    presets: {
      en: "Thank you {customer_name}! Payment of *{amount}* received.\n{balance_note}",
      hinglish: "Dhanyavaad {customer_name}! *{amount}* ka payment mil gaya hai.\n{balance_note}",
      hi: "धन्यवाद {customer_name}! *{amount}* का भुगतान प्राप्त हुआ।\n{balance_note}",
    },
  },
  invoice_ready: {
    key: "invoice_ready",
    label: "Invoice ready",
    channel: "both",
    audience: "customer",
    mode: "transactional",
    eventLabel: {
      en: "Invoice Ready",
      hinglish: "Bill Ready",
      hi: "बिल तैयार",
    },
    refVariable: "invoice_no",
    footer: "digital_parchi",
    linkVariable: "bill_url",
    cta: {
      en: "View or print your bill:",
      hinglish: "Bill dekhein ya print karein:",
      hi: "बिल देखें या प्रिंट करें:",
    },
    variables: ["customer_name", "total"],
    presets: {
      en: "Hi {customer_name}, your bill is ready.\n• Total: *{total}*",
      hinglish: "Namaste {customer_name}, aapka bill taiyaar hai.\n• Total: *{total}*",
      hi: "नमस्ते {customer_name}, आपका बिल तैयार है।\n• कुल राशि: *{total}*",
    },
  },
  recurring_bill: {
    key: "recurring_bill",
    label: "Recurring bill",
    channel: "both",
    audience: "customer",
    mode: "transactional",
    eventLabel: {
      en: "Recurring Bill",
      hinglish: "Recurring Bill",
      hi: "रिकरिंग बिल",
    },
    footer: "digital_parchi",
    linkVariable: "parchi_url",
    cta: {
      en: "View slip & pay via UPI:",
      hinglish: "Bill dekhein aur UPI se pay karein:",
      hi: "बिल देखें और UPI से पेमेंट करें:",
    },
    variables: ["customer_name", "period_label", "total"],
    presets: {
      en: "Hi {customer_name}, your recurring bill is ready.\n• Bill: *{period_label}*\n• Total: *{total}*",
      hinglish:
        "Namaste {customer_name}, aapka recurring bill taiyaar hai.\n• Bill: *{period_label}*\n• Total: *{total}*",
      hi: "नमस्ते {customer_name}, आपका रिकरिंग बिल तैयार है।\n• बिल: *{period_label}*\n• कुल राशि: *{total}*",
    },
  },
  khata_reminder: {
    key: "khata_reminder",
    label: "Credit due reminder",
    channel: "both",
    audience: "customer",
    mode: "transactional",
    eventLabel: {
      en: "Khata Reminder",
      hinglish: "Khata Reminder",
      hi: "खाता रिमाइंडर",
    },
    footer: "sent_via",
    variables: ["customer_name", "due_amount", "upi_or_store_note"],
    presets: {
      en: "Hi {customer_name}, a gentle reminder from our shop.\n• Pending due: *{due_amount}*\n{upi_or_store_note}\nPlease ignore if already paid.",
      hinglish:
        "Namaste {customer_name}, hamari dukaan se ek chhota reminder.\n• Pending due: *{due_amount}*\n{upi_or_store_note}\nAgar payment ho gaya hai toh kripya ignore karein.",
      hi: "नमस्ते {customer_name}, हमारी दुकान से एक विनम्र रिमाइंडर।\n• बकाया राशि: *{due_amount}*\n{upi_or_store_note}\nयदि भुगतान हो चुका है तो कृपया अनदेखा करें।",
    },
  },
  khata_payment_ack: {
    key: "khata_payment_ack",
    label: "Credit payment receipt",
    channel: "both",
    audience: "customer",
    mode: "transactional",
    eventLabel: {
      en: "Khata Payment Received",
      hinglish: "Khata Payment Received",
      hi: "खाता भुगतान प्राप्त",
    },
    footer: "sent_via",
    variables: ["customer_name", "amount", "remaining_due"],
    presets: {
      en: "Thank you {customer_name}! Received *{amount}*.\n• Remaining due: *{remaining_due}*",
      hinglish: "Dhanyavaad {customer_name}! *{amount}* mil gaye.\n• Baaki due: *{remaining_due}*",
      hi: "धन्यवाद {customer_name}! *{amount}* प्राप्त हुए।\n• बाकी राशि: *{remaining_due}*",
    },
  },
  booking_reminder: {
    key: "booking_reminder",
    label: "Booking reminder",
    channel: "both",
    audience: "customer",
    mode: "transactional",
    eventLabel: {
      en: "Booking Reminder",
      hinglish: "Booking Reminder",
      hi: "बुकिंग रिमाइंडर",
    },
    footer: "sent_via",
    linkVariable: "parchi_url",
    cta: {
      en: "View booking details:",
      hinglish: "Booking details dekhein:",
      hi: "बुकिंग विवरण देखें:",
    },
    variables: ["customer_name", "item_name", "slot_time"],
    presets: {
      en: "Hi {customer_name}, this is a reminder for your booking.\n• Service: *{item_name}*\n• Time: *{slot_time}*",
      hinglish:
        "Namaste {customer_name}, aapki booking ka reminder.\n• Service: *{item_name}*\n• Time: *{slot_time}*",
      hi: "नमस्ते {customer_name}, आपकी बुकिंग का रिमाइंडर।\n• सेवा: *{item_name}*\n• समय: *{slot_time}*",
    },
  },
  booking_rescheduled: {
    key: "booking_rescheduled",
    label: "Booking rescheduled",
    channel: "both",
    audience: "customer",
    mode: "transactional",
    eventLabel: {
      en: "Booking Rescheduled",
      hinglish: "Booking Rescheduled",
      hi: "बुकिंग बदली गई",
    },
    footer: "sent_via",
    linkVariable: "parchi_url",
    cta: {
      en: "View updated details:",
      hinglish: "Updated details dekhein:",
      hi: "अपडेट किया गया विवरण देखें:",
    },
    variables: ["customer_name", "item_name", "slot_time"],
    presets: {
      en: "Hi {customer_name}, your booking has been rescheduled.\n• Service: *{item_name}*\n• New time: *{slot_time}*",
      hinglish:
        "Namaste {customer_name}, aapki booking reschedule ho gayi hai.\n• Service: *{item_name}*\n• Naya time: *{slot_time}*",
      hi: "नमस्ते {customer_name}, आपकी बुकिंग बदल दी गई है।\n• सेवा: *{item_name}*\n• नया समय: *{slot_time}*",
    },
  },

  // -------------------------------------------------------------------------
  // Direct messages - no app header/footer (mode: "direct")
  // -------------------------------------------------------------------------
  cust_shop_inquiry: {
    key: "cust_shop_inquiry",
    label: "Customer asks the shop",
    channel: "whatsapp",
    audience: "shop",
    mode: "direct",
    footer: "none",
    variables: ["shop_name"],
    presets: {
      en: `Hi {shop_name}, I saw your shop page on ${APP_NAME} and have a quick question.`,
      hinglish: `Namaste {shop_name}, maine ${APP_NAME} par aapka shop page dekha — ek chhota sawaal tha.`,
      hi: `नमस्ते {shop_name}, मैंने ${APP_NAME} पर आपका शॉप पेज देखा — एक छोटा सवाल था।`,
    },
  },
  cust_item_inquiry: {
    key: "cust_item_inquiry",
    label: "Customer asks about an item",
    channel: "whatsapp",
    audience: "shop",
    mode: "direct",
    footer: "none",
    variables: ["shop_name", "item_name"],
    presets: {
      en: 'Hi {shop_name}, is "{item_name}" currently available?',
      hinglish: 'Namaste {shop_name}, kya "{item_name}" abhi available hai?',
      hi: 'नमस्ते {shop_name}, क्या "{item_name}" अभी उपलब्ध है?',
    },
  },
  cust_order_sent: {
    key: "cust_order_sent",
    label: "Customer sends order",
    channel: "whatsapp",
    audience: "shop",
    mode: "direct",
    footer: "none",
    variables: ["shop_name", "order_no", "total", "parchi_url"],
    presets: {
      en: "Hi {shop_name}, I've sent order #{order_no} (*{total}*).\nOrder link:\n{parchi_url}",
      hinglish:
        "Namaste {shop_name}, maine order #{order_no} (*{total}*) bhej diya hai.\nOrder link:\n{parchi_url}",
      hi: "नमस्ते {shop_name}, मैंने ऑर्डर #{order_no} (*{total}*) भेज दिया है।\nऑर्डर लिंक:\n{parchi_url}",
    },
  },
  cust_payment_proof: {
    key: "cust_payment_proof",
    label: "Customer informs shop about payment",
    channel: "whatsapp",
    audience: "shop",
    mode: "direct",
    footer: "none",
    variables: ["shop_name", "amount", "order_no", "utr_note"],
    presets: {
      en: "Hi {shop_name}, I have paid *{amount}* for order #{order_no}{utr_note}.",
      hinglish:
        "Namaste {shop_name}, maine order #{order_no} ke liye *{amount}* pay kar diye hain{utr_note}.",
      hi: "नमस्ते {shop_name}, मैंने ऑर्डर #{order_no} के लिए *{amount}* का भुगतान कर दिया है{utr_note}।",
    },
  },
  staff_invite: {
    key: "staff_invite",
    label: "Staff invite",
    channel: "whatsapp",
    audience: "team",
    mode: "direct",
    footer: "none",
    variables: ["shop_name", "role_label", "invite_url"],
    presets: {
      en: "Hi! You've been added to *{shop_name}* as {role_label}. Tap below to set up your login:\n{invite_url}",
      hinglish:
        "Namaste! Aapko *{shop_name}* mein {role_label} ke roop mein add kiya gaya hai. Login setup karne ke liye tap karein:\n{invite_url}",
      hi: "नमस्ते! आपको *{shop_name}* में {role_label} के रूप में जोड़ा गया है। लॉगिन सेट करने के लिए टैप करें:\n{invite_url}",
    },
  },
};

export const TEMPLATE_KEYS = Object.keys(MESSAGE_TEMPLATES) as TemplateKey[];

/** Templates whose footer is the locked platform branding line. */
export function templateHasBrandingFooter(key: TemplateKey): boolean {
  return MESSAGE_TEMPLATES[key].footer !== "none";
}

// ---------------------------------------------------------------------------
// VAPID Web Push (platform -> merchant) - 10 templates, unlocked on all plans.
// ---------------------------------------------------------------------------
export const PUSH_TEMPLATES = {
  push_new_order: {
    label: "New storefront request",
    body: "New order from {customer_name} ({total}) — tap to review",
  },
  push_payment_claim: {
    label: "Customer marked paid",
    body: "{customer_name} marked {amount} paid on #{order_no} — verify UPI",
  },
  push_daily_summary: {
    label: "8:30 PM daily summary",
    body: "Today: {cash_in} across {orders_count} bills · {pending_orders} orders pending · {khata_pending} pending in credit{tomorrow_bookings_note}",
  },
  push_task_due: {
    label: "Task / follow-up due",
    body: "Reminder: {task_title}",
  },
  push_task_assigned: {
    label: "Task assigned to you",
    body: "{assigned_by} assigned you a task: {task_title}",
  },
  push_trial_bonus_unlocked: {
    label: "Trial bonus unlocked",
    body: "90 extra free days unlocked! You completed {bonus_orders} orders — keep growing",
  },
  push_trial_ending: {
    label: "Free trial ending soon",
    body: "{days_left} days left in your free trial · {orders} orders ({gmv}) handled — continue for {renewal_price}",
  },
  push_order_limit_approaching: {
    label: "Free quarterly orders almost used",
    body: "{orders_used} of {orders_limit} free quarterly orders used — upgrade anytime for unlimited bills",
  },
  push_renewal_nudge: {
    label: "Renewal / grace nudge",
    body: "Your shop page stays live — renew in 1 tap ({renewal_price}) for unlimited orders & seats",
  },
} as const;

export type PushTemplateKey = keyof typeof PUSH_TEMPLATES;

// ---------------------------------------------------------------------------
// Transactional email - strictly 2 templates.
// ---------------------------------------------------------------------------
export const EMAIL_TEMPLATES = {
  email_password_reset: {
    label: "Password reset",
    subject: `Reset your ${APP_NAME} password`,
    body: "Use this link to reset your password (valid for 15 minutes): {reset_url}\n\nIf you did not ask for this, ignore this email.",
  },
  email_platform_invoice: {
    label: "Platform invoice / Bill of Supply",
    subject: `Your ${APP_NAME} receipt {invoice_no}`,
    body: `Thanks for your payment of {total}.\n\nInvoice {invoice_no} is attached. {tax_note}\n\n${APP_NAME}`,
  },
} as const;

export type EmailTemplateKey = keyof typeof EMAIL_TEMPLATES;

// ---------------------------------------------------------------------------
// Rendering.
// ---------------------------------------------------------------------------

/** Overrides are body-only and may be per language or shared by all. */
export type TemplateOverride =
  | string
  | Partial<Record<NotifyLanguage, string>>;

export type TemplateOverrides = Partial<Record<string, TemplateOverride>>;

/**
 * Missing optional tokens must not leave "double spaces", empty parentheses
 * or dangling punctuation behind.
 */
export function collapseTemplateText(text: string): string {
  return text
    .replace(/\(\s*\)/g, "")
    .replace(/\[\s*\]/g, "")
    .replace(/<>\s*/g, "")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/[ \t]+([.,!?;:])/g, "$1")
    .replace(/\(\s+/g, "(")
    .replace(/\s+\)/g, ")")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[\s:;,-]+$/, "")
    .trim();
}

/**
 * Body lines: drop lines that became empty after interpolation and collapse
 * accidental blank lines, so optional fields never leave vertical gaps.
 */
export function collapseBodyLines(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.replace(/[ \t]{2,}/g, " ").trimEnd())
    .filter((line) => line.trim().length > 0)
    .join("\n")
    .trim();
}

export function fillTemplate(text: string, variables: TemplateVariables = {}): string {
  const filled = text.replace(/\{(\w+)\}/g, (_match, name: string) => {
    const value = variables[name];
    return value === null || value === undefined ? "" : String(value);
  });
  return collapseTemplateText(filled);
}

export function overrideFor(
  overrides: TemplateOverrides | null | undefined,
  key: TemplateKey,
  language: NotifyLanguage,
): string | undefined {
  const raw = overrides?.[key];
  if (!raw) return undefined;
  if (typeof raw === "string") return raw.trim() || undefined;
  return raw[language]?.trim() || undefined;
}

/** Block 2 only - merchant override wins, else the language preset. */
export function renderTemplateBody(
  key: TemplateKey,
  language: NotifyLanguage,
  variables: TemplateVariables = {},
  overrides?: TemplateOverrides | null,
): string {
  const template = MESSAGE_TEMPLATES[key];
  const override = overrideFor(overrides, key, language);
  const filled = fillTemplate(override ?? template.presets[language], variables);
  return collapseBodyLines(filled);
}

function field(variables: TemplateVariables, name: string | undefined): string {
  if (!name) return "";
  const value = variables[name];
  return value === null || value === undefined ? "" : String(value).trim();
}

/**
 * Full message = locked Block 1 header/letterhead + editable Block 2 body +
 * locked Block 3 CTA/URL + locked Block 4 app credit.
 *
 * Direct templates (customer -> merchant, staff invite) bypass the wrapper.
 */
export function buildCustomerMessage(
  key: TemplateKey,
  language: NotifyLanguage,
  variables: TemplateVariables = {},
  overrides?: TemplateOverrides | null,
): string {
  const template = MESSAGE_TEMPLATES[key];
  const body = renderTemplateBody(key, language, variables, overrides);

  if (template.mode === "direct") return body;

  const blocks: string[] = [];
  const shopName = field(variables, "shop_name");

  if (template.mode === "promotional") {
    const tagline = field(variables, "shop_tagline").replace(/\s+/g, " ");
    const letterhead = [
      shopName ? `*${shopName}*` : "",
      tagline ? `_${tagline}_` : "",
    ].filter(Boolean);
    if (letterhead.length) blocks.push(letterhead.join("\n"));
  } else {
    const eventLabel = template.eventLabel?.[language] ?? "";
    const ref = field(variables, template.refVariable);
    const eventLine = [eventLabel, ref ? `#${ref}` : ""].filter(Boolean).join(" · ");
    const header = [shopName ? `*${shopName}*` : "", eventLine].filter(Boolean);
    if (header.length) blocks.push(header.join("\n"));
  }

  if (body) blocks.push(body);

  if (template.linkVariable) {
    const url = field(variables, template.linkVariable);
    if (url) {
      const cta = template.cta?.[language] ?? "";
      blocks.push([cta, url].filter(Boolean).join("\n"));
    }
  }

  const credit = appCreditLine(template.footer);
  if (credit) blocks.push(credit);

  return blocks.join("\n\n");
}

/** All three presets at once - handy for the notify sheet's language tabs. */
export function notifyMessage(
  key: TemplateKey,
  variables: TemplateVariables = {},
  overrides?: TemplateOverrides | null,
): Record<NotifyLanguage, string> {
  return {
    en: buildCustomerMessage(key, "en", variables, overrides),
    hinglish: buildCustomerMessage(key, "hinglish", variables, overrides),
    hi: buildCustomerMessage(key, "hi", variables, overrides),
  };
}

export function renderPushTemplate(key: PushTemplateKey, variables: TemplateVariables = {}): string {
  return fillTemplate(PUSH_TEMPLATES[key].body, variables);
}

export function renderEmailTemplate(
  key: EmailTemplateKey,
  variables: TemplateVariables = {},
): { subject: string; body: string } {
  const template = EMAIL_TEMPLATES[key];
  return {
    subject: fillTemplate(template.subject, variables),
    body: fillTemplate(template.body, variables),
  };
}
