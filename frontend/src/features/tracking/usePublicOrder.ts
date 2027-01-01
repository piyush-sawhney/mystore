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
  buyer_address: string | null;
  fulfillment_mode: string | null;
  fulfillment_date: string | null;
  customer_note: string | null;
  subtotal_paise: number;
  discount_paise: number;
  discount_label: string | null;
  extra_charges_paise: number;
  extra_charges: Array<{ label: string | null; charge_type: string | null; amount_paise: number }>;
  billed_to_khata_paise: number;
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
  credit_note_number: string | null;
  credited_at: string | null;
  items: Array<{
    id: string;
    name: string;
    variant_label: string | null;
    selected_modifiers: Array<{ group_name?: string; option_label?: string; price_delta_paise?: number }>;
    qty: number;
    unit_price_paise: number | null;
    line_total_paise: number | null;
    line_discount_paise?: number;
    pricing_mode_snapshot?: string;
    is_price_finalized?: boolean;
    tax_rate_bps: number;
    hsn_sac_code: string | null;
    tax_breakdown?: Array<{
      hsn_sac_code: string | null;
      tax_rate_bps: number;
      label: string | null;
      amount_paise: number;
      taxable_value_paise: number;
      tax_amount_paise: number;
      total_paise: number;
    }>;
    customer_note: string | null;
    booking: {
      timing_mode: string;
      starts_at: string | null;
      ends_at: string | null;
      service_ends_at: string | null;
      preferred_label: string | null;
      schedule_label: string | null;
      booking_status: string;
    } | null;
    digital_delivery: {
      delivery_type: string;
      url: string | null;
      file_key: string | null;
      instructions: string | null;
    } | null;
  }>;
  bookings: Array<{
    order_item_id: string | null;
    timing_mode: string;
    starts_at: string | null;
    ends_at: string | null;
    service_ends_at: string | null;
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
    legal_name?: string | null;
    gstin?: string | null;
    full_address?: string | null;
    location_label?: string | null;
    timezone: string;
    google_review_url: string | null;
    whatsapp_number: string | null;
    tagline: string | null;
    logo_url: string | null;
  };
  created_at: string;
  accepted_at: string | null;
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
