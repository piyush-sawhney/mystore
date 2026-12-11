import { useAsync } from "../../lib/useAsync";

export interface PublicOrder {
  order_number: string;
  public_token: string;
  order_status: string;
  has_unfinalized_pricing: boolean;
  payment_status: string;
  status_reason: string | null;
  buyer_name: string | null;
  buyer_phone: string | null;
  fulfillment_mode: string | null;
  customer_note: string | null;
  subtotal_paise: number;
  discount_paise: number;
  extra_charges_paise: number;
  taxable_paise: number;
  cgst_paise: number;
  sgst_paise: number;
  igst_paise: number;
  total_tax_paise: number;
  round_off_paise: number;
  grand_total_paise: number;
  paid_paise: number;
  balance_due_paise: number;
  invoice_number: string | null;
  items: Array<{
    name: string;
    variant_label: string | null;
    selected_modifiers: Array<{ group_name?: string; option_label?: string; price_delta_paise?: number }>;
    qty: number;
    unit_price_paise: number | null;
    line_total_paise: number | null;
    pricing_mode_snapshot?: string;
    is_price_finalized?: boolean;
    tax_rate_bps: number;
    customer_note: string | null;
    digital_delivery: {
      delivery_type: string;
      url: string | null;
      file_key: string | null;
      instructions: string | null;
    } | null;
  }>;
  bookings: Array<{
    scheduling_mode: string;
    starts_at: string | null;
    ends_at: string | null;
    preferred_label: string | null;
    schedule_label: string | null;
    booking_status: string;
  }>;
  payments: Array<{
    amount_paise: number;
    direction: string;
    status: string;
    payment_mode: string;
    utr_reference: string | null;
    occurred_at: string;
  }>;
  upi_link: string | null;
  merchant: {
    slug: string;
    display_name: string;
    whatsapp_number: string | null;
    tagline: string | null;
    logo_url: string | null;
  };
  created_at: string;
  confirmed_at: string | null;
  completed_at: string | null;
}

export function usePublicOrder(token: string) {
  return useAsync<PublicOrder>(
    async () => {
      const response = await fetch(`/api/v1/public/o/${token}`);
      if (!response.ok) throw new Error("Order not found");
      return (await response.json()) as PublicOrder;
    },
    [token],
    { enabled: Boolean(token), refetchInterval: 30_000 },
  );
}
