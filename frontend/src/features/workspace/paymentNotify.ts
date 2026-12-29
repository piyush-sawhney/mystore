import { waLink } from "../../lib/customerLinks";
import { formatPaise } from "../../lib/money";

/**
 * WhatsApp handoff after a customer's payment claim is accepted or rejected.
 * Both the payment request sheet and the order detail sheet use this so the
 * customer receives the same wording for the same decision.
 */
export function paymentDecisionWaLink({
  decision,
  buyerName,
  buyerPhone,
  amountPaise,
  orderNumber,
  balanceDuePaise,
  shopName,
}: {
  decision: "received" | "not_received";
  buyerName?: string | null;
  buyerPhone?: string | null;
  amountPaise: number;
  orderNumber?: string | null;
  balanceDuePaise: number;
  shopName?: string | null;
}): string {
  const name = buyerName?.trim() || "there";
  const shop = shopName?.trim() || "our shop";
  const order = orderNumber?.trim();
  const orderLine = order ? ` for order ${order}` : "";
  const amount = formatPaise(amountPaise);

  if (decision === "received") {
    const remaining = Math.max(balanceDuePaise - amountPaise, 0);
    const balanceLine =
      remaining > 0 ? `\nRemaining due: ${formatPaise(remaining)}` : "";
    return waLink(
      buyerPhone,
      `Hi ${name}, thank you! Your payment of ${amount}${orderLine} at ${shop} has been received and confirmed.${balanceLine}`,
    );
  }

  const pendingLine =
    balanceDuePaise > 0 ? `\nThe order balance is still ${formatPaise(balanceDuePaise)}.` : "";
  return waLink(
    buyerPhone,
    `Hi ${name}, we checked but could not find your payment of ${amount}${orderLine} at ${shop}. Please check your UPI/bank statement and share the transaction details.${pendingLine}`,
  );
}
