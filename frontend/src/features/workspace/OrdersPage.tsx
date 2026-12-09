import { useQuery, useQueryClient } from "@tanstack/react-query";
import { BadgeCheck, Plus, Search, Trash2, X } from "lucide-react";
import { useState, useEffect } from "react";
import { useSearchParams } from "react-router-dom";

import { api, errorMessage } from "../../api/client";
import { useAuth } from "../../auth/AuthProvider";
import { AdaptiveSheet } from "../../components/ui/AdaptiveSheet";
import { Button } from "../../components/ui/Button";
import { ContactActions } from "../../components/ui/ContactActions";
import { PageHeader } from "../../components/ui/PageHeader";
import { MoneyAmount } from "../../components/ui/MoneyAmount";
import { MoneyInput, Select, TextInput } from "../../components/ui/Field";
import { StatusBadge } from "../../components/ui/StatusBadge";
import { copy } from "../../lib/copy";
import { rupeesToPaise } from "../../lib/money";
import { formatDateTime, titleCase } from "../../lib/utils";
import { useItems, useOrders, useToday, useWorkspace, type OrderRow } from "./hooks";

const filters = [
  { key: "all", label: "All" },
  { key: "requested", label: "Requests" },
  { key: "confirmed", label: "Active" },
  { key: "unpaid", label: "Unpaid" },
  { key: "completed", label: "Done" },
] as const;

export function OrdersPage() {
  const { merchantId } = useWorkspace();
  const [params, setParams] = useSearchParams();
  const [filter, setFilter] = useState<string>(params.get("filter") ?? "all");
  const [query, setQuery] = useState("");
  const selected = params.get("order");
  const setSelected = (id: string | null) => {
    const next = new URLSearchParams(params);
    if (id) next.set("order", id);
    else next.delete("order");
    setParams(next, { replace: true });
  };
  const newOpen = params.get("new") === "1";

  const statusQuery = ["requested", "confirmed", "completed"].includes(filter)
    ? filter
    : undefined;
  const { data, isLoading } = useOrders(merchantId, statusQuery ?? "all", query);
  const rows = (data?.items ?? []).filter((order) => {
    if (filter === "unpaid") return order.payment_status !== "paid";
    if (filter === "all" || filter === "unpaid") return true;
    return order.order_status === filter;
  });

  const setNew = (open: boolean) => {
    const next = new URLSearchParams(params);
    if (open) next.set("new", "1");
    else next.delete("new");
    setParams(next, { replace: true });
  };

  return (
    <div className="space-y-3">
      <PageHeader
        title="Orders"
        actions={
          <Button size="md" leading={<Plus className="h-4 w-4" />} onClick={() => setNew(true)}>
            New Bill
          </Button>
        }
      />

      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" />
        <input
          type="search"
          aria-label="Search orders"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search order number, customer or phone"
          className="h-11 w-full appearance-none rounded-xl border border-border-strong bg-surface pl-9 pr-3 text-[15px] outline-none focus:border-brand-600 focus:ring-2 focus:ring-brand-200"
        />
      </div>

      <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 pb-1">
        {filters.map((entry) => (
          <button
            key={entry.key}
            onClick={() => setFilter(entry.key)}
            className={
              filter === entry.key
                ? "min-h-9 shrink-0 rounded-full bg-brand-50 px-3.5 text-[13px] font-medium text-brand-700 ring-1 ring-brand-200"
                : "min-h-9 shrink-0 rounded-full border border-border-subtle bg-surface px-3.5 text-[13px] text-ink-secondary"
            }
          >
            {entry.label}
          </button>
        ))}
      </div>

      {isLoading ? <p className="text-sm text-ink-muted">Loading…</p> : null}

      {rows.length === 0 && !isLoading && filter !== "claims" ? (
        query.trim() || filter !== "all" ? (
          <div className="rounded-2xl border border-border-subtle bg-surface p-6 text-center shadow-card">
            <p className="text-base font-semibold">Nothing here</p>
            <p className="mt-1 text-[15px] text-ink-secondary">
              {query.trim()
                ? `No orders match "${query.trim()}".`
                : "No orders in this list right now."}
            </p>
            <Button
              variant="secondary"
              className="mt-4"
              onClick={() => {
                setQuery("");
                setFilter("all");
              }}
            >
              Show all orders
            </Button>
          </div>
        ) : (
          <div className="rounded-2xl border border-border-subtle bg-surface p-6 text-center shadow-card">
            <p className="text-base font-semibold">{copy.empty.orders.title}</p>
            <p className="mt-1 text-[15px] text-ink-secondary">{copy.empty.orders.body}</p>
            <Button className="mt-4" onClick={() => setNew(true)}>
              {copy.empty.orders.cta}
            </Button>
          </div>
        )
      ) : null}

      {filter === "claims" ? (
        <ClaimsList merchantId={merchantId} onClear={() => setFilter("all")} />
      ) : (
        <ul className="space-y-2">
          {rows.map((order) => (
            <li key={order.id}>
              <button
                onClick={() => setSelected(order.id)}
                className="w-full rounded-2xl border border-border-subtle bg-surface p-3.5 text-left shadow-card hover:bg-surface-subtle/40"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-[15px] font-medium">
                      {order.order_number}
                      <span className="font-normal text-ink-secondary">
                        {" "}
                        · {order.buyer_name || "Walk-in"}
                      </span>
                    </p>
                    <p className="mt-0.5 text-[13px] text-ink-secondary">
                      {formatDateTime(order.created_at)}
                    </p>
                  </div>
                  <MoneyAmount paise={order.grand_total_paise} />
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  <StatusBadge status={order.order_status} />
                  <StatusBadge status={order.payment_status} />
                </div>
              </button>
            </li>
          ))}
        </ul>
      )}

      <NewBillSheet open={newOpen} onOpenChange={setNew} onCreated={(id) => setSelected(id)} />
      <OrderDetailSheet orderId={selected} onOpenChange={() => setSelected(null)} />    </div>
  );
}

