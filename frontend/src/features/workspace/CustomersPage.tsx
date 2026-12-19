import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { Contact, MessageCircle, Plus, Search, UserRound } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";

import { api, errorMessage } from "../../api/client";
import { useAuth } from "../../auth/AuthProvider";
import { PostActionNotifySheet, type NotifyMessage } from "../../components/PostActionNotifySheet";
import { AddressFields } from "../../components/ui/AddressFields";
import { AdaptiveSheet } from "../../components/ui/AdaptiveSheet";
import { Button } from "../../components/ui/Button";
import { ContactActions } from "../../components/ui/ContactActions";
import { MoneyInput, Segmented, Select, TextInput } from "../../components/ui/Field";
import { LoadMore } from "../../components/ui/LoadMore";
import { MoneyAmount } from "../../components/ui/MoneyAmount";
import { StatusBadge } from "../../components/ui/StatusBadge";
import { PageHeader } from "../../components/ui/PageHeader";
import { emptyAddress, addressBody, type AddressValue } from "../../lib/address";
import { copy } from "../../lib/copy";
import { formatPaise, rupeesToPaise } from "../../lib/money";
import { notifyMessage } from "../../lib/templates";
import { formatDate, formatDateTime } from "../../lib/utils";
import {
  PAGE_SIZE,
  useCustomerOrders,
  useCustomerQuery,
  useCustomers,
  useStoreCity,
  useWorkspace,
  type CustomerRow,
} from "./hooks";

const tabs = [
  { key: "all", label: "All" },
  { key: "dues", label: "Pending Dues" },
  { key: "advance", label: "Advance" },
] as const;

