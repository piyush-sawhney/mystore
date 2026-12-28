import { formatPaise } from "../../lib/money";
import type { OrderPreviewTotals } from "./types";

export interface OrderTotalsCardProps {
  totals: OrderPreviewTotals;
  /** true when the numbers came from the server preview or offline exact math. */
  live: boolean;
  gstEnabled: boolean;
  accepted: boolean;
  itemCount: number;
}

function Row({
  label,
  value,
  strong = false,
}: {
  label: string;
  value: string;
  strong?: boolean;
}) {
  return (
    <div
      className={
        strong
          ? "mt-1 flex justify-between border-t border-border-subtle pt-1 text-[15px] font-semibold text-ink-primary"
          : "flex justify-between text-[13px] text-ink-secondary"
      }
    >
      <span>{label}</span>
      <span className="tabular-nums">{value}</span>
    </div>
  );
}

export function OrderTotalsCard({
  totals,
  live,
  gstEnabled,
  accepted,
  itemCount,
}: OrderTotalsCardProps) {
  const lineDiscount = Number(totals.line_discount_paise ?? 0);
  const discount = Number(totals.discount_paise ?? 0);
  const orderDiscount = Math.max(discount - lineDiscount, 0);
  const extraCharges = Number(totals.extra_charges_paise ?? 0);
  const tax = Number(totals.total_tax_paise ?? 0);
  const roundOff = Number(totals.round_off_paise ?? 0);
  return (
    <div className="spatial-inset space-y-1 rounded-xl px-3 py-2 text-[13px]">
      <Row
        label={`Items (${itemCount})`}
        value={formatPaise(Number(totals.subtotal_paise ?? 0))}
      />
      {lineDiscount > 0 ? (
        <Row label="Line discounts" value={`-${formatPaise(lineDiscount)}`} />
      ) : null}
      {orderDiscount > 0 ? (
        <Row label="Discount" value={`-${formatPaise(orderDiscount)}`} />
      ) : null}
      {extraCharges > 0 ? (
        <Row label="Extra charges" value={`+${formatPaise(extraCharges)}`} />
      ) : null}
      {gstEnabled && tax > 0 ? (
        totals.is_inter_state ? (
          <Row label="IGST (included)" value={formatPaise(Number(totals.igst_paise ?? tax))} />
        ) : (
          <>
            <Row label="CGST (included)" value={formatPaise(Number(totals.cgst_paise ?? 0))} />
            <Row label="SGST (included)" value={formatPaise(Number(totals.sgst_paise ?? 0))} />
          </>
        )
      ) : null}
      {roundOff !== 0 ? (
        <Row
          label="Round off"
          value={`${roundOff > 0 ? "+" : "-"}${formatPaise(Math.abs(roundOff))}`}
        />
      ) : null}
      <Row
        label={accepted ? "Total" : "Estimated total"}
        value={formatPaise(Number(totals.grand_total_paise ?? 0))}
        strong
      />
      <p className="pt-0.5 text-[11px] text-ink-muted">
        {live
          ? "Final total, calculated the same way it will be saved."
          : gstEnabled
            ? "Estimated — GST and final total update when the preview loads."
            : "Estimated total; final total is calculated when you save."}
      </p>
    </div>
  );
}
