import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { api, errorMessage } from "../../../api/client";
import { AdaptiveSheet } from "../../../components/ui/AdaptiveSheet";
import { Button } from "../../../components/ui/Button";
import { MoneyInput, Select, TextInput } from "../../../components/ui/Field";
import { rupeesToPaise } from "../../../lib/money";
import { useWorkspace } from "../hooks";
import type { MoneyCategory } from "./types";

function todayLocalDate(): string {
  const d = new Date();
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0"),
  ].join("-");
}

const PAYMENT_MODES = [
  { value: "cash", label: "Cash" },
  { value: "upi", label: "UPI" },
  { value: "bank_transfer", label: "Bank transfer" },
  { value: "card", label: "Card" },
  { value: "other", label: "Other" },
];

/**
 * Shared expense form. Staff only ever see the expense side; managers and
 * owners can also record other income (the server enforces the same rule).
 */
export function AddExpenseSheet({
  open,
  onOpenChange,
  categories,
  canAddIncome,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  categories: MoneyCategory[];
  canAddIncome: boolean;
}) {
  const { merchantId } = useWorkspace();
  const queryClient = useQueryClient();
  const today = todayLocalDate();
  const [entryType, setEntryType] = useState<"expense" | "other_income">("expense");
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

  const effectiveType = canAddIncome ? entryType : "expense";
  const options = categories.filter(
    (category) => category.entry_type === effectiveType && category.is_active !== false,
  );

  const reset = () => {
    setAmount("");
    setEntryDate(todayLocalDate());
    setBillRef("");
    setGstAmount("");
    setPartyGstin("");
    setCategoryId("");
    setParty("");
    setNote("");
    setError("");
  };

  const selectedCategory = options.find((c) => c.id === categoryId);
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
          entry_type: effectiveType,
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
      reset();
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
      title={effectiveType === "expense" ? "Add expense" : "Add money in"}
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
        {canAddIncome ? (
          <div className="spatial-tray flex gap-1 rounded-xl p-1">
            {(["expense", "other_income"] as const).map((value) => (
              <button
                key={value}
                type="button"
                onClick={() => {
                  setEntryType(value);
                  setCategoryId("");
                }}
                className={
                  entryType === value
                    ? "min-h-9 flex-1 rounded-lg bg-surface text-[13px] font-medium shadow-e3"
                    : "min-h-9 flex-1 rounded-lg text-[13px] text-ink-secondary"
                }
              >
                {value === "expense" ? "Money Out" : "Money In"}
              </button>
            ))}
          </div>
        ) : null}
        <MoneyInput
          label="Amount"
          autoFocus
          value={amount}
          onChange={(event) => setAmount(event.target.value)}
        />
        <TextInput
          label="Date"
          hint="backdate if bought earlier"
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
              Categories only group your spending. Pick the closest one - manage
              them from Categories on the Money page.
              {selectedCategory?.accounting_kind === "inventory_purchase"
                ? " Stock purchases count in cash today and hit profit via buying cost when items sell."
                : selectedCategory?.accounting_kind === "non_operating"
                  ? " Personal entries are excluded from profit."
                  : ""}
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
          label="Paid via"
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
            Add bill note / party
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
          <p className="spatial-banner rounded-xl bg-danger-50 border-danger-200 px-3 py-2 text-[13px] text-danger-700">{error}</p>
        ) : null}
      </div>
    </AdaptiveSheet>
  );
}
