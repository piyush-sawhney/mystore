import { useQuery, useQueryClient } from "@tanstack/react-query";
import { MessageCircle, Plus, Search, UserRound } from "lucide-react";
import { useEffect, useState } from "react";

import { api, errorMessage } from "../../api/client";
import { AdaptiveSheet } from "../../components/ui/AdaptiveSheet";
import { Button } from "../../components/ui/Button";
import { MoneyInput, Segmented, Select, TextInput } from "../../components/ui/Field";
import { MoneyAmount } from "../../components/ui/MoneyAmount";
import { StatusBadge } from "../../components/ui/StatusBadge";
import { copy } from "../../lib/copy";
import { rupeesToPaise } from "../../lib/money";
import { formatDateTime } from "../../lib/utils";
import { useCustomers, useWorkspace, type CustomerRow } from "./hooks";

const tabs = [
  { key: "all", label: "All" },
  { key: "dues", label: "Pending Dues" },
  { key: "advance", label: "Advance" },
] as const;

export function CustomersPage() {
  const { merchantId } = useWorkspace();
  const [search, setSearch] = useState("");
  const [tab, setTab] = useState<string>("all");
  const [selected, setSelected] = useState<CustomerRow | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const { data, isLoading } = useCustomers(merchantId, search, tab);

  const remind = async (customer: CustomerRow) => {
    const { data: reminder } = await api.GET(
      "/api/v1/m/{merchant_id}/customers/{customer_id}/reminder",
      { params: { path: { merchant_id: merchantId, customer_id: customer.id } } },
    );
    const url = (reminder as { whatsapp_url?: string } | undefined)?.whatsapp_url;
    if (url) window.open(url, "_blank", "noopener");
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between pt-2">
        <h1 className="text-xl font-semibold tracking-tight">{copy.khata}</h1>
        <Button leading={<Plus className="h-4 w-4" />} onClick={() => setAddOpen(true)}>
          Customer
        </Button>
      </div>

      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" />
        <input
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Search name or phone"
          className="h-11 w-full rounded-xl border border-border-strong bg-surface pl-9 pr-3 text-[15px] outline-none focus:border-brand-600 focus:ring-2 focus:ring-brand-200"
        />
      </div>

      <div className="flex gap-2">
        {tabs.map((entry) => (
          <button
            key={entry.key}
            onClick={() => setTab(entry.key)}
            className={
              tab === entry.key
                ? "min-h-9 rounded-full bg-brand-50 px-3.5 text-[13px] font-medium text-brand-700 ring-1 ring-brand-200"
                : "min-h-9 rounded-full border border-border-subtle bg-surface px-3.5 text-[13px] text-ink-secondary"
            }
          >
            {entry.label}
          </button>
        ))}
      </div>

      {isLoading ? <p className="text-sm text-ink-muted">Loading…</p> : null}

      {!isLoading && (data?.items.length ?? 0) === 0 ? (
        <div className="rounded-2xl border border-border-subtle bg-surface p-6 text-center shadow-card">
          <UserRound className="mx-auto mb-2 h-6 w-6 text-ink-muted" />
          <p className="text-base font-semibold">{copy.empty.customers.title}</p>
          <p className="mt-1 text-[15px] text-ink-secondary">{copy.empty.customers.body}</p>
          <Button className="mt-4" onClick={() => setAddOpen(true)}>
            {copy.empty.customers.cta}
          </Button>
        </div>
      ) : null}

      <ul className="space-y-2">
        {data?.items.map((customer) => (
          <li key={customer.id}>
            <div className="flex items-center gap-2 rounded-2xl border border-border-subtle bg-surface p-3 shadow-card">
              <button
                className="flex min-w-0 flex-1 items-center gap-3 text-left"
                onClick={() => setSelected(customer)}
              >
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-surface-subtle text-sm font-semibold text-ink-secondary">
                  {customer.name.slice(0, 1).toUpperCase()}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px] font-medium">{customer.name}</span>
                  <span className="block truncate text-[13px] text-ink-secondary">
                    {customer.phone || "No phone"}
                  </span>
                </span>
                <span className="shrink-0 text-right">
                  <MoneyAmount
                    paise={customer.balance_paise}
                    tone={customer.balance_paise > 0 ? "due" : customer.balance_paise < 0 ? "positive" : "muted"}
                  />
                  <span className="block text-xs text-ink-muted">
                    {customer.balance_paise > 0
                      ? copy.pendingDue
                      : customer.balance_paise < 0
                        ? copy.advance
                        : "Settled"}
                  </span>
                </span>
              </button>
              {customer.phone && customer.balance_paise > 0 ? (
                <button
                  aria-label="Send reminder"
                  onClick={() => void remind(customer)}
                  className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-whatsapp-600 hover:bg-whatsapp-50"
                >
                  <MessageCircle className="h-5 w-5" />
                </button>
              ) : null}
            </div>
          </li>
        ))}
      </ul>

      <CustomerSheet customer={selected} onClose={() => setSelected(null)} />
      <AddCustomerSheet open={addOpen} onOpenChange={setAddOpen} />
    </div>
  );
}

