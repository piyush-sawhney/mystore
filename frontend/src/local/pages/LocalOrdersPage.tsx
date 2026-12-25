import { ListOrdered, Minus, Plus, ReceiptText, Search, Trash2, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import { AdaptiveSheet } from "../../components/ui/AdaptiveSheet";
import { Button } from "../../components/ui/Button";
import { PageHeader } from "../../components/ui/PageHeader";
import { MoneyInput, PhoneInput, Select, TextInput } from "../../components/ui/Field";
import { MoneyAmount } from "../../components/ui/MoneyAmount";
import { StatusBadge } from "../../components/ui/StatusBadge";
import { copy } from "../../lib/copy";
import { rupeesToPaise } from "../../lib/money";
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
  const { items, customers, orders, createOrder, setOrderStatus, recordPayment, addItem, addCustomer } =
    useLocal();
  const [filter, setFilter] = useState<string>("all");
  const [search, setSearch] = useState("");
  const [dueOnly, setDueOnly] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [customerId, setCustomerId] = useState("");
  const [customerFormOpen, setCustomerFormOpen] = useState(false);
  const [customerForm, setCustomerForm] = useState({ name: "", phone: "" });
  const [lines, setLines] = useState<LocalOrderLine[]>([]);
  const [note, setNote] = useState("");
  const [variantChoice, setVariantChoice] = useState<Record<string, string>>({});
  const [newItemOpen, setNewItemOpen] = useState(false);
  const [newItem, setNewItem] = useState({ name: "", price: "" });
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    if (intent === "create") {
      setCreateOpen(true);
      onIntentDone();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [intent]);

  const total = lines.reduce((sum, line) => sum + Math.round(line.qty * line.unitPricePaise), 0);

  const customerPhoneById = useMemo(
    () => new Map(customers.map((customer) => [customer.id, customer.phone ?? ""])),
    [customers],
  );

  // Local orders are all in memory (no pagination), so search/filtering is
  // client-side here — unlike the workspace page, which searches server-side.
  const visible = useMemo(() => {
    const term = search.trim().toLowerCase();
    return orders.filter((order) => {
      if (filter === "open" && !["requested", "accepted"].includes(order.status)) return false;
      if (filter === "done" && order.status !== "cancelled") return false;
      if (
        dueOnly &&
        (order.status === "cancelled" || order.paidPaise >= order.grandTotalPaise)
      ) {
        return false;
      }
      if (!term) return true;
      const phone = order.customerId ? (customerPhoneById.get(order.customerId) ?? "") : "";
      const haystack = [
        order.orderNumber,
        order.customerName ?? "",
        phone,
        ...order.lines.map((line) => line.name),
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(term);
    });
  }, [orders, filter, dueOnly, search, customerPhoneById]);
  const hasActiveFilters = filter !== "all" || dueOnly || search.trim().length > 0;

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
    setCustomerFormOpen(false);
    setCustomerForm({ name: "", phone: "" });
    setLines([]);
    setNote("");
    setVariantChoice({});
  };

  const createCustomer = async () => {
    const name = customerForm.name.trim();
    if (!name) return;
    const created = await addCustomer({ name, phone: customerForm.phone || null });
    setCustomerId(created.id);
    setCustomerForm({ name: "", phone: "" });
    setCustomerFormOpen(false);
  };

  const createAndAddItem = async () => {
    const name = newItem.name.trim();
    if (!name) return;
    setCreating(true);
    try {
      const item = await addItem({ name, pricePaise: rupeesToPaise(newItem.price) });
      addLine(item);
      setNewItem({ name: "", price: "" });
      setNewItemOpen(false);
    } finally {
      setCreating(false);
    }
  };

  const saveOrder = async () => {
    if (lines.length === 0) return;
    await createOrder({
      customerId: customerId || null,
      lines,
      note: note || null,
      accepted: true,
    });
    resetCreate();
    setCreateOpen(false);
  };

  return (
    <div className="space-y-3">
      <PageHeader
        title="Orders"
        actions={
          <Button leading={<Plus className="h-4 w-4" />} onClick={() => setCreateOpen(true)}>
            New Bill
          </Button>
        }
      />

      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" />
        <input
          type="search"
          aria-label="Search orders and bills"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Search name, phone, bill no, item…"
          className="h-11 w-full appearance-none rounded-xl border border-border-strong bg-surface pl-9 pr-10 text-[15px] outline-none focus:border-brand-600 focus:ring-2 focus:ring-brand-200"
        />
        {search ? (
          <button
            type="button"
            aria-label="Clear search"
            onClick={() => setSearch("")}
            className="absolute right-1 top-1/2 grid h-9 w-9 -translate-y-1/2 place-items-center rounded-full text-ink-secondary hover:bg-surface-subtle"
          >
            <X className="h-4 w-4" />
          </button>
        ) : null}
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
        <button
          type="button"
          aria-pressed={dueOnly}
          onClick={() => setDueOnly((value) => !value)}
          className={
            dueOnly
              ? "min-h-9 rounded-full bg-attention-50 px-3.5 text-[13px] font-medium text-attention-700 ring-1 ring-attention-200"
              : "min-h-9 rounded-full border border-border-subtle bg-surface px-3.5 text-[13px] text-ink-secondary"
          }
        >
          Due
        </button>
      </div>

      {visible.length === 0 ? (
        <div className="rounded-2xl border border-border-subtle bg-surface p-6 text-center shadow-card">
          <ListOrdered className="mx-auto mb-2 h-6 w-6 text-ink-muted" />
          <p className="text-base font-semibold">
            {orders.length ? "No orders or bills match this filter." : copy.empty.orders.title}
          </p>
          <p className="mt-1 text-[15px] text-ink-secondary">
            {orders.length
              ? "Try another status filter to see your other orders and bills."
              : copy.empty.orders.body}
          </p>
          {hasActiveFilters ? (
            <Button
              variant="secondary"
              className="mt-4"
              onClick={() => {
                setSearch("");
                setDueOnly(false);
                setFilter("all");
              }}
            >
              Show all orders
            </Button>
          ) : (
            <Button className="mt-4" onClick={() => setCreateOpen(true)}>
              {copy.empty.orders.cta}
            </Button>
          )}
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
                      onClick={() => void setOrderStatus(order.id, "accepted")}
                    >
                      Accept
                    </Button>
                  ) : null}
                  {paid !== "paid" && order.status !== "cancelled" ? (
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
                  {order.status !== "cancelled" ? (
                    <Button
                      variant="danger"
                      className="h-9 min-h-9 px-3 text-[13px]"
                      onClick={() => void setOrderStatus(order.id, "cancelled")}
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
            onChange={(event) => {
              if (event.target.value === "__new") {
                setCustomerFormOpen(true);
                return;
              }
              setCustomerId(event.target.value);
            }}
          >
            <option value="">Walk-in</option>
            {customers.map((customer) => (
              <option key={customer.id} value={customer.id}>
                {customer.name}
              </option>
            ))}
            <option value="__new">＋ New customer</option>
          </Select>
          {customerFormOpen ? (
            <div className="space-y-2 rounded-xl border border-border-subtle bg-surface-subtle/50 p-3">
              <TextInput
                label="Name"
                autoFocus
                placeholder="Ramesh"
                value={customerForm.name}
                onChange={(event) =>
                  setCustomerForm((current) => ({ ...current, name: event.target.value }))
                }
              />
              <PhoneInput
                label="Phone number"
                hint="optional"
                value={customerForm.phone}
                onChange={(event) =>
                  setCustomerForm((current) => ({ ...current, phone: event.target.value }))
                }
              />
              <div className="flex gap-2">
                <Button
                  variant="secondary"
                  className="flex-1"
                  onClick={() => setCustomerFormOpen(false)}
                >
                  Cancel
                </Button>
                <Button
                  className="flex-1"
                  disabled={!customerForm.name.trim()}
                  onClick={() => void createCustomer()}
                >
                  Add customer
                </Button>
              </div>
            </div>
          ) : null}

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
                    <div className="w-28 shrink-0">
                      <Select
                        aria-label={`Option for ${item.name}`}
                        className="h-9 rounded-lg px-1 text-[13px]"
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
                      </Select>
                    </div>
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
                  No items yet - create your first one right here.
                </li>
              ) : null}
            </ul>
            <Button
              variant="secondary"
              className="mt-2 w-full"
              leading={<Plus className="h-4 w-4" />}
              onClick={() => setNewItemOpen((open) => !open)}
            >
              New item
            </Button>
            {newItemOpen || items.length === 0 ? (
              <div className="mt-2 space-y-2 rounded-xl border border-border-subtle bg-surface-subtle/50 p-3">
                <p className="text-[13px] font-medium text-ink-secondary">
                  Create an item and add it to this bill
                </p>
                <TextInput
                  label="Name"
                  autoFocus
                  placeholder="Sugar 1kg"
                  value={newItem.name}
                  onChange={(event) =>
                    setNewItem((current) => ({ ...current, name: event.target.value }))
                  }
                />
                <MoneyInput
                  label="Price"
                  hint="optional"
                  value={newItem.price}
                  onChange={(event) =>
                    setNewItem((current) => ({ ...current, price: event.target.value }))
                  }
                />
                <Button
                  className="w-full"
                  loading={creating}
                  disabled={!newItem.name.trim()}
                  onClick={() => void createAndAddItem()}
                >
                  Create & add to bill
                </Button>
              </div>
            ) : null}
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