export function CustomersPage() {
  const { merchantId } = useWorkspace();
  const { membership } = useAuth();
  const [search, setSearch] = useState("");
  const [tab, setTab] = useState<string>("all");
  const [sort, setSort] = useState<string>("recent");
  const [selected, setSelected] = useState<CustomerRow | null>(null);
  const [notify, setNotify] = useState<{
    title: string;
    message: NotifyMessage;
    phone?: string | null;
  } | null>(null);
  const [params, setParams] = useSearchParams();
  const addOpen = params.get("new") === "1";
  const setAddOpen = (open: boolean) => {
    const next = new URLSearchParams(params);
    if (open) next.set("new", "1");
    else next.delete("new");
    setParams(next, { replace: true });
  };
  const { data, isLoading, hasNext, loadingMore, loadMore } = useCustomers(
    merchantId,
    search,
    tab,
    sort,
  );
  const customerParam = params.get("customer");
  const { data: linkedCustomer } = useCustomerQuery(merchantId, customerParam);

  useEffect(() => {
    if (linkedCustomer) setSelected(linkedCustomer);
  }, [linkedCustomer]);

  const closeSelected = () => {
    setSelected(null);
    if (customerParam) {
      const next = new URLSearchParams(params);
      next.delete("customer");
      setParams(next, { replace: true });
    }
  };

  const remind = async (customer: CustomerRow) => {
    const { data: reminder } = await api.GET(
      "/api/v1/m/{merchant_id}/customers/{customer_id}/reminder",
      { params: { path: { merchant_id: merchantId, customer_id: customer.id } } },
    );
    const upiLink = (reminder as { upi_link?: string | null } | undefined)?.upi_link;
    setNotify({
      title: `Remind ${customer.name}`,
      message: notifyMessage("khata_reminder", {
        customer_name: customer.name,
        shop_name: membership?.display_name ?? "",
        due_amount: formatPaise(customer.balance_paise),
        upi_or_store_note: upiLink ? `Pay via UPI: ${upiLink}` : "",
      }),
      phone: customer.phone,
    });
  };

  return (
    <div className="space-y-3">
      <PageHeader
        title={copy.customers}
        actions={
          <Button leading={<Plus className="h-4 w-4" />} onClick={() => setAddOpen(true)}>
            Customer
          </Button>
        }
      />

      {data?.summary ? (
        <div className="grid grid-cols-2 gap-2">
          <div className="rounded-xl border border-border-subtle bg-surface p-3">
            <p className="text-xs text-ink-secondary">Pending dues</p>
            <MoneyAmount
              paise={Number(data.summary.total_receivable_paise ?? 0)}
              tone="due"
              size="lg"
              className="mt-0.5 block"
            />
            <p className="text-xs text-ink-muted">
              {Number(data.summary.customers_with_dues_count ?? 0)} customers
            </p>
          </div>
          <div className="rounded-xl border border-border-subtle bg-surface p-3">
            <p className="text-xs text-ink-secondary">Advance held</p>
            <MoneyAmount
              paise={Number(data.summary.total_advances_held_paise ?? 0)}
              tone="positive"
              size="lg"
              className="mt-0.5 block"
            />
            <p className="text-xs text-ink-muted">
              {Number(data.summary.customers_with_advances_count ?? 0)} customers
            </p>
          </div>
        </div>
      ) : null}

      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" />
        <input
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Search name or phone"
          className="h-11 w-full rounded-xl border border-border-strong bg-surface pl-9 pr-3 text-[15px] outline-none focus:border-brand-600 focus:ring-2 focus:ring-brand-200"
        />
      </div>

      <div className="flex items-center gap-2">
        <div className="flex flex-1 gap-2">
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
        <div className="w-28 shrink-0">
          <Select
            aria-label="Sort customers"
            value={sort}
            onChange={(event) => setSort(event.target.value)}
            className="h-9 rounded-full px-2 text-[13px]"
          >
            <option value="recent">Recent</option>
            <option value="name">Name</option>
            <option value="dues">Dues</option>
            <option value="advances">Advance</option>
          </Select>
        </div>
      </div>

      {isLoading ? <p className="text-sm text-ink-muted">Loading…</p> : null}

      {!isLoading && (data?.items.length ?? 0) === 0 && !hasNext ? (
        search.trim() || tab !== "all" ? (
          <div className="rounded-2xl border border-border-subtle bg-surface p-6 text-center shadow-card">
            <Search className="mx-auto mb-2 h-6 w-6 text-ink-muted" />
            <p className="text-base font-semibold">{copy.empty.search.title}</p>
            <p className="mt-1 text-[15px] text-ink-secondary">{copy.empty.search.body}</p>
            <Button
              variant="secondary"
              className="mt-4"
              onClick={() => {
                setSearch("");
                setTab("all");
              }}
            >
              {copy.empty.search.cta}
            </Button>
          </div>
        ) : (
          <div className="rounded-2xl border border-border-subtle bg-surface p-6 text-center shadow-card">
            <UserRound className="mx-auto mb-2 h-6 w-6 text-ink-muted" />
            <p className="text-base font-semibold">{copy.empty.customers.title}</p>
            <p className="mt-1 text-[15px] text-ink-secondary">{copy.empty.customers.body}</p>
            <Button className="mt-4" onClick={() => setAddOpen(true)}>
              {copy.empty.customers.cta}
            </Button>
          </div>
        )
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
                    {customer.last_activity_at
                      ? ` · ${formatDate(customer.last_activity_at)}`
                      : ""}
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

      <LoadMore
        shown={data?.items.length ?? 0}
        total={data?.total ?? 0}
        hasNext={Boolean(hasNext)}
        loading={loadingMore}
        onLoadMore={loadMore}
      />

      <CustomerSheet customer={selected} onClose={closeSelected} />
      <AddCustomerSheet open={addOpen} onOpenChange={setAddOpen} />
      <PostActionNotifySheet
        open={notify !== null}
        onOpenChange={(open) => {
          if (!open) setNotify(null);
        }}
        title={notify?.title ?? ""}
        message={notify?.message ?? null}
        phone={notify?.phone}
      />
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
  const [form, setForm] = useState({ name: "", phone: "" });
  const [address, setAddress] = useState<AddressValue>(emptyAddress());
  const storeCity = useStoreCity(merchantId, open);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const canPickContacts = typeof navigator !== "undefined" && "contacts" in navigator;

  const pickContact = async () => {
    const picker = (
      navigator as Navigator & {
        contacts?: {
          select: (
            properties: string[],
            options?: { multiple?: boolean },
          ) => Promise<Array<{ name?: string[]; tel?: string[] }>>;
        };
      }
    ).contacts;
    if (!picker) return;
    try {
      const [picked] = await picker.select(["name", "tel"], { multiple: false });
      if (!picked) return;
      setForm((current) => ({
        name: picked.name?.[0] ?? current.name,
        phone: picked.tel?.[0] ?? current.phone,
      }));
    } catch {
      // Cancelled or not allowed: leave the form untouched.
    }
  };

  useEffect(() => {
    if (!open) return;
    setAddress((current) => ({
      ...current,
      city: current.city || storeCity,
      country: current.country || "India",
    }));
  }, [open, storeCity]);

  const submit = async () => {
    setBusy(true);
    setError("");
    try {
      const { error: apiError } = await api.POST("/api/v1/m/{merchant_id}/customers", {
        params: { path: { merchant_id: merchantId } },
        body: {
          name: form.name.trim(),
          phone: form.phone || null,
          ...addressBody(address),
          lifecycle_status: "active",
        },
      });
      if (apiError) throw apiError;
      setForm({ name: "", phone: "" });
      setAddress(emptyAddress({ city: storeCity }));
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
        {canPickContacts ? (
          <Button
            variant="secondary"
            className="w-full"
            leading={<Contact className="h-4 w-4" />}
            onClick={() => void pickContact()}
          >
            Import from contacts
          </Button>
        ) : null}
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
        <AddressFields value={address} onChange={setAddress} compact />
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
  const [profile, setProfile] = useState({ name: "", phone: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    setProfile({ name: customer?.name ?? "", phone: customer?.phone ?? "" });
  }, [customer?.id]);

  const ledger = useInfiniteQuery({
    queryKey: ["ledger", merchantId, customer?.id],
    enabled: Boolean(customer),
    initialPageParam: 0,
    queryFn: async ({ pageParam }) => {
      const { data, error } = await api.GET(
        "/api/v1/m/{merchant_id}/customers/{customer_id}/ledger",
        {
          params: {
            path: { merchant_id: merchantId, customer_id: customer!.id },
            query: { limit: PAGE_SIZE, offset: pageParam },
          },
        },
      );
      if (error) throw error;
      const page = data as unknown as {
        entries: Array<Record<string, unknown>>;
        customer: CustomerRow;
        total: number;
      };
      return { ...page, items: page.entries };
    },
    getNextPageParam: (_last, pages) => {
      const loaded = pages.reduce((count, page) => count + page.items.length, 0);
      return loaded < (pages[0]?.total ?? 0) ? loaded : undefined;
    },
  });
  const ledgerEntries = (ledger.data?.pages ?? []).flatMap((page) => page.items);

  const customerOrders = useCustomerOrders(merchantId, customer?.id ?? null);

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

  const saveProfile = async () => {
    if (!customer) return;
    setBusy(true);
    setError("");
    try {
      const { error: apiError } = await api.PATCH(
        "/api/v1/m/{merchant_id}/customers/{customer_id}",
        {
          params: { path: { merchant_id: merchantId, customer_id: customer.id } },
          body: { name: profile.name.trim(), phone: profile.phone.trim() || null },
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
          body: addressBody(address),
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

  const balance = Number(
    ledger.data?.pages[0]?.customer.balance_paise ?? customer?.balance_paise ?? 0,
  );
  const ledgerCustomer = ledger.data?.pages[0]?.customer as
    | (CustomerRow & { country?: string | null })
    | undefined;
  const addressSource = emptyAddress({
    address_line1: ledgerCustomer?.address_line1 ?? customer?.address_line1 ?? "",
    address_line2: ledgerCustomer?.address_line2 ?? customer?.address_line2 ?? "",
    locality: ledgerCustomer?.locality ?? customer?.locality ?? "",
    city: ledgerCustomer?.city ?? customer?.city ?? "",
    state: ledgerCustomer?.state ?? customer?.state ?? "",
    country: ledgerCustomer?.country ?? customer?.country ?? "India",
    pincode: ledgerCustomer?.pincode ?? customer?.pincode ?? "",
  });
  const [address, setAddress] = useState<AddressValue>(addressSource);
  useEffect(() => {
    setAddress((current) => ({
      ...addressSource,
      city: addressSource.city || current.city,
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [customer?.id, ledgerCustomer]);

  return (
    <AdaptiveSheet
      open={customer !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={customer?.name ?? "Customer"}
      description={customer?.phone ?? undefined}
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

        {customer?.phone ? (
          <ContactActions phone={customer.phone} name={customer.name} />
        ) : null}

        <div className="rounded-xl border border-border-subtle p-3">
          <p className="mb-2 text-[13px] font-medium text-ink-secondary">Details</p>
          <div className="space-y-2">
            <TextInput
              label="Name"
              value={profile.name}
              onChange={(event) =>
                setProfile((current) => ({ ...current, name: event.target.value }))
              }
            />
            <TextInput
              label="WhatsApp number"
              hint="optional"
              type="tel"
              inputMode="tel"
              value={profile.phone}
              onChange={(event) =>
                setProfile((current) => ({ ...current, phone: event.target.value }))
              }
            />
            <Button
              variant="secondary"
              className="w-full"
              loading={busy}
              disabled={!profile.name.trim()}
              onClick={() => void saveProfile()}
            >
              Save details
            </Button>
          </div>
        </div>

        <div className="rounded-xl border border-border-subtle p-3">
          <p className="mb-2 text-[13px] font-medium text-ink-secondary">Address</p>
          <AddressFields value={address} onChange={setAddress} compact />
          <Button
            variant="secondary"
            className="mt-2 w-full"
            loading={busy}
            onClick={() => void saveAddress()}
          >
            Save address
          </Button>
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
            {ledgerEntries.map((entry) => (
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
          <LoadMore
            shown={ledgerEntries.length}
            total={ledger.data?.pages[0]?.total ?? 0}
            hasNext={Boolean(ledger.hasNextPage)}
            loading={ledger.isFetchingNextPage}
            onLoadMore={() => void ledger.fetchNextPage()}
          />
        </div>

        <div>
          <div className="mb-1 flex items-center justify-between">
            <p className="text-[13px] font-medium text-ink-secondary">Orders</p>
            {customerOrders.data &&
            customerOrders.data.total > customerOrders.data.items.length ? (
              <Link
                to={`/app/orders?customer=${customer?.id}`}
                onClick={onClose}
                className="text-xs text-brand-600 underline"
              >
                View all {customerOrders.data.total}
              </Link>
            ) : null}
          </div>
          {customerOrders.isLoading ? <p className="text-sm text-ink-muted">Loading…</p> : null}
          {(customerOrders.data?.items ?? []).length === 0 && !customerOrders.isLoading ? (
            <p className="text-[13px] text-ink-muted">No orders yet.</p>
          ) : (
            <ul className="space-y-1">
              {(customerOrders.data?.items ?? []).map((order) => (
                <li key={order.id}>
                  <Link
                    to={`/app/orders?order=${order.id}`}
                    onClick={onClose}
                    className="flex items-center justify-between gap-2 rounded-lg border border-border-subtle px-3 py-2 hover:bg-surface-subtle"
                  >
                    <span className="min-w-0">
                      <span className="block truncate text-[13px] font-medium">
                        {order.order_number}
                      </span>
                      <span className="block text-xs text-ink-muted">
                        {formatDateTime(order.created_at)}
                      </span>
                    </span>
                    <span className="flex shrink-0 items-center gap-2">
                      <MoneyAmount paise={order.grand_total_paise} size="sm" />
                      <StatusBadge status={order.order_status} />
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
          <LoadMore
            shown={customerOrders.data?.items.length ?? 0}
            total={customerOrders.data?.total ?? 0}
            hasNext={Boolean(customerOrders.hasNext)}
            loading={customerOrders.loadingMore}
            onLoadMore={customerOrders.loadMore}
          />
        </div>
      </div>
    </AdaptiveSheet>
  );
}
