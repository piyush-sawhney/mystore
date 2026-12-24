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
  | "order_confirmed"
  | "order_declined"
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
  // Customer -> merchant.
  | "cust_shop_inquiry"
  | "cust_item_inquiry"
  | "cust_order_sent"
  | "cust_payment_proof"
  // Owner -> staff / referral.
  | "staff_invite"
  | "merchant_referral";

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
  en: `— Sent via ${APP_NAME}`,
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
      en: "Visit {shop_name} to browse our items and send your order: {store_url}",
      hinglish: "{shop_name} par items dekhein aur order bhejein: {store_url}",
      hi: "{shop_name} पर आइटम देखें और अपना ऑर्डर भेजें: {store_url}",
    },
  },
  storefront_picks_share: {
    key: "storefront_picks_share",
    label: "Share picks",
    channel: "both",
    audience: "customer",
    variables: ["shop_name", "tag_label", "items_summary", "picks_url"],
    presets: {
      en: "{tag_label} at {shop_name}: {items_summary}. See details & order here: {picks_url}",
      hinglish: "{tag_label} - {shop_name}: {items_summary}. Details aur order: {picks_url}",
      hi: "{tag_label} - {shop_name}: {items_summary}. विवरण और ऑर्डर यहाँ: {picks_url}",
    },
  },
  order_confirmed: {
    key: "order_confirmed",
    label: "Order confirmed",
    channel: "both",
    audience: "customer",
    variables: ["customer_name", "shop_name", "order_no", "total", "parchi_url"],
    presets: {
      en: "Hi {customer_name}, your order #{order_no} ({total}) is confirmed by {shop_name}. View slip & pay via UPI: {parchi_url}",
      hinglish:
        "Namaste {customer_name}, {shop_name} ne aapka order #{order_no} ({total}) confirm kar diya. Slip dekhein aur UPI se pay karein: {parchi_url}",
      hi: "नमस्ते {customer_name}, {shop_name} ने आपका ऑर्डर #{order_no} ({total}) कन्फर्म कर दिया। स्लिप देखें और UPI से भुगतान करें: {parchi_url}",
    },
  },
  order_declined: {
    key: "order_declined",
    label: "Order declined",
    channel: "both",
    audience: "customer",
    variables: ["customer_name", "shop_name", "order_no", "reason"],
    presets: {
      en: "Hi {customer_name}, sorry we cannot take order #{order_no} at {shop_name} right now ({reason}). Please message us for alternatives.",
      hinglish:
        "Namaste {customer_name}, abhi {shop_name} par order #{order_no} nahi le sakte ({reason}). Kripya dusre option ke liye message karein.",
      hi: "नमस्ते {customer_name}, अभी {shop_name} पर ऑर्डर #{order_no} नहीं ले सकते ({reason})। कृपया विकल्प के लिए संदेश करें।",
    },
  },
  order_updated: {
    key: "order_updated",
    label: "Order updated",
    channel: "both",
    audience: "customer",
    variables: ["customer_name", "order_no", "total", "parchi_url"],
    presets: {
      en: "Hi {customer_name}, your order #{order_no} has been updated. New total: {total}. Updated slip: {parchi_url}",
      hinglish:
        "Namaste {customer_name}, aapka order #{order_no} update ho gaya. Naya total: {total}. Nayi slip: {parchi_url}",
      hi: "नमस्ते {customer_name}, आपका ऑर्डर #{order_no} अपडेट हो गया। नया कुल: {total}। नई स्लिप: {parchi_url}",
    },
  },
  order_ready: {
    key: "order_ready",
    label: "Order ready",
    channel: "both",
    audience: "customer",
    variables: ["customer_name", "shop_name", "order_no", "balance_note", "parchi_url"],
    presets: {
      en: "Hi {customer_name}, your order #{order_no} from {shop_name} is ready! {balance_note} Details: {parchi_url}",
      hinglish:
        "Namaste {customer_name}, {shop_name} se aapka order #{order_no} taiyar hai! {balance_note} Details: {parchi_url}",
      hi: "नमस्ते {customer_name}, {shop_name} से आपका ऑर्डर #{order_no} तैयार है! {balance_note} विवरण: {parchi_url}",
    },
  },
  order_cancelled: {
    key: "order_cancelled",
    label: "Order cancelled",
    channel: "both",
    audience: "customer",
    variables: ["customer_name", "shop_name", "order_no", "refund_note"],
    presets: {
      en: "Hi {customer_name}, order #{order_no} with {shop_name} has been cancelled. {refund_note}",
      hinglish:
        "Namaste {customer_name}, {shop_name} par order #{order_no} cancel ho gaya. {refund_note}",
      hi: "नमस्ते {customer_name}, {shop_name} पर ऑर्डर #{order_no} रद्द हो गया। {refund_note}",
    },
  },
  payment_received: {
    key: "payment_received",
    label: "Payment received",
    channel: "both",
    audience: "customer",
    variables: ["customer_name", "shop_name", "amount", "order_no", "balance_note", "parchi_url"],
    presets: {
      en: "Thank you {customer_name}! Received {amount} for order #{order_no} at {shop_name}. {balance_note} Receipt: {parchi_url}",
      hinglish:
        "Dhanyavaad {customer_name}! {shop_name} par order #{order_no} ke liye {amount} mila. {balance_note} Receipt: {parchi_url}",
      hi: "धन्यवाद {customer_name}! {shop_name} पर ऑर्डर #{order_no} के लिए {amount} प्राप्त हुआ। {balance_note} रसीद: {parchi_url}",
    },
  },
  invoice_ready: {
    key: "invoice_ready",
    label: "Invoice ready",
    channel: "both",
    audience: "customer",
    variables: ["customer_name", "shop_name", "invoice_no", "total", "bill_url"],
    presets: {
      en: "Hi {customer_name}, your bill #{invoice_no} ({total}) from {shop_name} is ready to view/print: {bill_url}",
      hinglish:
        "Namaste {customer_name}, {shop_name} ka bill #{invoice_no} ({total}) dekhne/print karne ke liye taiyar: {bill_url}",
      hi: "नमस्ते {customer_name}, {shop_name} का बिल #{invoice_no} ({total}) देखने/प्रिंट करने के लिए तैयार: {bill_url}",
    },
  },
  recurring_bill: {
    key: "recurring_bill",
    label: "Recurring bill",
    channel: "both",
    audience: "customer",
    variables: ["customer_name", "shop_name", "period_label", "total", "parchi_url"],
    presets: {
      en: "Hi {customer_name}, your {period_label} bill ({total}) from {shop_name} is ready. View & pay via UPI: {parchi_url}",
      hinglish:
        "Namaste {customer_name}, {shop_name} ka {period_label} bill ({total}) taiyar hai. UPI se pay karein: {parchi_url}",
      hi: "नमस्ते {customer_name}, {shop_name} का {period_label} बिल ({total}) तैयार है। UPI से भुगतान करें: {parchi_url}",
    },
  },
  khata_reminder: {
    key: "khata_reminder",
    label: "Khata due reminder",
    channel: "both",
    audience: "customer",
    variables: ["customer_name", "shop_name", "due_amount", "upi_or_store_note"],
    presets: {
      en: "Hi {customer_name}, gentle reminder from {shop_name}: a balance of {due_amount} is pending on your account. {upi_or_store_note}",
      hinglish:
        "Namaste {customer_name}, {shop_name} ki taraf se yaad dilana: aapke khata par {due_amount} baaki hai. {upi_or_store_note}",
      hi: "नमस्ते {customer_name}, {shop_name} की ओर से याद दिलाना: आपके खाते पर {due_amount} बाकी है। {upi_or_store_note}",
    },
  },
  khata_payment_ack: {
    key: "khata_payment_ack",
    label: "Khata payment receipt",
    channel: "both",
    audience: "customer",
    variables: ["customer_name", "shop_name", "amount", "remaining_due"],
    presets: {
      en: "Thank you {customer_name}! Received {amount} at {shop_name}. Updated balance: {remaining_due}.",
      hinglish: "Dhanyavaad {customer_name}! {shop_name} par {amount} mila. Ab balance: {remaining_due}.",
      hi: "धन्यवाद {customer_name}! {shop_name} पर {amount} प्राप्त हुआ। अब बाकी: {remaining_due}।",
    },
  },
  booking_reminder: {
    key: "booking_reminder",
    label: "Booking reminder",
    channel: "both",
    audience: "customer",
    variables: ["customer_name", "shop_name", "item_name", "slot_time", "parchi_url"],
    presets: {
      en: "Hi {customer_name}, reminder for your {item_name} booking with {shop_name} on {slot_time}. Details: {parchi_url}",
      hinglish:
        "Namaste {customer_name}, {shop_name} par aapki {item_name} booking {slot_time} ko hai. Details: {parchi_url}",
      hi: "नमस्ते {customer_name}, {shop_name} पर आपकी {item_name} बुकिंग {slot_time} को है। विवरण: {parchi_url}",
    },
  },
  customer_winback: {
    key: "customer_winback",
    label: "Say hi to an inactive customer",
    channel: "both",
    audience: "customer",
    variables: ["customer_name", "shop_name"],
    presets: {
      en: "Hi {customer_name}, hope you're doing well! Just checking in from {shop_name}. Let us know if we can help with anything.",
      hinglish:
        "Namaste {customer_name}, kaise hain? {shop_name} se bas haal-chaal pooch rahe hain. Kuch chahiye ho to yahin message karein.",
      hi: "नमस्ते {customer_name}, आप कैसे हैं? {shop_name} की ओर से बस हाल-चाल पूछ रहे हैं। कुछ चाहिए हो तो यहीं संदेश करें।",
    },
  },
  cust_shop_inquiry: {
    key: "cust_shop_inquiry",
    label: "Customer asks the shop",
    channel: "whatsapp",
    audience: "shop",
    variables: ["shop_name"],
    presets: {
      en: `Hi {shop_name}, I saw your page on ${APP_NAME} and have a quick question.`,
      hinglish: `Namaste {shop_name}, ${APP_NAME} par aapka page dekha aur ek sawaal hai.`,
      hi: `नमस्ते {shop_name}, ${APP_NAME} पर आपका पेज देखा और एक सवाल है।`,
    },
  },
  cust_item_inquiry: {
    key: "cust_item_inquiry",
    label: "Customer asks about an item",
    channel: "whatsapp",
    audience: "shop",
    variables: ["shop_name", "item_name"],
    presets: {
      en: 'Hi {shop_name}, is "{item_name}" available?',
      hinglish: 'Namaste {shop_name}, kya "{item_name}" available hai?',
      hi: 'नमस्ते {shop_name}, क्या "{item_name}" उपलब्ध है?',
    },
  },
  cust_order_sent: {
    key: "cust_order_sent",
    label: "Customer sends order",
    channel: "whatsapp",
    audience: "shop",
    variables: ["shop_name", "order_no", "total", "parchi_url"],
    presets: {
      en: "Hi {shop_name}, I just sent order #{order_no} ({total}). Link: {parchi_url}",
      hinglish: "Namaste {shop_name}, maine order #{order_no} ({total}) bheja hai. Link: {parchi_url}",
      hi: "नमस्ते {shop_name}, मैंने ऑर्डर #{order_no} ({total}) भेजा है। लिंक: {parchi_url}",
    },
  },
  cust_payment_proof: {
    key: "cust_payment_proof",
    label: "Customer shares payment proof",
    channel: "whatsapp",
    audience: "shop",
    variables: ["shop_name", "amount", "order_no", "utr_note"],
    presets: {
      en: "Hi {shop_name}, I have paid {amount} for order #{order_no}{utr_note}. Sharing the payment screenshot here.",
      hinglish:
        "Namaste {shop_name}, order #{order_no} ke liye {amount} pay kar diya{utr_note}. Payment screenshot yahan hai.",
      hi: "नमस्ते {shop_name}, ऑर्डर #{order_no} के लिए {amount} भुगतान कर दिया{utr_note}। भुगतान का स्क्रीनशॉट यहाँ है।",
    },
  },
  staff_invite: {
    key: "staff_invite",
    label: "Staff invite",
    channel: "whatsapp",
    audience: "team",
    variables: ["shop_name", "role_label", "invite_url"],
    presets: {
      en: "Hi! You've been added to {shop_name} as {role_label}. Tap to join: {invite_url}",
      hinglish:
        "Namaste! Aapko {shop_name} mein {role_label} ke roop mein joda gaya hai. Join karein: {invite_url}",
      hi: "नमस्ते! आपको {shop_name} में {role_label} के रूप में जोड़ा गया है। जुड़ने के लिए टैप करें: {invite_url}",
    },
  },
  merchant_referral: {
    key: "merchant_referral",
    label: "Refer another business",
    channel: "whatsapp",
    audience: "peer",
    variables: ["shop_name", "referral_url"],
    presets: {
      en: `I manage {shop_name}'s orders & Khata on ${APP_NAME} - super simple and free to start. Set up your shop page here: {referral_url}`,
      hinglish:
        `Main {shop_name} ke orders aur Khata ${APP_NAME} par chalata hoon - bahut simple aur free. Apna shop page yahan banayein: {referral_url}`,
      hi: `मैं {shop_name} के ऑर्डर और खाता ${APP_NAME} पर चलाता हूँ - बहुत आसान और मुफ़्त शुरुआत। अपना दुकान पेज यहाँ बनाएं: {referral_url}`,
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
// VAPID Web Push (platform -> merchant) - 7 templates.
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
    body: "Today: {cash_in} collected · {pending_orders} orders pending",
  },
  push_task_due: {
    label: "Task / follow-up due",
    body: "Reminder: {task_title}",
  },
  push_trial_day75: {
    label: "Day 75 trial recap",
    body: "15 days left! You handled {orders} orders & {gmv} — continue to keep unlimited orders and tools",
  },
  push_renewal_nudge: {
    label: "Renewal / grace nudge",
    body: "Your shop page stays live — renew in 1 tap to keep unlimited tools",
  },
  push_referral_earned: {
    label: "Referral reward unlocked",
    body: "Referral credit unlocked! A shop you referred made its first payment",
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
    label: "Platform GST invoice",
    subject: `Your ${APP_NAME} receipt {invoice_no}`,
    body: `Thanks for your payment of {total}.\n\nInvoice {invoice_no} is attached. SAC 998314 · CGST/SGST or IGST as applicable.\n\n${APP_NAME}`,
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
