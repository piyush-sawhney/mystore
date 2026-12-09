import { ListOrdered, Minus, Plus, ReceiptText, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import { AdaptiveSheet } from "../../components/ui/AdaptiveSheet";
import { Button } from "../../components/ui/Button";
import { Select, TextInput } from "../../components/ui/Field";
import { MoneyAmount } from "../../components/ui/MoneyAmount";
import { StatusBadge } from "../../components/ui/StatusBadge";
import { formatDateTime } from "../../lib/utils";
import { useLocal } from "../LocalProvider";
import type { LocalItem, LocalOrder, LocalOrderLine } from "../types";

const filters = [
  { key: "all", label: "All" },
  { key: "open", label: "Open" },
  { key: "done", label: "Done" },
] as const;

function paymentStatus(order: LocalOrder): string {
  if (order.paidPaise <= 0) return "unpaid";
  return order.paidPaise >= order.grandTotalPaise ? "paid" : "partial";
}

export function LocalOrdersPage({
  intent,
  onIntentDone,
}: {
  intent: string | null;
  onIntentDone: () => void;
}) {
  const { items, customers, orders, createOrder, setOrderStatus, recordPayment } = useLocal();
  const [filter, setFilter] = useState<string>("all");
  const [createOpen, setCreateOpen] = useState(false);
  const [customerId, setCustomerId] = useState("");
  const [lines, setLines] = useState<LocalOrderLine[]>([]);
  const [note, setNote] = useState("");
  const [variantChoice, setVariantChoice] = useState<Record<string, string>>({});

  useEffect(() => {
    if (intent === "create") {
      setCreateOpen(true);
      onIntentDone();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [intent]);

  const total = lines.reduce((sum, line) => sum + Math.round(line.qty * line.unitPricePaise), 0);

  const visible = useMemo(
    () =>
      orders.filter((order) => {
        if (filter === "open") return ["requested", "confirmed"].includes(order.status);
        if (filter === "done") return ["completed", "canceled"].includes(order.status);
        return true;
      }),
    [orders, filter],
  );

  const addLine = (item: LocalItem) => {
    const variantId = variantChoice[item.id] ?? "";
    const variant = item.variants.find((row) => row.id === variantId);
    const unitPricePaise = variant?.pricePaise ?? item.pricePaise;
    const key = `${item.id}:${variant?.id ?? ""}`;
    setLines((current) => {
      const existing = current.find((line) => `${line.itemId}:${line.variantId ?? ""}` === key);
      if (existing) {
        return current.map((line) =>
          `${line.itemId}:${line.variantId ?? ""}` === key
            ? { ...line, qty: line.qty + 1 }
            : line,
        );
      }
      return [
        ...current,
        {
          itemId: item.id,
          variantId: variant?.id ?? null,
          name: item.name,
          variantLabel: variant?.label ?? null,
          qty: 1,
          unitPricePaise,
        },
      ];
    });
  };

  const resetCreate = () => {
    setCustomerId("");
    setLines([]);
    setNote("");
    setVariantChoice({});
  };

  const saveOrder = async () => {
    if (lines.length === 0) return;
    await createOrder({
      customerId: customerId || null,
      lines,
      note: note || null,
      confirmed: true,
    });
    resetCreate();
    setCreateOpen(false);
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between pt-1">
        <h1 className="text-xl font-semibold tracking-tight">Orders</h1>
        <Button leading={<Plus className="h-4 w-4" />} onClick={() => setCreateOpen(true)}>
          New Bill
        </Button>
      </div>

      <div className="flex gap-2">
        {filters.map((entry) => (
          <button
            key={entry.key}
            onClick={() => setFilter(entry.key)}
            className={
              filter === entry.key
                ? "min-h-9 rounded-full bg-brand-50 px-3.5 text-[13px] font-medium text-brand-700 ring-1 ring-brand-200"
                : "min-h-9 rounded-full border border-border-subtle bg-surface px-3.5 text-[13px] text-ink-secondary"
            }
          >
            {entry.label}
          </button>
        ))}
      </div>

      {visible.length === 0 ? (
        <div className="rounded-2xl border border-border-subtle bg-surface p-6 text-center shadow-card">
          <ListOrdered className="mx-auto mb-2 h-6 w-6 text-ink-muted" />
          <p className="text-base font-semibold">No orders yet</p>
          <p className="mt-1 text-[15px] text-ink-secondary">
            Make your first bill in a few taps - pick items and save.
          </p>
          <Button className="mt-4" onClick={() => setCreateOpen(true)}>
            New Bill
          </Button>
        </div>
      ) : null}

      <ul className="space-y-2">
        {visible.map((order) => {
          const paid = paymentStatus(order);
          return (
            <li
              key={order.id}
              className="rounded-2xl border border-border-subtle bg-surface p-3 shadow-card"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate text-[15px] font-medium">
                    {order.orderNumber}
                    {order.customerName ? ` · ${order.customerName}` : " · Walk-in"}
                  </p>
                  <p className="text-[13px] text-ink-secondary">
                    {formatDateTime(order.createdAt)} · {order.lines.length} line
                    {order.lines.length === 1 ? "" : "s"}
                  </p>
                </div>
                <div className="flex shrink-0 gap-1">
                  <StatusBadge status={order.status} />
                  <StatusBadge status={paid} />
                </div>
              </div>

              <ul className="mt-2 space-y-0.5 border-t border-border-subtle pt-2">
                {order.lines.map((line, index) => (
                  <li
                    key={`${line.itemId}-${index}`}
                    className="flex justify-between gap-2 text-[13px] text-ink-secondary"
                  >
                    <span className="truncate">
                      {line.qty} × {line.name}
                      {line.variantLabel ? ` (${line.variantLabel})` : ""}
                    </span>
                    <MoneyAmount
                      paise={Math.round(line.qty * line.unitPricePaise)}
                      size="sm"
                      tone="muted"
                    />
                  </li>
                ))}
              </ul>

              <div className="mt-2 flex items-center justify-between border-t border-border-subtle pt-2">
                <div>
                  <MoneyAmount paise={order.grandTotalPaise} />
                  {order.paidPaise > 0 && order.paidPaise < order.grandTotalPaise ? (
                    <p className="text-xs text-ink-muted">
                      {Math.round(order.paidPaise / 100)} paid ·{" "}
                      {Math.round((order.grandTotalPaise - order.paidPaise) / 100)} left
                    </p>
                  ) : null}
                </div>
                <div className="flex gap-1.5">
                  {order.status === "requested" ? (
                    <Button
                      className="h-9 min-h-9 px-3 text-[13px]"
                      onClick={() => void setOrderStatus(order.id, "confirmed")}
                    >
                      Accept
                    </Button>
                  ) : null}
                  {order.status === "confirmed" ? (
                    <Button
                      variant="secondary"
                      className="h-9 min-h-9 px-3 text-[13px]"
                      onClick={() => void setOrderStatus(order.id, "completed")}
                    >
                      Done
                    </Button>
                  ) : null}
                  {paid !== "paid" && !["canceled"].includes(order.status) ? (
                    <Button
                      variant="secondary"
                      className="h-9 min-h-9 px-3 text-[13px]"
                      onClick={() =>
                        void recordPayment(order.id, order.grandTotalPaise - order.paidPaise)
                      }
                    >
                      Mark paid
                    </Button>
                  ) : null}
                  {!["canceled", "completed"].includes(order.status) ? (
                    <Button
                      variant="danger"
                      className="h-9 min-h-9 px-3 text-[13px]"
                      onClick={() => void setOrderStatus(order.id, "canceled")}
                    >
                      Cancel
                    </Button>
                  ) : null}
                </div>
              </div>
            </li>
          );
        })}
      </ul>

      <AdaptiveSheet
        open={createOpen}
        onOpenChange={setCreateOpen}
        title="New Bill"
        footer={
          <Button
            className="w-full"
            size="lg"
            disabled={lines.length === 0}
            onClick={() => void saveOrder()}
          >
            Save Bill · <MoneyAmount paise={total} tone="inverse" />
          </Button>
        }
      >
        <div className="space-y-3">
          <Select
            label="Customer"
            hint="optional"
            value={customerId}
            onChange={(event) => setCustomerId(event.target.value)}
          >
            <option value="">Walk-in</option>
            {customers.map((customer) => (
              <option key={customer.id} value={customer.id}>
                {customer.name}
              </option>
            ))}
          </Select>

          <div>
            <p className="mb-1 text-[13px] font-medium text-ink-secondary">Add items</p>
            <ul className="max-h-64 space-y-1.5 overflow-y-auto">
              {items.map((item) => (
                <li
                  key={item.id}
                  className="flex items-center gap-2 rounded-xl border border-border-subtle p-2"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[15px] font-medium">{item.name}</p>
                    <MoneyAmount paise={item.pricePaise} size="sm" tone="muted" />
                  </div>
                  {item.variants.length > 0 ? (
                    <select
                      aria-label={`Option for ${item.name}`}
                      className="h-9 max-w-28 rounded-lg border border-border-strong bg-surface px-1 text-[13px]"
                      value={variantChoice[item.id] ?? ""}
                      onChange={(event) =>
                        setVariantChoice((current) => ({
                          ...current,
                          [item.id]: event.target.value,
                        }))
                      }
                    >
                      <option value="">Base</option>
                      {item.variants.map((variant) => (
                        <option key={variant.id} value={variant.id}>
                          {variant.label}
                        </option>
                      ))}
                    </select>
                  ) : null}
                  <Button
                    size="icon"
                    variant="secondary"
                    aria-label={`Add ${item.name}`}
                    onClick={() => addLine(item)}
                  >
                    <Plus className="h-4 w-4" />
                  </Button>
                </li>
              ))}
              {items.length === 0 ? (
                <li className="text-[13px] text-ink-muted">
                  Add an item first, then come back to bill it.
                </li>
              ) : null}
            </ul>
          </div>

          {lines.length > 0 ? (
            <div className="rounded-xl bg-surface-subtle p-2.5">
              <p className="mb-1 text-[13px] font-medium text-ink-secondary">This bill</p>
              <ul className="space-y-1.5">
                {lines.map((line, index) => (
                  <li
                    key={`${line.itemId}-${line.variantId ?? ""}-${index}`}
                    className="flex items-center gap-2"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[13px] font-medium">
                        {line.name}
                        {line.variantLabel ? ` (${line.variantLabel})` : ""}
                      </p>
                      <MoneyAmount paise={line.unitPricePaise} size="sm" tone="muted" />
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        aria-label="Decrease"
                        className="grid h-8 w-8 place-items-center rounded-full bg-surface"
                        onClick={() =>
                          setLines((current) =>
                            current
                              .map((row, rowIndex) =>
                                rowIndex === index ? { ...row, qty: row.qty - 1 } : row,
                              )
                              .filter((row) => row.qty > 0),
                          )
                        }
                      >
                        <Minus className="h-3.5 w-3.5" />
                      </button>
                      <span className="w-6 text-center text-[13px] font-semibold tabular-nums">
                        {line.qty}
                      </span>
                      <button
                        aria-label="Increase"
                        className="grid h-8 w-8 place-items-center rounded-full bg-surface"
                        onClick={() =>
                          setLines((current) =>
                            current.map((row, rowIndex) =>
                              rowIndex === index ? { ...row, qty: row.qty + 1 } : row,
                            ),
                          )
                        }
                      >
                        <Plus className="h-3.5 w-3.5" />
                      </button>
                      <button
                        aria-label="Remove line"
                        className="grid h-8 w-8 place-items-center rounded-full text-danger-700"
                        onClick={() =>
                          setLines((current) => current.filter((_, rowIndex) => rowIndex !== index))
                        }
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          <TextInput
            label="Note"
            hint="optional"
            placeholder="Less sugar, deliver at 5pm…"
            value={note}
            onChange={(event) => setNote(event.target.value)}
          />

          {lines.length === 0 ? (
            <p className="flex items-center gap-1.5 text-[13px] text-ink-muted">
              <ReceiptText className="h-4 w-4" /> Pick at least one item to save the bill.
            </p>
          ) : null}
        </div>
      </AdaptiveSheet>
    </div>
  );
}