function AddCustomerSheet({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { merchantId } = useWorkspace();
  const queryClient = useQueryClient();
  const [form, setForm] = useState({ name: "", phone: "", address: "" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setBusy(true);
    setError("");
    try {
      const { error: apiError } = await api.POST("/api/v1/m/{merchant_id}/customers", {
        params: { path: { merchant_id: merchantId } },
        body: {
          name: form.name.trim(),
          phone: form.phone || null,
          address: form.address.trim() || null,
          lifecycle_status: "active",
        },
      });
      if (apiError) throw apiError;
      setForm({ name: "", phone: "", address: "" });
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
      title="Add customer"
      footer={
        <Button className="w-full" size="lg" loading={busy} onClick={() => void submit()}>
          Save customer
        </Button>
      }
    >
      <div className="space-y-3">
        <TextInput
          label="Name"
          autoFocus
          value={form.name}
          onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))}
        />
        <TextInput
          label="WhatsApp number"
          hint="optional"
          type="tel"
          inputMode="tel"
          value={form.phone}
          onChange={(event) => setForm((current) => ({ ...current, phone: event.target.value }))}
        />
        <TextInput
          label="Address"
          hint="optional"
          placeholder="12, Gandhi Market, Pune"
          value={form.address}
          onChange={(event) =>
            setForm((current) => ({ ...current, address: event.target.value }))
          }
        />
        {error ? (
          <p className="rounded-xl bg-danger-50 px-3 py-2 text-[13px] text-danger-700">{error}</p>
        ) : null}
      </div>
    </AdaptiveSheet>
  );
}

