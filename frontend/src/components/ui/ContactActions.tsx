import { MessageCircle, MessageSquare, Phone } from "lucide-react";

import { smsLink, telLink, waLink } from "../../lib/customerLinks";

/**
 * The three ways to reach a customer or buyer from one compact row.
 * WhatsApp keeps its brand green; Call and SMS stay neutral.
 */
export function ContactActions({
  phone,
  name,
  message,
}: {
  phone: string;
  name?: string | null;
  message?: string;
}) {
  const text = message ?? `Namaste${name ? ` ${name}` : ""}!`;
  return (
    <div className="grid grid-cols-3 gap-2">
      <a
        href={telLink(phone)}
        className="spatial-key spatial-key-secondary flex h-9 min-h-9 items-center justify-center gap-1.5 rounded-xl text-[13px] font-medium"
      >
        <Phone className="h-4 w-4" /> Call
      </a>
      <a
        href={waLink(phone, text)}
        target="_blank"
        rel="noreferrer"
        className="spatial-key spatial-key-whatsapp flex h-9 min-h-9 items-center justify-center gap-1.5 rounded-xl text-[13px] font-medium"
      >
        <MessageCircle className="h-4 w-4" /> WhatsApp
      </a>
      <a
        href={smsLink(phone, text)}
        className="spatial-key spatial-key-secondary flex h-9 min-h-9 items-center justify-center gap-1.5 rounded-xl text-[13px] font-medium"
      >
        <MessageSquare className="h-4 w-4" /> SMS
      </a>
    </div>
  );
}
