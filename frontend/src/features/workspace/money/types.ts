/** Shapes returned by the money endpoints (`backend/src/app/domains/money_tasks`). */

export interface MoneyEntry {
  id: string;
  entry_type: string;
  amount_paise: number;
  payment_mode: string;
  party_name?: string | null;
  bill_ref?: string | null;
  party_gstin?: string | null;
  gst_amount_paise?: number | null;
  category_name?: string | null;
  accounting_kind?: string;
  occurred_at: string;
  status: string;
  note?: string | null;
  void_reason?: string | null;
  voided_at?: string | null;
  order_id?: string | null;
  order_number?: string | null;
  order_status?: string | null;
  customer_id?: string | null;
  customer_name?: string | null;
}

/** Minimal order shape needed to pre-fill an expense link. */
export interface LinkedOrder {
  id: string;
  order_number: string;
  buyer_name?: string | null;
  order_status?: string | null;
  grand_total_paise?: number | null;
  customer_id?: string | null;
}

/** Minimal customer shape needed to pre-fill an expense link. */
export interface LinkedCustomer {
  id: string;
  name: string;
  phone?: string | null;
}

export interface MoneyCategory {
  id: string;
  name: string;
  entry_type: string;
  accounting_kind: string;
  sort_order?: number;
  is_active?: boolean;
}

export interface ExpenseCategoryRow {
  category_name: string;
  amount_paise: number;
  accounting_kind: string;
}

export interface PaymentModeTotal {
  payment_mode: string;
  amount_paise: number;
}

export interface CashflowSummary {
  total_cash_in_paise: number;
  total_cash_out_paise: number;
  net_cashflow_paise: number;
  khata_net_collected_paise?: number;
  walkin_net_collected_paise?: number;
  other_income_paise?: number;
  inflows_by_mode?: PaymentModeTotal[];
  outflows_by_mode?: PaymentModeTotal[];
  expense_breakdown?: Record<string, { amount_paise: number; gst_paise: number }>;
  expenses_by_category: ExpenseCategoryRow[];
}

export interface ProfitSummary {
  gst_enabled: boolean;
  accepted_sales_net_paise: number;
  cogs_paise: number;
  cogs_coverage_pct: number;
  operating_other_income_net_paise: number;
  operating_expenses_net_paise: number;
  gross_profit_paise: number;
  estimated_net_profit_paise: number;
  inventory_purchases_paise: number;
  non_operating_outflows_paise: number;
  non_operating_inflows_paise: number;
  gst_collected_paise: number;
  gst_input_paid_paise: number;
}