function CustomerSheet({
  customer,
  onClose,
}: {
  customer: CustomerRow | null;
  onClose: () => void;
}) {
  const { merchantId } = useWorkspace();
  const queryClient = useQueryClient();
  const [mode, setMode] = useState<"you_gave" | "you_got">("you_got");
  const [amount, setAmount] = useState("");
  const [paymentMode, setPaymentMode] = useState("cash");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const ledger = useQuery({
    queryKey: ["ledger", merchantId, customer?.id],
    enabled: Boolean(customer),
    queryFn: async () => {
      const { data, error } = await api.GET(
        "/api/v1/m/{merchant_id}/customers/{customer_id}/ledger",
        {
          params: {
            path: { merchant_id: merchantId, customer_id: customer!.id },
            query: { limit: 50 },
          },
        },
      );
      if (error) throw error;
      return data as unknown as {
        entries: Array<Record<string, unknown>>;
        customer: CustomerRow;
      };
    },
  });

  const post = async () => {
    if (!customer) return;
    setBusy(true);
    setError("");
    try {
      const { error: apiError } = await api.POST(
        "/api/v1/m/{merchant_id}/customers/{customer_id}/ledger",
        {
          params: { path: { merchant_id: merchantId, customer_id: customer.id } },
          body: {
            kind: mode,
            amount_paise: rupeesToPaise(amount),
            payment_mode: mode === "you_got" ? (paymentMode as "cash") : null,
          },
        },
      );
      if (apiError) throw apiError;
      setAmount("");
      await queryClient.invalidateQueries();
      await ledger.refetch();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const reverse = async (entryId: string) => {
    if (!customer) return;
    setBusy(true);
    setError("");
    try {
      const { error: apiError } = await api.POST(
        "/api/v1/m/{merchant_id}/customers/{customer_id}/ledger/{entry_id}/void",
        {
          params: {
            path: { merchant_id: merchantId, customer_id: customer.id, entry_id: entryId },
          },
          body: {},
        },
      );
      if (apiError) throw apiError;
      await queryClient.invalidateQueries();
      await ledger.refetch();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const saveAddress = async () => {
    if (!customer) return;
    setBusy(true);
    setError("");
    try {
      const { error: apiError } = await api.PATCH(
        "/api/v1/m/{merchant_id}/customers/{customer_id}",
        {
          params: { path: { merchant_id: merchantId, customer_id: customer.id } },
          body: { address: address.trim() || null },
        },
      );
      if (apiError) throw apiError;
      await queryClient.invalidateQueries();
      await ledger.refetch();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const balance = Number(ledger.data?.customer.balance_paise ?? customer?.balance_paise ?? 0);
  const customerAddress =
    (ledger.data?.customer as { address?: string | null } | undefined)?.address ??
    customer?.address ??
    "";
  const [address, setAddress] = useState(customerAddress);
  useEffect(() => {
    setAddress(customerAddress);
  }, [customer?.id, customerAddress]);

  return (
    <AdaptiveSheet
      open={customer !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={customer?.name ?? "Customer"}
      description={customer?.phone ?? undefined}
      desktop="drawer"
    >
      <div className="space-y-3 pb-2">
        <div className="rounded-xl bg-surface-subtle p-3 text-center">
          <p className="text-[13px] text-ink-secondary">
            {balance > 0 ? copy.pendingDue : balance < 0 ? copy.advance : "Settled"}
          </p>
          <MoneyAmount
            paise={Math.abs(balance)}
            tone={balance > 0 ? "due" : balance < 0 ? "positive" : "muted"}
            size="hero"
          />
        </div>

        <div className="rounded-xl border border-border-subtle p-3">
          <p className="mb-1 text-[13px] font-medium text-ink-secondary">Address</p>
          <div className="flex gap-2">
            <TextInput
              className="flex-1"
              placeholder="Add an address"
              value={address}
              onChange={(event) => setAddress(event.target.value)}
            />
            <Button variant="secondary" loading={busy} onClick={() => void saveAddress()}>
              Save
            </Button>
          </div>
        </div>

        <div className="rounded-xl border border-border-subtle p-3">
          <Segmented
            label="New entry"
            value={mode}
            onChange={setMode}
            options={[
              { value: "you_got", label: copy.youGot },
              { value: "you_gave", label: copy.youGave },
            ]}
          />
          <div className="mt-2 space-y-2">
            <MoneyInput
              label="Amount"
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
            />
            {mode === "you_got" ? (
              <Select
                label="Received via"
                value={paymentMode}
                onChange={(event) => setPaymentMode(event.target.value)}
              >
                <option value="cash">Cash</option>
                <option value="upi">UPI</option>
                <option value="bank_transfer">Bank transfer</option>
                <option value="card">Card</option>
                <option value="other">Other</option>
              </Select>
            ) : null}
            <Button className="w-full" loading={busy} onClick={() => void post()}>
              Save entry
            </Button>
          </div>
        </div>

        {error ? (
          <p className="rounded-xl bg-danger-50 px-3 py-2 text-[13px] text-danger-700">{error}</p>
        ) : null}

        <div>
          <p className="mb-1 text-[13px] font-medium text-ink-secondary">{copy.statement}</p>
          {ledger.isLoading ? <p className="text-sm text-ink-muted">Loading…</p> : null}
          <ul className="space-y-1">
            {(ledger.data?.entries ?? []).map((entry) => (
              <li
                key={String(entry.id)}
                className="flex items-center justify-between gap-2 rounded-lg border border-border-subtle px-3 py-2"
              >
                <div className="min-w-0">
                  <p className="truncate text-[13px] font-medium capitalize">
                    {String(entry.entry_type).replace(/_/g, " ")}
                  </p>
                  <p className="truncate text-xs text-ink-muted">
                    {formatDateTime(String(entry.occurred_at ?? entry.created_at))}
                    {entry.note ? ` · ${String(entry.note)}` : ""}
                  </p>
                  {entry.voided_by_entry_id ? (
                    <StatusBadge status="voided" className="mt-1" />
                  ) : null}
                </div>
                <div className="text-right">
                  <MoneyAmount paise={Number(entry.signed_amount_paise)} signed size="sm" />
                  {!entry.voided_by_entry_id &&
                  !["void_reversal", "merge_transfer"].includes(String(entry.entry_type)) ? (
                    <button
                      className="block text-xs text-danger-700 underline disabled:opacity-50"
                      disabled={busy}
                      onClick={() => void reverse(String(entry.id))}
                    >
                      {copy.reverseEntry}
                    </button>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </AdaptiveSheet>
  );
}