interface BillLine {
  key: number;
  catalog_item_id: string;
  qty: string;
}

function ClaimsList({
  merchantId,
  onClear,
}: {
  merchantId: string;
  onClear: () => void;
}) {
  const queryClient = useQueryClient();
  const { data: today } = useToday(merchantId);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");

  const decide = async (orderId: string, paymentId: string, action: "verify" | "reject") => {
    setBusy(`${paymentId}:${action}`);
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
      await queryClient.invalidateQueries();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const claims = today?.unverified_claims ?? [];

  return (
    <section className="rounded-2xl border border-attention-200 bg-attention-50 p-3">
      <div className="mb-2 flex items-center justify-between">
        <h2 className="flex items-center gap-1.5 text-[15px] font-semibold text-attention-700">
          <BadgeCheck className="h-4 w-4" /> {copy.customerMarkedPaid}
        </h2>
        <button
          aria-label="Close claims"
          onClick={onClear}
          className="grid h-11 w-11 place-items-center rounded-full text-attention-700"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      {claims.length === 0 ? (
        <p className="px-2 pb-2 text-[15px] text-attention-700">Nothing to check. All clear!</p>
      ) : (
        <ul className="space-y-2">
          {claims.map((claim) => (
            <li key={String(claim.id)} className="rounded-xl bg-surface p-3 shadow-card">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <p className="text-[15px] font-medium">{String(claim.order_number)}</p>
                  <p className="text-[13px] text-ink-secondary">
                    {titleCase(String(claim.payment_mode))}
                    {claim.utr_reference ? ` · UTR ${String(claim.utr_reference)}` : ""}
                  </p>
                </div>
                <MoneyAmount paise={Number(claim.amount_paise)} />
              </div>
              <div className="mt-2 flex gap-2">
                <Button
                  variant="secondary"
                  className="h-9 min-h-9 flex-1 text-[13px]"
                  loading={busy === `${String(claim.id)}:reject`}
                  onClick={() =>
                    void decide(String(claim.order_id), String(claim.id), "reject")
                  }
                >
                  Not received
                </Button>
                <Button
                  className="h-9 min-h-9 flex-1 text-[13px]"
                  loading={busy === `${String(claim.id)}:verify`}
                  onClick={() =>
                    void decide(String(claim.order_id), String(claim.id), "verify")
                  }
                >
                  Verify received
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {error ? (
        <p className="mt-2 rounded-xl bg-danger-50 px-3 py-2 text-[13px] text-danger-700">{error}</p>
      ) : null}
    </section>
  );
}

function NewBillSheet({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (orderId: string) => void;
}) {
  const { merchantId } = useWorkspace();
  const queryClient = useQueryClient();
  const { data: items, isLoading: itemsLoading } = useItems(merchantId);
  const [buyerName, setBuyerName] = useState("");
  const [buyerPhone, setBuyerPhone] = useState("");
  const [lines, setLines] = useState<BillLine[]>([{ key: 1, catalog_item_id: "", qty: "1" }]);
  const [newItemOpen, setNewItemOpen] = useState(false);
  const [newItem, setNewItem] = useState({ name: "", price: "" });
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const activeItems = (items?.items ?? []).filter((item) => item.visibility !== "archived");
  const noItems = !itemsLoading && activeItems.length === 0;

  const updateLine = (key: number, patch: Partial<BillLine>) =>
    setLines((current) =>
      current.map((line) => (line.key === key ? { ...line, ...patch } : line)),
    );

  const createAndAddItem = async () => {
    const name = newItem.name.trim();
    if (!name) return;
    setCreating(true);
    setError("");
    try {
      const { data, error: apiError } = await api.POST(
        "/api/v1/m/{merchant_id}/catalog/items",
        {
          params: { path: { merchant_id: merchantId } },
          body: {
            name,
            visibility: "public",
            is_featured: false,
            sort_order: 0,
            item_type: "physical",
            pricing_mode: "fixed",
            billing_cycle: "one_time",
            min_order_qty: 1,
            qty_step: 1,
            is_out_of_stock: false,
            buffer_mins: 0,
            max_bookings_per_slot: 1,
            is_tax_inclusive: true,
            base_price_paise: newItem.price ? rupeesToPaise(newItem.price) : null,
            category_id: null,
            track_stock: false,
            stock_qty: null,
            cost_price_paise: null,
            tax_rate_bps: null,
            hsn_sac_code: null,
            scheduling_mode: "none",
            duration_mins: null,
            media: [],
            variant_options: [],
            variants: [],
          },
        },
      );
      if (apiError || !data) throw apiError ?? new Error("Could not create item");
      const created = data as unknown as { id: string };
      await queryClient.invalidateQueries({ queryKey: ["items", merchantId] });
      setLines((current) => {
        const empty = current.find((line) => !line.catalog_item_id);
        if (empty) {
          return current.map((line) =>
            line.key === empty.key ? { ...line, catalog_item_id: created.id } : line,
          );
        }
        return [...current, { key: Date.now(), catalog_item_id: created.id, qty: "1" }];
      });
      setNewItem({ name: "", price: "" });
      setNewItemOpen(false);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setCreating(false);
    }
  };

  const submit = async () => {
    setBusy(true);
    setError("");
    try {
      const payloadLines = lines
        .filter((line) => line.catalog_item_id)
        .map((line) => ({
          catalog_item_id: line.catalog_item_id,
          qty: Number(line.qty),
          item_type: "physical" as const,
          line_discount_paise: 0,
          scheduling_mode: "none" as const,
        }));
      if (payloadLines.length === 0) throw new Error("Add at least one item");
      const { data, error: apiError } = await api.POST("/api/v1/m/{merchant_id}/orders", {
        params: { path: { merchant_id: merchantId } },
        body: {
          buyer_name: buyerName || null,
          buyer_phone: buyerPhone || null,
          lines: payloadLines,
          discount_type: "none",
          discount_value: 0,
          confirmed: true,
        },
      });
      if (apiError || !data) throw apiError ?? new Error("Could not save bill");
      await queryClient.invalidateQueries();
      setLines([{ key: Date.now(), catalog_item_id: "", qty: "1" }]);
      setBuyerName("");
      setBuyerPhone("");
      onOpenChange(false);
      onCreated(String((data as { id: string }).id));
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
      title="New Bill"
      description="Pick items, then save. Customer dues and stock update automatically."
      desktop="drawer"
      footer={
        <Button className="w-full" size="lg" loading={busy} onClick={() => void submit()}>
          Save Bill
        </Button>
      }
    >
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-2">
          <TextInput
            label="Customer name"
            placeholder="Walk-in"
            value={buyerName}
            onChange={(event) => setBuyerName(event.target.value)}
          />
          <TextInput
            label="WhatsApp"
            hint="optional"
            type="tel"
            inputMode="tel"
            value={buyerPhone}
            onChange={(event) => setBuyerPhone(event.target.value)}
          />
        </div>

        <div className="space-y-2">
          {lines.map((line) => (
            <div key={line.key} className="flex items-end gap-2">
              <div className="min-w-0 flex-1">
                <Select
                  label="Item"
                  value={line.catalog_item_id}
                  onChange={(event) =>
                    event.target.value === "__new"
                      ? setNewItemOpen(true)
                      : updateLine(line.key, { catalog_item_id: event.target.value })
                  }
                >
                  <option value="">Choose item…</option>
                  {activeItems.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                      {item.base_price_paise ? ` · ₹${(item.base_price_paise / 100).toFixed(0)}` : ""}
                    </option>
                  ))}
                  <option value="__new">＋ Add new item</option>
                </Select>
              </div>
              <div className="w-20">
                <TextInput
                  label="Qty"
                  inputMode="decimal"
                  value={line.qty}
                  onChange={(event) => updateLine(line.key, { qty: event.target.value })}
                />
              </div>
              <Button
                variant="ghost"
                size="icon"
                aria-label="Remove line"
                onClick={() => setLines((current) => current.filter((row) => row.key !== line.key))}
              >
                <Trash2 className="h-4 w-4" />
              </Button>
            </div>
          ))}
        </div>
        <div className="flex gap-2">
          <Button
            variant="secondary"
            className="flex-1"
            leading={<Plus className="h-4 w-4" />}
            onClick={() =>
              setLines((current) => [
                ...current,
                { key: Date.now(), catalog_item_id: "", qty: "1" },
              ])
            }
          >
            Add item
          </Button>
        </div>
        {noItems ? (
          <p className="rounded-xl border border-dashed border-border-strong px-3 py-2 text-center text-[13px] text-ink-secondary">
            No items in your shop yet - create your first one here.
          </p>
        ) : null}
        {newItemOpen || noItems ? (
          <div className="space-y-2 rounded-xl border border-border-subtle bg-surface-subtle/50 p-3">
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
              placeholder="0"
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
        {error ? (
          <p className="rounded-xl bg-danger-50 px-3 py-2 text-[13px] text-danger-700">{error}</p>
        ) : null}
      </div>
    </AdaptiveSheet>
  );
}

function OrderDetailSheet({
  orderId,
  onOpenChange,
}: {
  orderId: string | null;
  onOpenChange: () => void;
}) {
  const { merchantId } = useWorkspace();
  const { membership } = useAuth();
  const queryClient = useQueryClient();
  const [paymentOpen, setPaymentOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [buyer, setBuyer] = useState({ name: "", phone: "", address: "", note: "" });
  const [amount, setAmount] = useState("");
  const [mode, setMode] = useState("cash");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const { data: order } = useOrderQuery(orderId);

  useEffect(() => {
    const row = order as unknown as {
      buyer_name?: string | null;
      buyer_phone?: string | null;
      buyer_address?: string | null;
      customer_note?: string | null;
    } | null;
    if (!row) return;
    setBuyer({
      name: row.buyer_name ?? "",
      phone: row.buyer_phone ?? "",
      address: row.buyer_address ?? "",
      note: row.customer_note ?? "",
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderId]);

  const runAction = async (action: "confirm" | "decline" | "start" | "complete" | "cancel") => {
    if (!orderId) return;
    setBusy(true);
    setError("");
    try {
      const { error: apiError } = await api.POST(
        "/api/v1/m/{merchant_id}/orders/{order_id}/actions/{action}",
        {
          params: { path: { merchant_id: merchantId, order_id: orderId, action } },
          body: { reason: null },
        },
      );
      if (apiError) throw apiError;
      await queryClient.invalidateQueries();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const pay = async () => {
    if (!orderId) return;
    setBusy(true);
    setError("");
    try {
      const { error: apiError } = await api.POST(
        "/api/v1/m/{merchant_id}/orders/{order_id}/payments",
        {
          params: { path: { merchant_id: merchantId, order_id: orderId } },
          body: {
            amount_paise: rupeesToPaise(amount),
            payment_mode: mode as "upi" | "cash" | "bank_transfer" | "card" | "other",
            direction: "inflow",
            verified: true,
          },
        },
      );
      if (apiError) throw apiError;
      setPaymentOpen(false);
      setAmount("");
      await queryClient.invalidateQueries();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const row = order as unknown as (OrderRow & {
    items?: Array<Record<string, unknown>>;
    payments?: Array<Record<string, unknown>>;
    buyer_address?: string | null;
    customer_note?: string | null;
  }) | null;

  const saveBuyer = async () => {
    if (!orderId) return;
    setBusy(true);
    setError("");
    try {
      const { error: apiError } = await api.PATCH(
        "/api/v1/m/{merchant_id}/orders/{order_id}",
        {
          params: { path: { merchant_id: merchantId, order_id: orderId } },
          body: {
            buyer_name: buyer.name.trim() || null,
            buyer_phone: buyer.phone.trim() || null,
            buyer_address: buyer.address.trim() || null,
            customer_note: buyer.note.trim() || null,
          },
        },
      );
      if (apiError) throw apiError;
      setEditOpen(false);
      await queryClient.invalidateQueries();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const canProgress =
    membership?.role === "owner" || membership?.role === "manager" || membership?.role === "staff";

  return (
    <AdaptiveSheet
      open={orderId !== null}
      onOpenChange={(open) => {
        if (!open) onOpenChange();
      }}
      title={row ? `Order ${row.order_number}` : "Order"}
      desktop="drawer"
      footer={
        row ? (
          <div className="flex flex-wrap gap-2">
            {row.order_status === "requested" && canProgress ? (
              <>
                <Button
                  variant="secondary"
                  className="flex-1"
                  loading={busy}
                  onClick={() => void runAction("decline")}
                >
                  Decline
                </Button>
                <Button
                  className="flex-1"
                  loading={busy}
                  onClick={() => void runAction("confirm")}
                >
                  Confirm
                </Button>
              </>
            ) : null}
            {row.order_status === "confirmed" ? (
              <Button className="flex-1" loading={busy} onClick={() => void runAction("start")}>
                Start
              </Button>
            ) : null}
            {row.order_status === "in_progress" ? (
              <Button className="flex-1" loading={busy} onClick={() => void runAction("complete")}>
                Mark Done
              </Button>
            ) : null}
            {["confirmed", "in_progress"].includes(row.order_status) ? (
              <Button variant="secondary" className="flex-1" onClick={() => setPaymentOpen(true)}>
                Log Payment
              </Button>
            ) : null}
          </div>
        ) : null
      }
    >
      {!row ? (
        <p className="text-sm text-ink-muted">Loading…</p>
      ) : (
        <div className="space-y-3 pb-2">
          <div className="flex flex-wrap gap-1.5">
            <StatusBadge status={row.order_status} />
            <StatusBadge status={row.payment_status} />
          </div>
          <div className="rounded-xl border border-border-subtle">
            {(row.items ?? []).map((item, index) => (
              <div
                key={String(item.id ?? index)}
                className="flex items-center justify-between gap-2 border-b border-border-subtle px-3 py-2 last:border-0"
              >
                <div className="min-w-0">
                  <p className="truncate text-[15px]">{String(item.name)}</p>
                  <p className="text-[13px] text-ink-secondary">
                    {Number(item.qty)} × <MoneyAmount paise={Number(item.unit_price_paise)} size="sm" tone="muted" />
                  </p>
                </div>
                <MoneyAmount paise={Number(item.line_total_paise)} size="sm" />
              </div>
            ))}
          </div>
          <div className="space-y-1 text-[15px]">
            <div className="flex justify-between">
              <span className="text-ink-secondary">Total</span>
              <MoneyAmount paise={row.grand_total_paise} />
            </div>
            <div className="flex justify-between">
              <span className="text-ink-secondary">Paid</span>
              <MoneyAmount paise={row.paid_paise} tone="positive" />
            </div>
            <div className="flex justify-between font-semibold">
              <span>Balance</span>
              <MoneyAmount paise={Math.max(row.grand_total_paise - row.paid_paise, 0)} tone="due" />
            </div>
          </div>
          {row.buyer_phone ? (
            <ContactActions phone={row.buyer_phone} name={row.buyer_name} />
          ) : null}
          <div className="rounded-xl border border-border-subtle">
            <button
              onClick={() => setEditOpen((value) => !value)}
              className="flex w-full items-center justify-between px-3 py-2 text-[13px] font-medium text-ink-secondary"
            >
              <span>Buyer details</span>
              <span className="text-brand-600">{editOpen ? "Close" : "Edit"}</span>
            </button>
            {editOpen ? (
              <div className="space-y-2 border-t border-border-subtle p-3">
                <TextInput
                  label="Name"
                  value={buyer.name}
                  onChange={(event) =>
                    setBuyer((current) => ({ ...current, name: event.target.value }))
                  }
                />
                <TextInput
                  label="WhatsApp number"
                  type="tel"
                  inputMode="tel"
                  value={buyer.phone}
                  onChange={(event) =>
                    setBuyer((current) => ({ ...current, phone: event.target.value }))
                  }
                />
                <TextInput
                  label="Address"
                  value={buyer.address}
                  onChange={(event) =>
                    setBuyer((current) => ({ ...current, address: event.target.value }))
                  }
                />
                <TextInput
                  label="Note"
                  value={buyer.note}
                  onChange={(event) =>
                    setBuyer((current) => ({ ...current, note: event.target.value }))
                  }
                />
                <Button
                  variant="secondary"
                  className="w-full"
                  loading={busy}
                  onClick={() => void saveBuyer()}
                >
                  Save buyer details
                </Button>
              </div>
            ) : null}
          </div>
          <div>
            <p className="mb-1 text-[13px] font-medium text-ink-secondary">Payments</p>
            {(row.payments ?? []).length === 0 ? (
              <p className="text-[13px] text-ink-muted">No payments yet.</p>
            ) : (
              <ul className="space-y-1">
                {(row.payments ?? []).map((payment, index) => (
                  <li
                    key={String(payment.id ?? index)}
                    className="flex items-center justify-between rounded-lg bg-surface-subtle px-3 py-1.5 text-[13px]"
                  >
                    <span className="capitalize">
                      {titleCase(String(payment.payment_mode ?? ""))} ·{" "}
                      {String(payment.status)}
                    </span>
                    <MoneyAmount paise={Number(payment.amount_paise)} size="sm" />
                  </li>
                ))}
              </ul>
            )}
          </div>
          {error ? (
            <p className="rounded-xl bg-danger-50 px-3 py-2 text-[13px] text-danger-700">{error}</p>
          ) : null}
        </div>
      )}

      <AdaptiveSheet
        open={paymentOpen}
        onOpenChange={setPaymentOpen}
        title="Log Payment"
        footer={
          <Button className="w-full" size="lg" loading={busy} onClick={() => void pay()}>
            Save Payment
          </Button>
        }
      >
        <div className="space-y-3">
          <MoneyInput
            label="Amount received"
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
            autoFocus
          />
          <Select label="Mode" value={mode} onChange={(event) => setMode(event.target.value)}>
            <option value="cash">Cash</option>
            <option value="upi">UPI</option>
            <option value="bank_transfer">Bank transfer</option>
            <option value="card">Card</option>
            <option value="other">Other</option>
          </Select>
        </div>
      </AdaptiveSheet>
    </AdaptiveSheet>
  );
}

function useOrderQuery(orderId: string | null) {
  const { merchantId } = useWorkspace();
  return useQuery({
    queryKey: ["order", merchantId, orderId],
    enabled: Boolean(orderId),
    queryFn: async () => {
      const { data, error } = await api.GET("/api/v1/m/{merchant_id}/orders/{order_id}", {
        params: { path: { merchant_id: merchantId, order_id: orderId! } },
      });
      if (error) throw error;
      return data as unknown as Record<string, unknown>;
    },
  });
}
