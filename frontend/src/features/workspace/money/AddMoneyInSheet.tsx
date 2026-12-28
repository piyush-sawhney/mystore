import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { api, errorMessage } from "../../../api/client";
import { AdaptiveSheet } from "../../../components/ui/AdaptiveSheet";
import { Button } from "../../../components/ui/Button";
import { MoneyInput, Select, TextInput } from "../../../components/ui/Field";
import { rupeesToPaise } from "../../../lib/money";
import { useWorkspace } from "../hooks";
import { PAYMENT_MODES, todayLocalDate } from "./AddExpenseSheet";
import type { MoneyCategory } from "./types";

/**
 * Money-in form, kept separate from Add expense: expenses are always money
 * out, and other income is recorded from the Money tab (never from the
 * expense sheet). Order payments remain the normal way money comes in.
 */
export function AddMoneyInSheet({
  open,
  onOpenChange,
  categories,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  categories: MoneyCategory[];
}) {
  const { merchantId } = useWorkspace();
  const queryClient = useQueryClient();
  const today = todayLocalDate();
  const [amount, setAmount] = useState("");
  const [entryDate, setEntryDate] = useState(today);
  const [billRef, setBillRef] = useState("");
  const [gstAmount, setGstAmount] = useState("");
  const [partyGstin, setPartyGstin] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [paymentMode, setPaymentMode] = useState("cash");
  const [party, setParty] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [showAllCategories, setShowAllCategories] = useState(false);

  const options = categories.filter(
    (category) => category.entry_type === "other_income" && category.is_active !== false,
  );

  useEffect(() => {
    if (!open) return;
    setAmount("");
    setEntryDate(todayLocalDate());
    setBillRef("");
    setGstAmount("");
    setPartyGstin("");
    setCategoryId("");
    setPaymentMode("cash");
    setParty("");
    setNote("");
    setError("");
    setShowAllCategories(false);
  }, [open]);

  const gstPaise = rupeesToPaise(gstAmount);
  const amountPaise = rupeesToPaise(amount);
  const gstInvalid = gstPaise > amountPaise;

  const submit = async () => {
    setBusy(true);
    setError("");
    try {
      const { error: apiError } = await api.POST("/api/v1/m/{merchant_id}/money/entries", {
        params: { path: { merchant_id: merchantId } },
        body: {
          entry_type: "other_income",
          amount_paise: amountPaise,
          category_id: categoryId || null,
          payment_mode: paymentMode as "cash",
          party_name: party || null,
          bill_ref: billRef.trim() || null,
          party_gstin: partyGstin.trim() || null,
          gst_amount_paise: gstPaise > 0 ? gstPaise : null,
          occurred_at: entryDate ? `${entryDate}T12:00:00` : null,
          note: note || null,
        },
      });
      if (apiError) throw apiError;
      onOpenChange(false);
      await queryClient.invalidateQueries();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AdaptiveSheet
      open={open}
      onOpenChange={onOpenChange}
      title="Add money in"
      description="Money received that is not an order payment (for example cash you added to the shop)."
      footer={
        <Button
          className="w-full"
          size="lg"
          loading={busy}
          disabled={amountPaise <= 0 || gstInvalid}
          onClick={() => void submit()}
        >
          Save
        </Button>
      }
    >
      <div className="space-y-3">
        <MoneyInput
          label="Amount"
          autoFocus
          value={amount}
          onChange={(event) => setAmount(event.target.value)}
        />
        <TextInput
          label="Date"
          type="date"
          max={today}
          value={entryDate}
          onChange={(event) => setEntryDate(event.target.value)}
        />
        {options.length ? (
          <div className="space-y-1.5">
            <div className="flex flex-wrap gap-1.5">
              {(showAllCategories ? options : options.slice(0, 4)).map((category) => (
                <button
                  key={category.id}
                  type="button"
                  onClick={() => setCategoryId(category.id)}
                  className={
                    categoryId === category.id
                      ? "spatial-chip min-h-11 rounded-full bg-brand-50 px-3 text-[13px] font-medium text-brand-700 ring-1 ring-brand-200"
                      : "spatial-chip min-h-11 rounded-full border border-border-subtle bg-surface px-3 text-[13px] text-ink-secondary"
                  }
                >
                  {category.name}
                </button>
              ))}
              {options.length > 4 ? (
                <button
                  type="button"
                  onClick={() => setShowAllCategories((current) => !current)}
                  className="min-h-9 rounded-full px-3 text-[13px] font-medium text-brand-600"
                >
                  {showAllCategories ? "Less" : `More (${options.length - 4})`}
                </button>
              ) : null}
            </div>
            <p className="text-xs text-ink-muted">
              Categories only group your income. Manage them from Categories on the
              Money page.
            </p>
          </div>
        ) : null}
        <Select
          label="Category"
          hint="search all"
          value={categoryId}
          onChange={(event) => setCategoryId(event.target.value)}
        >
          <option value="">Uncategorised</option>
          {options.map((category) => (
            <option key={category.id} value={category.id}>
              {category.name}
            </option>
          ))}
        </Select>
        <Select
          label="Received via"
          value={paymentMode}
          onChange={(event) => setPaymentMode(event.target.value)}
        >
          {PAYMENT_MODES.map((mode) => (
            <option key={mode.value} value={mode.value}>
              {mode.label}
            </option>
          ))}
        </Select>
        <details className="spatial-card rounded-xl p-3">
          <summary className="cursor-pointer text-[13px] text-ink-secondary">
            Add note / party
          </summary>
          <div className="mt-2 space-y-2">
            <TextInput
              label="Party"
              value={party}
              onChange={(event) => setParty(event.target.value)}
            />
            <TextInput
              label="Bill ref"
              hint="optional"
              placeholder="Bill / invoice no."
              value={billRef}
              onChange={(event) => setBillRef(event.target.value)}
            />
            <MoneyInput
              label="GST amount"
              hint={
                gstInvalid
                  ? "GST cannot be more than the amount"
                  : "optional · feeds GST input credit"
              }
              value={gstAmount}
              onChange={(event) => setGstAmount(event.target.value)}
            />
            <TextInput
              label="Party GSTIN"
              hint="optional"
              maxLength={15}
              value={partyGstin}
              onChange={(event) => setPartyGstin(event.target.value.toUpperCase())}
            />
            <TextInput
              label="Note"
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
          </div>
        </details>
        {error ? (
          <p className="spatial-banner rounded-xl bg-danger-50 border-danger-200 px-3 py-2 text-[13px] text-danger-700">
            {error}
          </p>
        ) : null}
      </div>
    </AdaptiveSheet>
  );
}
