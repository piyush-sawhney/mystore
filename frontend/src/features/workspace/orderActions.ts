import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { api, errorMessage } from "../../api/client";

/**
 * Plain order mutations shared by the Today queue: fulfilment actions,
 * payment-claim decisions and recurring-plan billing. The order detail
 * sheet keeps its own confirm path (finalized prices + WhatsApp handoff).
 * Callers own user-facing feedback (toasts, notify sheets); this hook owns
 * busy/error state and cache invalidation.
 */
export function useOrderActions(merchantId: string) {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);
  const [claimBusy, setClaimBusy] = useState<string | null>(null);
  const [error, setError] = useState("");

  const refresh = () => queryClient.invalidateQueries();

  const orderAction = async (
    orderId: string,
    action: "confirm" | "decline" | "start" | "complete" | "cancel",
    reason?: string,
  ): Promise<boolean> => {
    setBusy(`${action}:${orderId}`);
    setError("");
    try {
      const { error: apiError } = await api.POST(
        "/api/v1/m/{merchant_id}/orders/{order_id}/actions/{action}",
        {
          params: { path: { merchant_id: merchantId, order_id: orderId, action } },
          body: { reason: reason ?? null },
        },
      );
      if (apiError) throw apiError;
      await refresh();
      return true;
    } catch (err) {
      setError(errorMessage(err));
      return false;
    } finally {
      setBusy(null);
    }
  };

  const decideClaim = async (
    orderId: string,
    paymentId: string,
    action: "verify" | "reject",
  ): Promise<boolean> => {
    setClaimBusy(`${paymentId}:${action}`);
    setError("");
    try {
      const path = { merchant_id: merchantId, order_id: orderId, payment_id: paymentId };
      const { error: apiError } =
        action === "verify"
          ? await api.POST(
              "/api/v1/m/{merchant_id}/orders/{order_id}/payments/{payment_id}/verify",
              { params: { path }, body: {} },
            )
          : await api.POST(
              "/api/v1/m/{merchant_id}/orders/{order_id}/payments/{payment_id}/reject",
              { params: { path }, body: { reason: "Could not find this payment" } },
            );
      if (apiError) throw apiError;
      await refresh();
      return true;
    } catch (err) {
      setError(errorMessage(err));
      return false;
    } finally {
      setClaimBusy(null);
    }
  };

  const billNow = async (planId: string): Promise<boolean> => {
    setBusy(`bill:${planId}`);
    setError("");
    try {
      const { error: apiError } = await api.POST(
        "/api/v1/m/{merchant_id}/recurring-plans/{plan_id}/bill-now",
        { params: { path: { merchant_id: merchantId, plan_id: planId } } },
      );
      if (apiError) throw apiError;
      await refresh();
      return true;
    } catch (err) {
      setError(errorMessage(err));
      return false;
    } finally {
      setBusy(null);
    }
  };

  /** Returns the number of bills generated, or null on failure / none due. */
  const billAllDue = async (): Promise<number | null> => {
    setBusy("bill:all");
    setError("");
    try {
      const { data, error: apiError } = await api.POST(
        "/api/v1/m/{merchant_id}/recurring-plans/bill-due",
        { params: { path: { merchant_id: merchantId } } },
      );
      if (apiError) throw apiError;
      const result = data as unknown as { billed: unknown[] };
      await refresh();
      return result.billed.length;
    } catch (err) {
      setError(errorMessage(err));
      return null;
    } finally {
      setBusy(null);
    }
  };

  return { busy, claimBusy, error, setError, orderAction, decideClaim, billNow, billAllDue };
}
