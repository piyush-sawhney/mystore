/**
 * Outbound message catalog + renderer.
 *
 * Everything here runs on ₹0 messaging: native OS links (wa.me, sms:, tel:)
 * for human-to-human messages and VAPID Web Push for platform alerts.
 * Merchant body overrides live in `merchants.settings.message_templates`;
 * the platform branding footer is appended here and can never be overridden.
 *
 * Keep `PUSH_TEMPLATES` / `EMAIL_TEMPLATES` in sync with
 * `backend/src/app/message_templates.py` (see docs/reference/message-templates.md).
 */

import { APP_NAME } from "./brand";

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

export interface MessageTemplate {
  key: TemplateKey;
  label: string;
  channel: TemplateChannel;
  /** Who receives it - used to decide whether the branding footer applies. */
  audience: "customer" | "shop" | "team" | "peer";
  variables: string[];
  presets: Record<NotifyLanguage, string>;
}

/** Branding footer, locked after interpolation. Plain text, never a URL. */
export const BRANDING_FOOTERS: Record<NotifyLanguage, string> = {
  en: `— Powered by ${APP_NAME}`,
  hinglish: `— ${APP_NAME} ke zariye bheja gaya`,
  hi: `— ${APP_NAME} द्वारा भेजा गया`,
};

export const MESSAGE_TEMPLATES: Record<TemplateKey, MessageTemplate> = {
  storefront_share: {
    key: "storefront_share",
    label: "Share my shop page",
    channel: "both",
    audience: "customer",
    variables: ["shop_name", "store_url"],
    presets: {
      en: "Browse items and place your order directly with *{shop_name}*:\n{store_url}",
      hinglish: "*{shop_name}* ke items dekhein aur seedha order bhejein:\n{store_url}",
      hi: "*{shop_name}* के आइटम देखें और सीधे ऑर्डर भेजें:\n{store_url}",
    },
  },
  storefront_picks_share: {
    key: "storefront_picks_share",
    label: "Share picks",
    channel: "both",
    audience: "customer",
    variables: ["shop_name", "tag_label", "items_summary", "picks_url"],
    presets: {
      en: "*{tag_label} at {shop_name}*\n{items_summary}\n\nSee photos & order directly:\n{picks_url}",
      hinglish: "*{shop_name} — {tag_label}*\n{items_summary}\n\nPhotos dekhein aur seedha order karein:\n{picks_url}",
      hi: "*{shop_name} — {tag_label}*\n{items_summary}\n\nफोटो देखें और सीधे ऑर्डर करें:\n{picks_url}",
    },
  },
  order_accepted: {
    key: "order_accepted",
    label: "Order accepted",
    channel: "both",
    audience: "customer",
    variables: ["customer_name", "shop_name", "order_no", "total", "parchi_url"],
    presets: {
      en: "Hi {customer_name}, your order #{order_no} with *{shop_name}* is accepted.\nTotal: *{total}*\n\nView Digital Parchi & pay via UPI:\n{parchi_url}",
      hinglish:
        "Namaste {customer_name}, *{shop_name}* par aapka order #{order_no} accept ho gaya hai.\nTotal: *{total}*\n\nDigital Parchi dekhein aur UPI se pay karein:\n{parchi_url}",
      hi: "नमस्ते {customer_name}, *{shop_name}* पर आपका ऑर्डर #{order_no} स्वीकार कर लिया गया है।\nकुल राशि: *{total}*\n\nडिजिटल पर्ची देखें और UPI से पेमेंट करें:\n{parchi_url}",
    },
  },
  order_updated: {
    key: "order_updated",
    label: "Order updated",
    channel: "both",
    audience: "customer",
    variables: ["customer_name", "shop_name", "order_no", "total", "parchi_url"],
    presets: {
      en: "Hi {customer_name}, your order #{order_no} at *{shop_name}* has been updated.\nUpdated total: *{total}*\n\nView updated slip:\n{parchi_url}",
      hinglish:
        "Namaste {customer_name}, *{shop_name}* par aapka order #{order_no} update ho gaya hai.\nNaya total: *{total}*\n\nUpdated Parchi dekhein:\n{parchi_url}",
      hi: "नमस्ते {customer_name}, *{shop_name}* पर आपका ऑर्डर #{order_no} अपडेट कर दिया गया है।\nनया कुल: *{total}*\n\nअपडेट की गई पर्ची देखें:\n{parchi_url}",
    },
  },
  order_ready: {
    key: "order_ready",
    label: "Order ready",
    channel: "both",
    audience: "customer",
    variables: ["customer_name", "shop_name", "order_no", "balance_note", "parchi_url"],
    presets: {
      en: "Hi {customer_name}, your order #{order_no} from *{shop_name}* is ready!\n{balance_note}\n\nOrder slip:\n{parchi_url}",
      hinglish:
        "Namaste {customer_name}, *{shop_name}* par aapka order #{order_no} taiyaar hai!\n{balance_note}\n\nOrder details:\n{parchi_url}",
      hi: "नमस्ते {customer_name}, *{shop_name}* पर आपका ऑर्डर #{order_no} तैयार है!\n{balance_note}\n\nऑर्डर विवरण:\n{parchi_url}",
    },
  },
  order_cancelled: {
    key: "order_cancelled",
    label: "Order cancelled",
    channel: "both",
    audience: "customer",
    variables: ["customer_name", "shop_name", "order_no", "refund_note"],
    presets: {
      en: "Hi {customer_name}, your order #{order_no} with *{shop_name}* has been cancelled.\n{refund_note}",
      hinglish:
        "Namaste {customer_name}, *{shop_name}* par aapka order #{order_no} cancel ho gaya hai.\n{refund_note}",
      hi: "नमस्ते {customer_name}, *{shop_name}* पर आपका ऑर्डर #{order_no} रद्द कर दिया गया है।\n{refund_note}",
    },
  },
  payment_received: {
    key: "payment_received",
    label: "Payment received",
    channel: "both",
    audience: "customer",
    variables: ["customer_name", "shop_name", "amount", "order_no", "balance_note", "parchi_url"],
    presets: {
      en: "Thank you {customer_name}! Received *{amount}* for order #{order_no} at *{shop_name}*.\n{balance_note}\n\nReceipt:\n{parchi_url}",
      hinglish:
        "Dhanyavaad {customer_name}! *{shop_name}* par order #{order_no} ke liye *{amount}* mil gaye hain.\n{balance_note}\n\nReceipt yahan dekhein:\n{parchi_url}",
      hi: "धन्यवाद {customer_name}! *{shop_name}* पर ऑर्डर #{order_no} के लिए *{amount}* प्राप्त हुए।\n{balance_note}\n\nरसीद देखें:\n{parchi_url}",
    },
  },
  invoice_ready: {
    key: "invoice_ready",
    label: "Invoice ready",
    channel: "both",
    audience: "customer",
    variables: ["customer_name", "shop_name", "invoice_no", "total", "bill_url"],
    presets: {
      en: "Hi {customer_name}, your bill #{invoice_no} (*{total}*) from *{shop_name}* is ready to view or print:\n{bill_url}",
      hinglish:
        "Namaste {customer_name}, *{shop_name}* se aapka bill #{invoice_no} (*{total}*) taiyaar hai. Yahan dekhein ya print karein:\n{bill_url}",
      hi: "नमस्ते {customer_name}, *{shop_name}* से आपका बिल #{invoice_no} (*{total}*) तैयार है। यहाँ देखें या प्रिंट करें:\n{bill_url}",
    },
  },
  recurring_bill: {
    key: "recurring_bill",
    label: "Recurring bill",
    channel: "both",
    audience: "customer",
    variables: ["customer_name", "shop_name", "period_label", "total", "parchi_url"],
    presets: {
      en: "Hi {customer_name}, your {period_label} bill from *{shop_name}* is ready.\nTotal: *{total}*\n\nView slip & pay via UPI:\n{parchi_url}",
      hinglish:
        "Namaste {customer_name}, *{shop_name}* ka aapka {period_label} bill taiyaar hai.\nTotal: *{total}*\n\nBill dekhein aur UPI se pay karein:\n{parchi_url}",
      hi: "नमस्ते {customer_name}, *{shop_name}* का आपका {period_label} बिल तैयार है।\nकुल राशि: *{total}*\n\nबिल देखें और UPI से पेमेंट करें:\n{parchi_url}",
    },
  },
  khata_reminder: {
    key: "khata_reminder",
    label: "Credit due reminder",
    channel: "both",
    audience: "customer",
    variables: ["customer_name", "shop_name", "due_amount", "upi_or_store_note"],
    presets: {
      en: "Hi {customer_name}, gentle reminder from *{shop_name}* — *{due_amount}* is pending on your credit.\n{upi_or_store_note}\nPlease ignore if already paid.",
      hinglish:
        "Namaste {customer_name}, *{shop_name}* ki taraf se ek chhota reminder — aapke credit mein *{due_amount}* baki hain.\n{upi_or_store_note}\nAgar payment ho gaya hai toh kripya ignore karein.",
      hi: "नमस्ते {customer_name}, *{shop_name}* की ओर से एक विनम्र रिमाइंडर — आपके खाते में *{due_amount}* बकाया हैं।\n{upi_or_store_note}\nयदि भुगतान हो चुका है तो कृपया अनदेखा करें।",
    },
  },
  khata_payment_ack: {
    key: "khata_payment_ack",
    label: "Credit payment receipt",
    channel: "both",
    audience: "customer",
    variables: ["customer_name", "shop_name", "amount", "remaining_due"],
    presets: {
      en: "Thank you {customer_name}! Received *{amount}* at *{shop_name}*.\nUpdated balance: *{remaining_due}*",
      hinglish: "Dhanyavaad {customer_name}! *{shop_name}* par *{amount}* jama ho gaye hain.\nUpdated balance: *{remaining_due}*",
      hi: "धन्यवाद {customer_name}! *{shop_name}* पर *{amount}* जमा हो गए हैं।\nअपडेट बैलेंस: *{remaining_due}*",
    },
  },
  booking_reminder: {
    key: "booking_reminder",
    label: "Booking reminder",
    channel: "both",
    audience: "customer",
    variables: ["customer_name", "shop_name", "item_name", "slot_time", "parchi_url"],
    presets: {
      en: "Hi {customer_name}, reminder for your *{item_name}* slot at *{shop_name}* on *{slot_time}*.\n\nDetails:\n{parchi_url}",
      hinglish:
        "Namaste {customer_name}, *{shop_name}* par aapki *{item_name}* booking *{slot_time}* ko hai.\n\nDetails:\n{parchi_url}",
      hi: "नमस्ते {customer_name}, *{shop_name}* पर आपकी *{item_name}* बुकिंग *{slot_time}* को है।\n\nविवरण:\n{parchi_url}",
    },
  },
  booking_rescheduled: {
    key: "booking_rescheduled",
    label: "Booking rescheduled",
    channel: "both",
    audience: "customer",
    variables: ["customer_name", "shop_name", "item_name", "slot_time", "parchi_url"],
    presets: {
      en: "Hi {customer_name}, your *{item_name}* booking at *{shop_name}* has been moved to *{slot_time}*.\n\nUpdated details:\n{parchi_url}",
      hinglish:
        "Namaste {customer_name}, *{shop_name}* par aapki *{item_name}* booking ab *{slot_time}* par shift ho gayi hai.\n\nUpdated details:\n{parchi_url}",
      hi: "नमस्ते {customer_name}, *{shop_name}* पर आपकी *{item_name}* बुकिंग अब *{slot_time}* पर बदल दी गई है।\n\nअपडेट विवरण:\n{parchi_url}",
    },
  },
  customer_winback: {
    key: "customer_winback",
    label: "Say hi to an inactive customer",
    channel: "both",
    audience: "customer",
    variables: ["customer_name", "shop_name", "store_url"],
    presets: {
      en: "Hi {customer_name}, it's been a while! See what's fresh at *{shop_name}* this week:\n{store_url}",
      hinglish:
        "Namaste {customer_name}, kaafi din ho gaye! Dekhein *{shop_name}* par is hafte kya naya hai:\n{store_url}",
      hi: "नमस्ते {customer_name}, काफी दिन हो गए! देखें *{shop_name}* पर इस सप्ताह क्या नया है:\n{store_url}",
    },
  },
  cust_shop_inquiry: {
    key: "cust_shop_inquiry",
    label: "Customer asks the shop",
    channel: "whatsapp",
    audience: "shop",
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
    variables: ["shop_name", "order_no", "total", "parchi_url"],
    presets: {
      en: "Hi {shop_name}, I've sent order #{order_no} (*{total}*).\nOrder link:\n{parchi_url}",
      hinglish: "Namaste {shop_name}, maine order #{order_no} (*{total}*) bhej diya hai.\nOrder link:\n{parchi_url}",
      hi: "नमस्ते {shop_name}, मैंने ऑर्डर #{order_no} (*{total}*) भेज दिया है।\nऑर्डर लिंक:\n{parchi_url}",
    },
  },
  cust_payment_proof: {
    key: "cust_payment_proof",
    label: "Customer informs shop about payment",
    channel: "whatsapp",
    audience: "shop",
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
  const audience = MESSAGE_TEMPLATES[key].audience;
  return audience === "customer" || audience === "shop" || audience === "peer";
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

/** Body only - merchant override wins, else the language preset. */
export function renderTemplateBody(
  key: TemplateKey,
  language: NotifyLanguage,
  variables: TemplateVariables = {},
  overrides?: TemplateOverrides | null,
): string {
  const template = MESSAGE_TEMPLATES[key];
  const override = overrideFor(overrides, key, language);
  return fillTemplate(override ?? template.presets[language], variables);
}

/** Full WhatsApp/share text: body + locked branding footer. */
export function buildCustomerMessage(
  key: TemplateKey,
  language: NotifyLanguage,
  variables: TemplateVariables = {},
  overrides?: TemplateOverrides | null,
): string {
  const body = renderTemplateBody(key, language, variables, overrides);
  if (!templateHasBrandingFooter(key)) return body;
  return `${body}\n\n${BRANDING_FOOTERS[language]}`;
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
