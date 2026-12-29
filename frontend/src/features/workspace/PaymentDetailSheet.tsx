import { useQueryClient } from "@tanstack/react-query";
import { Pencil } from "lucide-react";
import { useEffect, useState } from "react";

import { api, errorMessage } from "../../api/client";
import { AdaptiveSheet } from "../../components/ui/AdaptiveSheet";
import { Button } from "../../components/ui/Button";
import {
  DateInput,
  MoneyInput,
  Select,
  TextInput,
} from "../../components/ui/Field";
import { MoneyAmount } from "../../components/ui/MoneyAmount";
import { localYmd } from "../../lib/date";
import { paiseToRupees, rupeesToPaise } from "../../lib/money";
import { formatDmy, titleCase } from "../../lib/utils";
import { useWorkspace } from "./hooks";
import { PAYMENT_MODES, todayLocalDate } from "./money/MoneyEntrySheet";

/**
 * One payment or customer payment request, opened from an order's payment
 * list or directly from the Payment Request sheet. Merchants can edit the
 * payment details here; the customer-facing pages are unaffected.
 */
export function PaymentDetailSheet({
  payment,
  orderId,
  orderNumber,
  open,
  onOpenChange,
  canVerifyPayment,
  canVoidPayment,
  canEditPayment,
  paymentBusy,
  onDecide,
  onStartVoid,
}: {
  payment: Record<string, unknown> | null;
  orderId?: string | null;
  orderNumber?: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  canVerifyPayment: boolean;
  canVoidPayment: boolean;
  canEditPayment: boolean;
  paymentBusy: string | null;
  onDecide: (paymentId: string, action: "verify" | "reject") => Promise<boolean>;
  onStartVoid: (paymentId: string) => void;
}) {
  const { merchantId } = useWorkspace();
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editError, setEditError] = useState("");
  const [amount, setAmount] = useState("");
  const [mode, setMode] = useState("cash");
  const [date, setDate] = useState(todayLocalDate());
  const [originalDate, setOriginalDate] = useState(todayLocalDate());
  const [originalOccurredAt, setOriginalOccurredAt] = useState<string | null>(null);
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");

  const paymentId = payment ? String(payment.id) : null;
  useEffect(() => {
    setEditing(false);
    setEditError("");
  }, [open, paymentId]);

  if (!payment) return null;
  const status = String(payment.status ?? "");
  const inflow = String(payment.direction ?? "inflow") === "inflow";
  const when = payment.occurred_at ?? payment.created_at;

  const decide = (action: "verify" | "reject") => {
    void onDecide(String(payment.id), action).then((ok) => {
      if (ok) onOpenChange(false);
    });
  };

  const beginEdit = () => {
    const original = when
      ? localYmd(new Date(String(when)))
      : todayLocalDate();
    setAmount(paiseToRupees(Number(payment.amount_paise ?? 0)));
    setMode(String(payment.payment_mode ?? "cash"));
    setDate(original);
    setOriginalDate(original);
    setOriginalOccurredAt(
      payment.occurred_at ? String(payment.occurred_at) : null,
    );
    setReference(payment.utr_reference ? String(payment.utr_reference) : "");
    setNote(payment.note ? String(payment.note) : "");
    setEditError("");
    setEditing(true);
  };

  const save = async () => {
    if (!paymentId) return;
    setSaving(true);
    setEditError("");
    try {
      const { error: apiError } = await api.PATCH(
        "/api/v1/m/{merchant_id}/orders/{order_id}/payments/{payment_id}",
        {
          params: {
            path: {
              merchant_id: merchantId,
              order_id: String(payment.order_id ?? orderId ?? ""),
              payment_id: paymentId,
            },
          },
          body: {
            amount_paise: rupeesToPaise(amount),
            payment_mode: mode as
              | "upi"
              | "cash"
              | "bank_transfer"
              | "card"
              | "other",
            occurred_at:
              date === originalDate && originalOccurredAt
                ? originalOccurredAt
                : date
                  ? new Date(`${date}T12:00:00`).toISOString()
                  : null,
            utr_reference: reference.trim() || null,
            note: note.trim() || null,
          },
        },
      );
      if (apiError) throw apiError;
      setEditing(false);
      onOpenChange(false);
      await queryClient.invalidateQueries();
    } catch (err) {
      setEditError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <AdaptiveSheet
      open={open}
      onOpenChange={onOpenChange}
      title={
        editing ? "Edit Payment" : status === "claimed" ? "Payment Request" : "Payment"
      }
      description={orderNumber ? `Order ${orderNumber}` : undefined}
      footer={
        editing ? (
          <div className="flex gap-2">
            <Button
              variant="secondary"
              className="flex-1"
              disabled={saving}
              onClick={() => setEditing(false)}
            >
              Cancel
            </Button>
            <Button
              className="flex-1"
              loading={saving}
              disabled={!date || rupeesToPaise(amount) <= 0}
              onClick={() => void save()}
            >
              Save Changes
            </Button>
          </div>
        ) : undefined
      }
    >
      {editing ? (
        <div className="space-y-3 pb-2">
          <MoneyInput
            label="Amount received"
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
            autoFocus
          />
          <Select
            label="Payment type"
            value={mode}
            onChange={(event) => setMode(event.target.value)}
          >
            {PAYMENT_MODES.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </Select>
          <DateInput
            label="Date"
            max={todayLocalDate()}
            value={date}
            onChange={(event) => setDate(event.target.value)}
          />
          <TextInput
            label="Reference number"
            hint="optional"
            maxLength={120}
            placeholder="UTR / UPI reference"
            value={reference}
            onChange={(event) => setReference(event.target.value)}
          />
          <TextInput
            label="Note"
            hint="optional"
            maxLength={240}
            placeholder="Anything to remember about this payment"
            value={note}
            onChange={(event) => setNote(event.target.value)}
          />
          {editError ? (
            <p className="spatial-banner rounded-xl bg-danger-50 border-danger-200 px-3 py-2 text-[13px] text-danger-700">
              {editError}
            </p>
          ) : null}
        </div>
      ) : (
        <div className="space-y-3 pb-2">
          <div className="spatial-card flex items-center justify-between gap-3 rounded-xl px-3 py-3">
            <p className="min-w-0 truncate text-[14px] font-medium">
              {titleCase(String(payment.payment_mode ?? "other"))}
            </p>
            <MoneyAmount
              paise={Number(payment.amount_paise ?? 0)}
              size="sm"
              tone={inflow ? "positive" : "due"}
            />
          </div>
          <dl className="spatial-inset grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-2 rounded-xl p-3 text-[13px]">
            <dt className="text-ink-secondary">Date</dt>
            <dd className="text-right">
              {when ? formatDmy(String(when)) : "—"}
            </dd>
            <dt className="text-ink-secondary">Reference number</dt>
            <dd className="truncate text-right">
              {payment.utr_reference ? String(payment.utr_reference) : "—"}
            </dd>
            <dt className="text-ink-secondary">Note</dt>
            <dd className="break-words text-right">
              {payment.note ? String(payment.note) : "—"}
            </dd>
          </dl>
          {canEditPayment ? (
            <Button
              variant="secondary"
              className="w-full"
              leading={<Pencil className="h-4 w-4" />}
              disabled={paymentBusy !== null}
              onClick={beginEdit}
            >
              Edit payment details
            </Button>
          ) : null}
          {status === "claimed" && canVerifyPayment ? (
            <div className="flex gap-2">
              <Button
                variant="danger"
                className="min-w-0 flex-1 rounded-full px-2 text-[12px]"
                loading={paymentBusy === `${String(payment.id)}:reject`}
                disabled={paymentBusy !== null}
                onClick={() => decide("reject")}
              >
                Not received
              </Button>
              <Button
                variant="positive"
                className="min-w-0 flex-1 rounded-full px-2 text-[12px]"
                loading={paymentBusy === `${String(payment.id)}:verify`}
                disabled={paymentBusy !== null}
                onClick={() => decide("verify")}
              >
                Received
              </Button>
            </div>
          ) : status === "verified" && canVoidPayment ? (
            <Button
              variant="danger"
              className="w-full"
              disabled={paymentBusy !== null}
              onClick={() => {
                onOpenChange(false);
                onStartVoid(String(payment.id));
              }}
            >
              Cancel payment
            </Button>
          ) : null}
        </div>
      )}
    </AdaptiveSheet>
  );
}
