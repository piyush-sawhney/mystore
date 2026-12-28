import type { LocalExtraCharge, LocalOrder, LocalOrderLine } from "./types";

export interface LocalOrderTotalsInput {
  discountType?: "none" | "flat" | "percent";
  discountValue?: number;
  extraCharges?: LocalExtraCharge[];
  roundOffPaise?: number;
}

export interface LocalOrderTotals {
  subtotalPaise: number;
  lineDiscountPaise: number;
  orderDiscountPaise: number;
  discountPaise: number;
  extraChargesPaise: number;
  roundOffPaise: number;
  grandTotalPaise: number;
}

/**
 * Same arithmetic as the workspace total card / backend totals engine for the
 * subset the offline counter supports (no GST): line discounts first, order
 * discount on the remainder, extra charges, then an explicit round-off.
 * `discountValue` is paise for flat and basis points for percent.
 */
export function computeLocalOrderTotals(
  lines: LocalOrderLine[],
  input: LocalOrderTotalsInput = {},
): LocalOrderTotals {
  let subtotalPaise = 0;
  let lineDiscountPaise = 0;
  let baseAfterLineDiscount = 0;
  for (const line of lines) {
    const gross = Math.round((Number(line.qty) || 0) * (Number(line.unitPricePaise) || 0));
    const lineDiscount = Math.min(
      Math.max(Number(line.lineDiscountPaise ?? 0), 0),
      gross,
    );
    subtotalPaise += gross;
    lineDiscountPaise += lineDiscount;
    baseAfterLineDiscount += gross - lineDiscount;
  }
  const discountType = input.discountType ?? "none";
  const discountValue = Math.max(Number(input.discountValue ?? 0), 0);
  let orderDiscountPaise = 0;
  if (discountType === "flat") {
    orderDiscountPaise = Math.min(discountValue, baseAfterLineDiscount);
  } else if (discountType === "percent") {
    const basisPoints = Math.min(discountValue, 10000);
    orderDiscountPaise = Math.round((baseAfterLineDiscount * basisPoints) / 10000);
    orderDiscountPaise = Math.min(orderDiscountPaise, baseAfterLineDiscount);
  }
  const extraChargesPaise = (input.extraCharges ?? []).reduce(
    (sum, charge) => sum + Math.max(Number(charge.amountPaise) || 0, 0),
    0,
  );
  const exact = baseAfterLineDiscount - orderDiscountPaise + extraChargesPaise;
  const adjustment = Number(input.roundOffPaise ?? 0);
  const grandTotalPaise = Math.max(0, exact + adjustment);
  return {
    subtotalPaise,
    lineDiscountPaise,
    orderDiscountPaise,
    discountPaise: lineDiscountPaise + orderDiscountPaise,
    extraChargesPaise,
    roundOffPaise: grandTotalPaise - exact,
    grandTotalPaise,
  };
}

/** Recompute totals for a stored order (used for display / import). */
export function localOrderTotals(order: LocalOrder): LocalOrderTotals {
  return computeLocalOrderTotals(order.lines, {
    discountType: order.discountType ?? "none",
    discountValue: order.discountValue ?? 0,
    extraCharges: order.extraCharges ?? [],
    roundOffPaise: order.roundOffPaise ?? 0,
  });
}
