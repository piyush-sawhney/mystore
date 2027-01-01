import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { api, errorMessage } from "../../../api/client";
import { useAuth } from "../../../auth/AuthProvider";
import { AdaptiveSheet } from "../../../components/ui/AdaptiveSheet";
import { AsyncCombobox, type ComboboxOption } from "../../../components/ui/AsyncCombobox";
import { Button } from "../../../components/ui/Button";
import { MoneyInput, Select, TextInput } from "../../../components/ui/Field";
import { formatPaise, rupeesToPaise } from "../../../lib/money";
import { hasPermission, moneyPermissions } from "../../../lib/permissions";
import { titleCase } from "../../../lib/utils";
import { useWorkspace, type CustomerRow, type OrderRow } from "../hooks";
import type { LinkedCustomer, LinkedOrder, MoneyCategory } from "./types";

export type MoneyEntryMode = "expense" | "other_income";

export function todayLocalDate(): string {
  const d = new Date();
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0"),
  ].join("-");
}

export const PAYMENT_MODES = [
  { value: "cash", label: "Cash" },
  { value: "upi", label: "UPI" },
  { value: "bank_transfer", label: "Bank transfer" },
  { value: "card", label: "Card" },
  { value: "other", label: "Other" },
];

/**
 * Shared Expenses / Payment Received form. Both directions use the same fields,
 * link controls and party/GST details; only the category list, title and GST
 * hint differ. `entry_type` on the API remains "expense" / "other_income".
 */
export function MoneyEntrySheet({
  open,
  onOpenChange,
  mode,
  categories,
  initialOrder = null,
  initialCustomer = null,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mode: MoneyEntryMode;
  categories: MoneyCategory[];
  initialOrder?: LinkedOrder | null;
  initialCustomer?: LinkedCustomer | null;
}) {
  const { merchantId } = useWorkspace();
  const { membership } = useAuth();
  const queryClient = useQueryClient();
  const today = todayLocalDate();
  const canManageCategories =
    hasPermission(membership, moneyPermissions.ledgerManage) ||
    hasPermission(membership, moneyPermissions.nonOperatingManage);
  const canManagePersonal = hasPermission(
    membership,
    moneyPermissions.nonOperatingManage,
  );
  const [amount, setAmount] = useState("");
  const [entryDate, setEntryDate] = useState(today);
  const [billRef, setBillRef] = useState("");
  const [gstAmount, setGstAmount] = useState("");
  const [partyGstin, setPartyGstin] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [categoryAdding, setCategoryAdding] = useState(false);
  const [categoryName, setCategoryName] = useState("");
  const [categoryKind, setCategoryKind] = useState<
    "operating" | "inventory_purchase" | "non_operating"
  >("operating");
  const [categoryBusy, setCategoryBusy] = useState(false);
  const [categoryError, setCategoryError] = useState("");
  const [paymentMode, setPaymentMode] = useState("cash");
  const [party, setParty] = useState("");
  const [note, setNote] = useState("");
  const [order, setOrder] = useState<LinkedOrder | null>(initialOrder);
  const [customer, setCustomer] = useState<LinkedCustomer | null>(initialCustomer);
  const [customerFromOrder, setCustomerFromOrder] = useState(
    Boolean(initialOrder?.customer_id && initialCustomer),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const isMoneyOut = mode === "expense";
  const options = categories.filter(
    (category) => category.entry_type === mode && category.is_active !== false,
  );

  // Seed on open so a fresh sheet never carries the previous draft or the
  // other direction's category, while an order sheet can pre-link its order.
  useEffect(() => {
    if (!open) return;
    const seededOrder = initialOrder ?? null;
    const seededCustomer = initialCustomer ?? null;
    setAmount("");
    setEntryDate(todayLocalDate());
    setBillRef("");
    setGstAmount("");
    setPartyGstin("");
    setCategoryId("");
    setCategoryAdding(false);
    setCategoryName("");
    setCategoryKind("operating");
    setCategoryError("");
    setPaymentMode("cash");
    setParty(seededOrder?.buyer_name ?? seededCustomer?.name ?? "");
    setNote("");
    setError("");
    setOrder(seededOrder);
    setCustomer(seededCustomer);
    setCustomerFromOrder(Boolean(seededOrder?.customer_id && seededCustomer));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, mode, initialOrder?.id, initialCustomer?.id]);

  const selectedCategory = options.find((category) => category.id === categoryId);
  const gstPaise = rupeesToPaise(gstAmount);
  const amountPaise = rupeesToPaise(amount);
  const gstInvalid = gstPaise > amountPaise;

  const createCategory = async () => {
    if (!categoryName.trim()) return;
    setCategoryBusy(true);
    setCategoryError("");
    try {
      const { data, error: apiError } = await api.POST(
        "/api/v1/m/{merchant_id}/money/categories",
        {
          params: { path: { merchant_id: merchantId } },
          body: {
            entry_type: mode,
            name: categoryName.trim(),
            accounting_kind:
              mode === "other_income" && categoryKind === "inventory_purchase"
                ? "operating"
                : categoryKind,
            sort_order: 0,
            is_active: true,
          },
        },
      );
      if (apiError) throw apiError;
      const created = data as unknown as MoneyCategory | undefined;
      await queryClient.invalidateQueries({
        queryKey: ["money-categories", merchantId],
      });
      setCategoryId(created?.id ?? "");
      setCategoryAdding(false);
      setCategoryName("");
      setCategoryKind("operating");
    } catch (err) {
      setCategoryError(errorMessage(err));
    } finally {
      setCategoryBusy(false);
    }
  };

  const pickOrder = (option: ComboboxOption<LinkedOrder> | null) => {
    const picked = option?.data ?? null;
    setOrder(picked);
    if (!picked) {
      if (customerFromOrder) {
        setCustomer(null);
        setCustomerFromOrder(false);
      }
      return;
    }
    if (party.trim() === "") setParty(picked.buyer_name ?? "");
    if (picked.customer_id) {
      setCustomer({ id: picked.customer_id, name: picked.buyer_name || "Customer" });
      setCustomerFromOrder(true);
    } else if (customerFromOrder) {
      // Switching to an order without a customer drops the auto-filled one.
      setCustomer(null);
      setCustomerFromOrder(false);
    }
  };

  const pickCustomer = (option: ComboboxOption<LinkedCustomer> | null) => {
    const picked = option?.data ?? null;
    setCustomer(picked);
    setCustomerFromOrder(false);
    if (picked && party.trim() === "") setParty(picked.name);
  };

  const submit = async () => {
    setBusy(true);
    setError("");
    try {
      const { error: apiError } = await api.POST("/api/v1/m/{merchant_id}/money/entries", {
        params: { path: { merchant_id: merchantId } },
        body: {
          entry_type: mode,
          amount_paise: amountPaise,
          category_id: categoryId || null,
          payment_mode: paymentMode as "cash",
          party_name: party || null,
          bill_ref: billRef.trim() || null,
          party_gstin: partyGstin.trim() || null,
          gst_amount_paise: gstPaise > 0 ? gstPaise : null,
          occurred_at: entryDate ? `${entryDate}T12:00:00` : null,
          note: note || null,
          order_id: order?.id ?? null,
          customer_id: customer?.id ?? null,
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

  const customerLocked = Boolean(order?.customer_id);

  return (
    <AdaptiveSheet
      open={open}
      onOpenChange={onOpenChange}
      title={isMoneyOut ? "Expenses" : "Payment Received"}
      description={
        isMoneyOut
          ? undefined
          : "Payment received that is not an order payment (for example cash you added to the shop)."
      }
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
          hint={isMoneyOut ? "backdate if bought earlier" : "backdate if received earlier"}
          type="date"
          max={today}
          value={entryDate}
          onChange={(event) => setEntryDate(event.target.value)}
        />
        <div className="space-y-1.5">
          <Select
            label={isMoneyOut ? "Expense category" : "Payment Received category"}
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
          {canManageCategories && !categoryAdding ? (
            <button
              type="button"
              className="min-h-8 text-xs font-medium text-brand-700 underline"
              onClick={() => {
                setCategoryError("");
                setCategoryAdding(true);
              }}
            >
              New {isMoneyOut ? "expense" : "Payment Received"} category
            </button>
          ) : null}
          {categoryAdding ? (
            <div className="spatial-card space-y-2 rounded-xl p-3">
              <p className="text-[13px] font-medium text-ink-secondary">
                New {isMoneyOut ? "expense" : "Payment Received"} category
              </p>
              <TextInput
                label="Category name"
                autoFocus
                placeholder="Enter category name"
                value={categoryName}
                onChange={(event) => setCategoryName(event.target.value)}
              />
              <Select
                label="What is it?"
                value={categoryKind}
                onChange={(event) =>
                  setCategoryKind(event.target.value as typeof categoryKind)
                }
              >
                <option value="operating">Running cost</option>
                {isMoneyOut ? (
                  <option value="inventory_purchase">Stock purchase</option>
                ) : null}
                {canManagePersonal ? (
                  <option value="non_operating">Personal (owner)</option>
                ) : null}
              </Select>
              {categoryError ? (
                <p
                  role="alert"
                  className="spatial-banner rounded-xl bg-danger-50 border-danger-200 px-3 py-2 text-[13px] text-danger-700"
                >
                  {categoryError}
                </p>
              ) : null}
              <div className="flex gap-2">
                <Button
                  variant="secondary"
                  className="flex-1"
                  disabled={categoryBusy}
                  onClick={() => {
                    setCategoryAdding(false);
                    setCategoryName("");
                    setCategoryKind("operating");
                    setCategoryError("");
                  }}
                >
                  Cancel
                </Button>
                <Button
                  className="flex-1"
                  loading={categoryBusy}
                  disabled={!categoryName.trim()}
                  onClick={() => void createCategory()}
                >
                  Save category
                </Button>
              </div>
            </div>
          ) : null}
          {options.length === 0 ? (
            <p className="text-xs text-ink-muted">
              No {isMoneyOut ? "expense" : "Payment Received"} categories yet.{" "}
              {canManageCategories
                ? `Create one above or from Categories on the Money page.`
                : "Ask an owner or manager to add one."}
            </p>
          ) : selectedCategory?.accounting_kind === "inventory_purchase" ? (
            <p className="text-xs text-ink-muted">
              Stock purchases count in cash today and hit profit via buying cost when
              items sell.
            </p>
          ) : selectedCategory?.accounting_kind === "non_operating" ? (
            <p className="text-xs text-ink-muted">
              Personal entries are excluded from profit.
            </p>
          ) : (
            <p className="text-xs text-ink-muted">
              Categories only group your {isMoneyOut ? "spending" : "income"}. Pick the
              closest one - manage them from Categories on the Money page.
            </p>
          )}
        </div>
        <Select
          label="Paid via"
          value={paymentMode}
          onChange={(event) => setPaymentMode(event.target.value)}
        >
          {PAYMENT_MODES.map((payment) => (
            <option key={payment.value} value={payment.value}>
              {payment.label}
            </option>
          ))}
        </Select>
        <AsyncCombobox<LinkedOrder>
          label="Link order"
          hint="optional"
          placeholder="Type order no., customer or item"
          cacheKey={`orders:${merchantId}`}
          emptyText="No orders match."
          value={
            order
              ? {
                  id: order.id,
                  primary: `Order ${order.order_number}`,
                  secondary: [
                    order.buyer_name || "",
                    order.order_status ? titleCase(order.order_status) : "",
                    order.grand_total_paise != null
                      ? formatPaise(order.grand_total_paise)
                      : "",
                  ]
                    .filter(Boolean)
                    .join(" · "),
                  data: order,
                }
              : null
          }
          onChange={pickOrder}
          load={async (search) => {
            const { data, error: apiError } = await api.GET(
              "/api/v1/m/{merchant_id}/orders",
              {
                params: {
                  path: { merchant_id: merchantId },
                  query: { q: search, limit: 8 },
                },
              },
            );
            if (apiError || !data) return [];
            return (
              (data as unknown as { items: OrderRow[] }).items ?? []
            ).map((row) => ({
              id: row.id,
              primary: `Order ${row.order_number}`,
              secondary: [
                row.buyer_name || "",
                titleCase(row.order_status),
                formatPaise(row.grand_total_paise ?? 0),
              ]
                .filter(Boolean)
                .join(" · "),
              data: {
                id: row.id,
                order_number: row.order_number,
                buyer_name: row.buyer_name,
                order_status: row.order_status,
                grand_total_paise: row.grand_total_paise,
                customer_id: row.customer_id,
              },
            }));
          }}
        />
        {order?.order_status === "cancelled" ? (
          <p
            role="status"
            className="spatial-banner rounded-xl bg-attention-50 border-attention-200 px-3 py-2 text-[13px] text-attention-700"
          >
            This order is cancelled. You can still link this entry, but check it is the
            right order.
          </p>
        ) : null}
        {customerLocked ? (
          <div className="spatial-banner flex items-center justify-between gap-2 rounded-xl bg-brand-50 border-brand-200 px-3 py-2 text-[13px] text-brand-700">
            <span className="min-w-0 truncate">
              Customer: {customer?.name ?? "from order"}
            </span>
            <span className="shrink-0 text-ink-muted">from order</span>
          </div>
        ) : (
          <AsyncCombobox<LinkedCustomer>
            label="Link customer"
            hint="optional"
            placeholder="Type name or phone"
            cacheKey={`customers:${merchantId}`}
            emptyText="No customers match."
            value={
              customer
                ? {
                    id: customer.id,
                    primary: customer.name,
                    secondary: customer.phone ?? undefined,
                    data: customer,
                  }
                : null
            }
            onChange={pickCustomer}
            load={async (search) => {
              const { data, error: apiError } = await api.GET(
                "/api/v1/m/{merchant_id}/customers",
                {
                  params: {
                    path: { merchant_id: merchantId },
                    query: { q: search, limit: 8 },
                  },
                },
              );
              if (apiError || !data) return [];
              return (
                (data as unknown as { items: CustomerRow[] }).items ?? []
              ).map((row) => ({
                id: row.id,
                primary: row.name,
                secondary: row.phone ?? undefined,
                data: { id: row.id, name: row.name, phone: row.phone },
              }));
            }}
          />
        )}
        <details className="spatial-card rounded-xl p-3" open={order || customer ? true : undefined}>
          <summary className="cursor-pointer text-[13px] text-ink-secondary">
            Party &amp; GST details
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
                  : isMoneyOut
                    ? "optional · feeds GST input credit"
                    : "optional · GST included in the amount"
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
