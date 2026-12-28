import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  Check,
  Contact,
  GitMerge,
  MessageCircle,
  Phone,
  Plus,
  Search,
  UserRound,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";

import { api, errorMessage } from "../../api/client";
import { useAuth } from "../../auth/AuthProvider";
import { PostActionNotifySheet, type NotifyMessage } from "../../components/PostActionNotifySheet";
import { AddressFields } from "../../components/ui/AddressFields";
import { AdaptiveSheet } from "../../components/ui/AdaptiveSheet";
import { Button } from "../../components/ui/Button";
import { ConfirmButton } from "../../components/ui/ConfirmButton";
import { ContactActions } from "../../components/ui/ContactActions";
import { MoneyInput, PhoneInput, SearchInput, Segmented, Select, TextArea, TextInput } from "../../components/ui/Field";
import { Chip } from "../../components/ui/Chip";
import { LoadMore } from "../../components/ui/LoadMore";
import { MoneyAmount } from "../../components/ui/MoneyAmount";
import { StatusBadge } from "../../components/ui/StatusBadge";
import { PageHeader } from "../../components/ui/PageHeader";
import { emptyAddress, addressBody, type AddressValue } from "../../lib/address";
import { copy } from "../../lib/copy";
import { telLink } from "../../lib/customerLinks";
import { formatPaise, rupeesToPaise } from "../../lib/money";
import { hasPermission } from "../../lib/permissions";
import { setParam, useWorkspaceParams } from "../../lib/workspaceParams";
import { notifyMessage } from "../../lib/templates";
import { cn, formatDate, formatDateTime, initials, titleCase } from "../../lib/utils";
import {
  PAGE_SIZE,
  useCustomerOrders,
  useCustomerQuery,
  useCustomers,
  useMessageTemplateOverrides,
  useShopBranding,
  useShopCapabilities,
  useStoreCity,
  useToday,
  useWorkspace,
  type CustomerRow,
} from "./hooks";

const tabs = [
  { key: "all", label: "All" },
  { key: "dues", label: "Dues" },
  { key: "advance", label: "Advance" },
  { key: "blocked", label: "Blocked" },
  { key: "winback", label: "Win-back" },
  { key: "archived", label: "Archived" },
] as const;

const detailTabs = [
  { key: "profile", label: "Profile" },
  { key: "ledger", label: "Ledger" },
  { key: "orders", label: "Orders" },
  { key: "notes", label: "Notes" },
] as const;

function detailTabFromParam(raw: string | null): DetailTab {
  return detailTabs.some((entry) => entry.key === raw) ? (raw as DetailTab) : "profile";
}

type DetailTab = (typeof detailTabs)[number]["key"];

/** PATCH body that also clears fields: empty strings reach the service. */
function addressPatch(value: AddressValue) {
  const body = addressBody(value);
  return {
    address_line1: body.address_line1 ?? "",
    address_line2: body.address_line2 ?? "",
    locality: body.locality ?? "",
    city: body.city ?? "",
    state: body.state ?? "",
    country: body.country,
    pincode: body.pincode ?? "",
  };
}

function dateInputAfter(days: number): string {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
}

function dateInputFrom(dateValue: string, days: number): string {
  const [year, month, day] = dateValue.split("-").map(Number);
  const date = new Date(year, month - 1, day);
  date.setDate(date.getDate() + days);
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
}

export function CustomersPage() {
  const { merchantId } = useWorkspace();
  const { membership } = useAuth();
  const templateOverrides = useMessageTemplateOverrides(merchantId);
  const { tagline } = useShopBranding(merchantId);
  const canMerge = hasPermission(membership, "customers.merge_and_block");
  const { params, update } = useWorkspaceParams();
  // Search text lives in ?q= (so links/refresh preserve it); the input keeps
  // a local mirror and a debounced timer writes the trimmed value to the URL.
  const qParam = params.get("q") ?? "";
  const [searchText, setSearchText] = useState(qParam);
  const lastWrittenQ = useRef<string | null>(null);
  useEffect(() => {
    const trimmed = searchText.trim();
    if (trimmed === qParam) return;
    const timer = setTimeout(() => {
      lastWrittenQ.current = trimmed;
      update((next) => setParam(next, "q", trimmed || null));
    }, 300);
    return () => clearTimeout(timer);
  }, [searchText, qParam, update]);
  useEffect(() => {
    // External changes (clear-all, deep link) reset the input; our own write
    // must not, or a trailing space would vanish mid-typing.
    if (qParam !== lastWrittenQ.current) setSearchText(qParam);
  }, [qParam]);
  const search = qParam;
  const tabParam = params.get("tab");
  const tab = tabs.some((entry) => entry.key === tabParam) ? tabParam! : "all";
  const setTab = (value: string) =>
    update((next) => setParam(next, "tab", value === "all" ? null : value));
  const navigate = useNavigate();
  const [mergeMode, setMergeMode] = useState(false);
  const [mergePicked, setMergePicked] = useState<CustomerRow[]>([]);
  const [mergeOpen, setMergeOpen] = useState(false);
  const [notify, setNotify] = useState<{
    title: string;
    message: NotifyMessage;
    phone?: string | null;
  } | null>(null);
  const addOpen = params.get("new") === "1";
  const setAddOpen = (open: boolean) =>
    update((next) => setParam(next, "new", open ? "1" : null));
  const { data, isLoading, isFetching, hasNext, loadingMore, loadMore } = useCustomers(
    merchantId,
    search,
    tab,
  );
  const customerParam = params.get("customer");

  // Legacy deep links (?customer=<id>) land on the customer page.
  useEffect(() => {
    if (customerParam) {
      navigate(`/app/customers/${customerParam}`, { replace: true });
    }
  }, [customerParam, navigate]);

  const remind = async (customer: CustomerRow) => {
    const { data: reminder } = await api.GET(
      "/api/v1/m/{merchant_id}/customers/{customer_id}/reminder",
      { params: { path: { merchant_id: merchantId, customer_id: customer.id } } },
    );
    const upiLink = (reminder as { upi_link?: string | null } | undefined)?.upi_link;
    setNotify({
      title: `Remind ${customer.name}`,
      message: notifyMessage(
        "khata_reminder",
        {
          customer_name: customer.name,
          shop_name: membership?.display_name ?? "",
          shop_tagline: tagline ?? "",
          due_amount: formatPaise(customer.balance_paise),
          upi_or_store_note: upiLink ? `Pay via UPI: ${upiLink}` : "",
        },
        templateOverrides,
      ),
      phone: customer.phone,
    });
  };

  const sayHi = (customer: CustomerRow) => {
    setNotify({
      title: `Say hi to ${customer.name}`,
      message: notifyMessage(
        "customer_winback",
        {
          customer_name: customer.name,
          shop_name: membership?.display_name ?? "",
          shop_tagline: tagline ?? "",
          store_url: membership?.slug
            ? `${window.location.origin}/${membership.slug}`
            : "",
        },
        templateOverrides,
      ),
      phone: customer.phone,
    });
  };

  const togglePicked = (customer: CustomerRow) => {
    setMergePicked((current) => {
      if (current.some((entry) => entry.id === customer.id)) {
        return current.filter((entry) => entry.id !== customer.id);
      }
      if (current.length >= 2) return [current[1], customer];
      return [...current, customer];
    });
  };

  const exitMerge = () => {
    setMergeMode(false);
    setMergePicked([]);
    setMergeOpen(false);
  };

  const summary = data?.summary;
  const customersCount = Number(summary?.customers_count ?? 0);
  const duesCount = Number(summary?.customers_with_dues_count ?? 0);
  const advanceCount = Number(summary?.customers_with_advances_count ?? 0);
  const tabCount = (key: string): number | undefined =>
    key === "all"
      ? customersCount
      : key === "dues"
        ? duesCount
        : key === "advance"
          ? advanceCount
          : undefined;

  return (
    <div className="space-y-3">
      <PageHeader
        title={copy.customers}
        actions={
          mergeMode ? (
            <Button variant="secondary" onClick={exitMerge}>
              Cancel
            </Button>
          ) : (
            <div className="flex items-center gap-2">
              {canMerge ? (
                <Button
                  variant="secondary"
                  leading={<GitMerge className="h-4 w-4" />}
                  onClick={() => {
                    setMergeMode(true);
                  }}
                >
                  Merge
                </Button>
              ) : null}
              <Button leading={<Plus className="h-4 w-4" />} onClick={() => setAddOpen(true)}>
                Customer
              </Button>
            </div>
          )
        }
      />

      {/* Search + quick filters: first thing on the page, sticky on scroll. */}
      <div className="spatial-glass sticky top-[calc(3.5rem+env(safe-area-inset-top))] z-20 -mx-4 space-y-2 border-x-0 border-t-0 px-4 py-2 md:top-0">
        <SearchInput
          aria-label="Search customers"
          value={searchText}
          onChange={(event) => setSearchText(event.target.value)}
          onClear={() => setSearchText("")}
          loading={isFetching || searchText.trim() !== search}
          placeholder="Search name or phone"
        />

        <div
          className="no-scrollbar flex gap-2 overflow-x-auto"
          role="group"
          aria-label="Filter customers"
        >
          {tabs.map((entry) => {
            const active = tab === entry.key;
            const count = tabCount(entry.key);
            // Dues-first: while money is owed and the Dues tab isn't open,
            // its chip carries the attention tone instead of a plain border.
            const attention =
              entry.key === "dues" && !active && duesCount > 0 && Boolean(summary);
            return (
              <Chip
                key={entry.key}
                active={active}
                tone={attention ? "attention" : "default"}
                onClick={() => setTab(entry.key)}
              >
                {entry.label}
                {count ? ` (${count})` : ""}
              </Chip>
            );
          })}
        </div>
      </div>

      {summary ? (
        <div className="spatial-card grid grid-cols-3 divide-x divide-border-subtle rounded-2xl">
          <button
            type="button"
            aria-pressed={tab === "all"}
            onClick={() => setTab("all")}
            className="px-3 py-2.5 text-left"
          >
            <span className="block text-[11px] font-medium uppercase tracking-wide text-ink-muted">
              Customers
            </span>
            <span className="mt-0.5 block text-lg font-semibold tabular-nums">
              {customersCount}
            </span>
            <span className="block text-xs text-ink-muted">total</span>
          </button>
          <button
            type="button"
            aria-pressed={tab === "dues"}
            onClick={() => setTab("dues")}
            className="px-3 py-2.5 text-left"
          >
            <span className="block text-[11px] font-medium uppercase tracking-wide text-ink-muted">
              Pending dues
            </span>
            <MoneyAmount
              paise={Number(summary.total_receivable_paise ?? 0)}
              tone="due"
              size="sm"
              className="mt-0.5 block truncate"
            />
            <span className="block text-xs text-ink-muted">{duesCount} customers</span>
          </button>
          <button
            type="button"
            aria-pressed={tab === "advance"}
            onClick={() => setTab("advance")}
            className="px-3 py-2.5 text-left"
          >
            <span className="block text-[11px] font-medium uppercase tracking-wide text-ink-muted">
              Advance held
            </span>
            <MoneyAmount
              paise={Number(summary.total_advances_held_paise ?? 0)}
              tone="positive"
              size="sm"
              className="mt-0.5 block truncate"
            />
            <span className="block text-xs text-ink-muted">{advanceCount} customers</span>
          </button>
        </div>
      ) : null}

      {data ? (
        <p className="px-1 text-[13px] text-ink-secondary" role="status">
          {data.total} {data.total === 1 ? "customer" : "customers"}
          {search || tab !== "all" ? " found" : ""}
        </p>
      ) : null}

      {isLoading && (data?.items.length ?? 0) === 0 ? (
        <div className="space-y-2" aria-label="Loading customers">
          {[0, 1, 2].map((i) => (
            <div
              key={i}
              className="h-[76px] animate-pulse spatial-card rounded-2xl"
            />
          ))}
        </div>
      ) : null}

      {!isLoading && (data?.items.length ?? 0) === 0 && !hasNext ? (
        search.trim() || tab !== "all" ? (
          <div className="spatial-card rounded-2xl p-6 text-center shadow-e3">
            <Search className="mx-auto mb-2 h-6 w-6 text-ink-muted" />
            <p className="text-base font-semibold">{copy.empty.search.title}</p>
            <p className="mt-1 text-[15px] text-ink-secondary">{copy.empty.search.body}</p>
            <Button
              variant="secondary"
              className="mt-4"
              onClick={() => {
                setSearchText("");
                setTab("all");
              }}
            >
              {copy.empty.search.cta}
            </Button>
          </div>
        ) : (
          <div className="spatial-card rounded-2xl p-6 text-center shadow-e3">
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
        {data?.items.map((customer) => {
          const picked = mergePicked.some((entry) => entry.id === customer.id);
          const identity = (
            <>
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-surface-subtle text-sm font-semibold text-ink-secondary">
                {customer.name.slice(0, 1).toUpperCase()}
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1.5">
                  <span className="block truncate text-[15px] font-medium">{customer.name}</span>
                  {customer.is_blocked ? (
                    <StatusBadge status="blocked" tone="danger" label="Blocked" />
                  ) : null}
                  {customer.lifecycle_status === "archived" ? (
                    <StatusBadge status="archived" label="Archived" />
                  ) : null}
                </span>
                <span className="block truncate text-[13px] text-ink-secondary">
                  {customer.phone || "No phone"}
                  {customer.last_activity_at
                    ? ` · ${formatDate(customer.last_activity_at)}`
                    : ""}
                </span>
                {customer.notes ? (
                  <span className="mt-0.5 block truncate text-[12px] text-attention-700">
                    {customer.notes.split("\n")[0]}
                  </span>
                ) : null}
                {customer.tags?.length ? (
                  <span className="mt-1 flex flex-wrap gap-1">
                    {customer.tags.slice(0, 2).map((tag) => (
                      <span
                        key={tag}
                        className="rounded-full bg-surface-subtle px-1.5 py-0.5 text-[10px] text-ink-secondary"
                      >
                        {tag}
                      </span>
                    ))}
                    {customer.tags.length > 2 ? (
                      <span className="text-[10px] text-ink-muted">
                        +{customer.tags.length - 2}
                      </span>
                    ) : null}
                  </span>
                ) : null}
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
            </>
          );
          return (
            <li key={customer.id}>
              <div
                className={cn(
                  "spatial-card flex items-center gap-2 rounded-2xl border p-3",
                  mergeMode && picked
                    ? "border-brand-600 ring-1 ring-brand-200"
                    : "border-border-subtle",
                )}
              >
                {mergeMode ? (
                  <button
                    className="flex min-w-0 flex-1 items-center gap-3 text-left"
                    onClick={() => togglePicked(customer)}
                  >
                    <span
                      className={cn(
                        "grid h-5 w-5 shrink-0 place-items-center rounded-md border",
                        picked
                          ? "border-brand-600 bg-brand-600 text-ink-inverse"
                          : "border-border-strong",
                      )}
                    >
                      {picked ? <Check className="h-3.5 w-3.5" /> : null}
                    </span>
                    {identity}
                  </button>
                ) : (
                  <>
                    <button
                      className="flex min-w-0 flex-1 items-center gap-3 text-left"
                      onClick={() => navigate(`/app/customers/${customer.id}`)}
                    >
                      {identity}
                    </button>
                    {customer.phone ? (
                      <>
                        <a
                          aria-label={`Call ${customer.name}`}
                          title="Call customer"
                          href={telLink(customer.phone)}
                          className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-ink-secondary hover:bg-surface-subtle"
                        >
                          <Phone className="h-5 w-5" />
                        </a>
                        {!customer.is_blocked && tab === "winback" ? (
                          <button
                            aria-label={`Say hi to ${customer.name} on WhatsApp`}
                            title="Say hi on WhatsApp"
                            onClick={() => sayHi(customer)}
                            className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-whatsapp-600 hover:bg-whatsapp-50"
                          >
                            <MessageCircle className="h-5 w-5" />
                          </button>
                        ) : customer.balance_paise > 0 ? (
                          <button
                            aria-label={`Send reminder to ${customer.name}`}
                            title="Send dues reminder on WhatsApp"
                            onClick={() => void remind(customer)}
                            className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-whatsapp-600 hover:bg-whatsapp-50"
                          >
                            <MessageCircle className="h-5 w-5" />
                          </button>
                        ) : null}
                      </>
                    ) : null}
                  </>
                )}
              </div>
            </li>
          );
        })}
      </ul>

      <LoadMore
        shown={data?.items.length ?? 0}
        total={data?.total ?? 0}
        hasNext={Boolean(hasNext)}
        loading={loadingMore}
        onLoadMore={loadMore}
      />

      {mergeMode ? (
        <div className="spatial-glass sticky bottom-[calc(5rem+env(safe-area-inset-bottom))] z-10 flex items-center gap-2 rounded-2xl p-2 shadow-e5 md:bottom-4">
          <p className="flex-1 px-2 text-[13px] text-ink-secondary">
            {mergePicked.length === 0
              ? "Pick two customers to merge"
              : mergePicked.length === 1
                ? "Pick one more"
                : "Ready to merge"}
          </p>
          <Button
            disabled={mergePicked.length !== 2}
            onClick={() => setMergeOpen(true)}
          >
            Merge
          </Button>
        </div>
      ) : null}

      <AddCustomerSheet open={addOpen} onOpenChange={setAddOpen} />
      <MergeCustomerSheet
        pair={mergePicked}
        open={mergeOpen}
        onOpenChange={setMergeOpen}
        onMerged={exitMerge}
      />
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
  const { customerAddress, customerGst } = useShopCapabilities(merchantId);
  const queryClient = useQueryClient();
  const [form, setForm] = useState({
    name: "",
    phone: "",
    email: "",
    company_name: "",
    legal_name: "",
    gstin: "",
    state_code: "",
  });
  const [contactPhones, setContactPhones] = useState<string[]>([]);
  // Multi-contact import preview: one row per picked contact.
  const [importRows, setImportRows] = useState<
    Array<{ name: string; phones: string[]; phone: string }>
  >([]);
  const [importResult, setImportResult] = useState<{
    created: number;
    skipped: Array<{ name: string; phone?: string | null; reason: string }>;
  } | null>(null);
  const [address, setAddress] = useState<AddressValue>(emptyAddress());
  const storeCity = useStoreCity(merchantId, open);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const canPickContacts = typeof navigator !== "undefined" && "contacts" in navigator;

  // Phone pre-check: offer the existing customer instead of a raw 409.
  const [phoneDigits, setPhoneDigits] = useState("");
  useEffect(() => {
    const digits = form.phone.replace(/\D/g, "");
    if (digits.length < 10) {
      setPhoneDigits("");
      return;
    }
    const timer = window.setTimeout(() => setPhoneDigits(digits.slice(-10)), 400);
    return () => window.clearTimeout(timer);
  }, [form.phone]);
  const phoneLookup = useQuery({
    queryKey: ["customer-phone-check", merchantId, phoneDigits],
    enabled: Boolean(phoneDigits) && open,
    queryFn: async () => {
      const { data, error: apiError } = await api.GET(
        "/api/v1/m/{merchant_id}/customers",
        {
          params: {
            path: { merchant_id: merchantId },
            query: { q: phoneDigits, limit: 10, exclude_archived: false },
          },
        },
      );
      if (apiError) throw apiError;
      return data as unknown as { items: CustomerRow[] };
    },
  });
  const existingByPhone = (phoneLookup.data?.items ?? []).find(
    (customer) =>
      customer.phone &&
      customer.phone.replace(/\D/g, "").slice(-10) === phoneDigits,
  );

  const pickContact = async () => {
    setError("");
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
      const pickedList = await picker.select(["name", "tel"], { multiple: true });
      if (!pickedList?.length) return;
      const rows = pickedList
        .map((picked) => {
          const phones = [
            ...new Set((picked.tel ?? []).map((phone) => phone.trim()).filter(Boolean)),
          ];
          return {
            name: (picked.name?.[0] ?? "").trim(),
            phones,
            phone: phones[0] ?? "",
          };
        })
        .filter((row) => row.name || row.phones.length);
      if (!rows.length) return;
      setImportResult(null);
      if (rows.length === 1) {
        // Single pick keeps the fill-the-form behaviour.
        const [picked] = rows;
        setContactPhones(picked.phones);
        setForm((current) => ({
          ...current,
          name: picked.name || current.name,
          phone:
            picked.phones.length === 1
              ? picked.phones[0]
              : picked.phones.length > 1
                ? ""
                : current.phone,
        }));
        return;
      }
      setImportRows(rows);
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") return;
      setError(errorMessage(err));
    }
  };

  useEffect(() => {
    if (!open) {
      setImportRows([]);
      setImportResult(null);
      return;
    }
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
      const base = {
        name: form.name.trim(),
        phone: form.phone || null,
        email: form.email.trim() || null,
        // GST bundle is omitted entirely when B2B is off (like addresses),
        // so a saved GSTIN is never cleared by a form that hides it.
        ...(customerGst
          ? {
              company_name: form.company_name.trim() || null,
              legal_name: form.legal_name.trim() || null,
              gstin: form.gstin.trim() || null,
              state_code: form.state_code.trim() || null,
            }
          : {}),
        country: null,
        lifecycle_status: "active" as const,
      };
      const { error: apiError } = await api.POST("/api/v1/m/{merchant_id}/customers", {
        params: { path: { merchant_id: merchantId } },
        body: customerAddress ? { ...base, ...addressBody(address) } : base,
      });
      if (apiError) throw apiError;
      setForm({
        name: "",
        phone: "",
        email: "",
        company_name: "",
        legal_name: "",
        gstin: "",
        state_code: "",
      });
      setContactPhones([]);
      setAddress(emptyAddress({ city: storeCity }));
      onOpenChange(false);
      await queryClient.invalidateQueries();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const submitImport = async () => {
    const rows = importRows.filter((row) => row.name.trim());
    if (!rows.length) return;
    setBusy(true);
    setError("");
    try {
      const { data, error: apiError } = await api.POST(
        "/api/v1/m/{merchant_id}/customers/bulk",
        {
          params: { path: { merchant_id: merchantId } },
          body: {
            customers: rows.map((row) => ({
              name: row.name.trim(),
              phone: row.phone.trim() || null,
              country: "India",
              lifecycle_status: "active" as const,
            })),
          },
        },
      );
      if (apiError) throw apiError;
      const created = (data?.created ?? []) as unknown[];
      const skipped = (data?.skipped ?? []) as Array<{
        name: string;
        phone?: string | null;
        reason: string;
      }>;
      setImportResult({ created: created.length, skipped });
      setImportRows([]);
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
        importResult ? (
          <Button className="w-full" size="lg" onClick={() => onOpenChange(false)}>
            Done
          </Button>
        ) : importRows.length ? (
          <Button className="w-full" size="lg" loading={busy} onClick={() => void submitImport()}>
            Import {importRows.length} customers
          </Button>
        ) : (
          <Button className="w-full" size="lg" loading={busy} onClick={() => void submit()}>
            Save customer
          </Button>
        )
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
        {importRows.length ? (
          <div className="space-y-2 rounded-xl bg-surface-subtle p-3">
            <p className="text-[13px] font-medium text-ink-secondary">
              {importRows.length} contacts picked — choose a number where a
              contact has more than one.
            </p>
            {importRows.map((row, index) => (
              <div key={index} className="flex items-center gap-2">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[14px] font-medium">{row.name || "No name"}</p>
                  {row.phones.length > 1 ? (
                    <Select
                      aria-label={`Phone for ${row.name}`}
                      value={row.phone}
                      onChange={(event) =>
                        setImportRows((current) =>
                          current.map((entry, entryIndex) =>
                            entryIndex === index
                              ? { ...entry, phone: event.target.value }
                              : entry,
                          ),
                        )
                      }
                    >
                      <option value="">No number</option>
                      {row.phones.map((phone) => (
                        <option key={phone} value={phone}>
                          {phone}
                        </option>
                      ))}
                    </Select>
                  ) : (
                    <p className="truncate text-[13px] text-ink-muted">
                      {row.phone || "No number"}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  aria-label={`Remove ${row.name}`}
                  className="grid h-9 w-9 shrink-0 place-items-center rounded-lg text-ink-muted"
                  onClick={() =>
                    setImportRows((current) =>
                      current.filter((_, entryIndex) => entryIndex !== index),
                    )
                  }
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            ))}
          </div>
        ) : null}
        {importResult ? (
          <div className="spatial-banner rounded-xl bg-positive-50 border-positive-200 px-3 py-2 text-[13px] text-positive-700">
            <p className="font-semibold">
              Imported {importResult.created}{" "}
              {importResult.created === 1 ? "customer" : "customers"}.
            </p>
            {importResult.skipped.length ? (
              <ul className="mt-1 list-disc pl-4">
                {importResult.skipped.map((row, index) => (
                  <li key={index}>
                    {row.name}
                    {row.phone ? ` (${row.phone})` : ""} —{" "}
                    {row.reason === "phone_exists"
                      ? "already a customer with this number"
                      : row.reason}
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}
        <TextInput
          label="Name"
          autoFocus
          value={form.name}
          onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))}
        />
        {contactPhones.length > 1 ? (
          <Select
            label="Choose a number"
            hint="This contact has multiple phone numbers"
            value={form.phone}
            onChange={(event) =>
              setForm((current) => ({ ...current, phone: event.target.value }))
            }
          >
            <option value="">Select a phone number</option>
            {contactPhones.map((phone) => (
              <option key={phone} value={phone}>
                {phone}
              </option>
            ))}
          </Select>
        ) : null}
        <PhoneInput
          label="Phone number"
          hint="optional"
          value={form.phone}
          onChange={(event) => {
            setContactPhones([]);
            setForm((current) => ({ ...current, phone: event.target.value }));
          }}
        />
        {existingByPhone ? (
          <p className="spatial-banner rounded-xl bg-attention-50 border-attention-200 px-3 py-2 text-[13px] text-attention-700">
            This number is already saved as{" "}
            <strong>{existingByPhone.name}</strong>.{" "}
            <Link
              to={`/app/customers/${existingByPhone.id}`}
              onClick={() => onOpenChange(false)}
              className="font-semibold underline"
            >
              Open customer
            </Link>
          </p>
        ) : null}
        <TextInput
          label="Email"
          hint="optional"
          type="email"
          value={form.email}
          onChange={(event) =>
            setForm((current) => ({ ...current, email: event.target.value }))
          }
        />
        {customerGst ? (
          <>
            <TextInput
              label="Legal name"
              hint="optional · as registered for GST bills"
              value={form.legal_name}
              onChange={(event) =>
                setForm((current) => ({ ...current, legal_name: event.target.value }))
              }
            />
            <TextInput
              label="Company / business name"
              hint="optional · for GST bills"
              value={form.company_name}
              onChange={(event) =>
                setForm((current) => ({ ...current, company_name: event.target.value }))
              }
            />
            <div className="grid grid-cols-2 gap-2">
              <TextInput
                label="GSTIN"
                hint="optional"
                maxLength={15}
                value={form.gstin}
                onChange={(event) =>
                  setForm((current) => ({
                    ...current,
                    gstin: event.target.value.toUpperCase(),
                  }))
                }
              />
              <TextInput
                label="State code"
                hint="e.g. 07"
                maxLength={2}
                inputMode="numeric"
                value={form.state_code}
                onChange={(event) =>
                  setForm((current) => ({
                    ...current,
                    state_code: event.target.value.replace(/[^0-9]/g, ""),
                  }))
                }
              />
            </div>
          </>
        ) : null}
        {customerAddress ? (
          <AddressFields value={address} onChange={setAddress} compact />
        ) : null}
        {error ? (
          <p className="spatial-banner rounded-xl bg-danger-50 border-danger-200 px-3 py-2 text-[13px] text-danger-700">{error}</p>
        ) : null}
      </div>
    </AdaptiveSheet>
  );
}

function MergeCustomerSheet({
  pair,
  open,
  onOpenChange,
  onMerged,
}: {
  pair: CustomerRow[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onMerged: () => void;
}) {
  const { merchantId } = useWorkspace();
  const queryClient = useQueryClient();
  const [keepId, setKeepId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    setKeepId(pair[0]?.id ?? null);
    setError("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const keep = pair.find((entry) => entry.id === keepId) ?? null;
  const other = pair.find((entry) => entry.id !== keepId) ?? null;

  const merge = async () => {
    if (!keep || !other) return;
    setBusy(true);
    setError("");
    try {
      const { error: apiError } = await api.POST(
        "/api/v1/m/{merchant_id}/customers/merge",
        {
          params: { path: { merchant_id: merchantId } },
          body: {
            source_customer_id: other.id,
            target_customer_id: keep.id,
            override_blocked: other.is_blocked,
          },
        },
      );
      if (apiError) throw apiError;
      await queryClient.invalidateQueries();
      onMerged();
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
      title="Merge customers"
      description="Keep one profile and move everything into it."
      footer={
        <Button
          className="w-full"
          size="lg"
          loading={busy}
          disabled={!keep || !other}
          onClick={() => void merge()}
        >
          Merge into {keep?.name ?? "…"}
        </Button>
      }
    >
      <div className="space-y-3">
        <p className="text-[13px] text-ink-secondary">Which profile should stay?</p>
        {pair.map((customer) => {
          const active = keepId === customer.id;
          return (
            <button
              key={customer.id}
              type="button"
              aria-pressed={active}
              onClick={() => setKeepId(customer.id)}
              className={cn(
                "flex w-full items-center gap-3 rounded-xl border p-3 text-left",
                active
                  ? "border-brand-600 bg-brand-50/40 ring-1 ring-brand-200"
                  : "border-border-subtle",
              )}
            >
              <span
                className={cn(
                  "grid h-4 w-4 shrink-0 place-items-center rounded-full border",
                  active ? "border-brand-600" : "border-border-strong",
                )}
              >
                {active ? <span className="h-2 w-2 rounded-full bg-brand-600" /> : null}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[14px] font-medium">{customer.name}</span>
                <span className="block truncate text-xs text-ink-muted">
                  {customer.phone || "No phone"} · {formatPaise(customer.balance_paise)}
                </span>
              </span>
              <span className="text-xs text-ink-muted">{active ? "Keep" : ""}</span>
            </button>
          );
        })}
        <p className="spatial-banner rounded-xl bg-attention-50 border-attention-200 px-3 py-2 text-[13px] text-attention-700">
          The other profile is archived. Its balance, orders and notes move into the one
          you keep. This cannot be undone.
        </p>
        {error ? (
          <p className="spatial-banner rounded-xl bg-danger-50 border-danger-200 px-3 py-2 text-[13px] text-danger-700">{error}</p>
        ) : null}
      </div>
    </AdaptiveSheet>
  );
}

function CustomerDetail({
  customer,
  onClose,
  embedded = false,
}: {
  customer: CustomerRow | null;
  onClose?: () => void;
  /** Page mode: render the content directly instead of in a sheet. */
  embedded?: boolean;
}) {
  const { merchantId } = useWorkspace();
  const { customerAddress, customerGst } = useShopCapabilities(merchantId);
  const { membership } = useAuth();
  const { params: detailParams, update: updateDetailParams } = useWorkspaceParams();
  const canBlock = hasPermission(membership, "customers.merge_and_block");
  const canWrite = hasPermission(membership, "customers.write");
  const canVoid = hasPermission(membership, "khata.entry.void");
  const [kind, setKind] = useState<string>("you_got");
  const [openingDirection, setOpeningDirection] = useState<"debit" | "credit">("debit");
  // Ledger kinds the backend accepts (customers/schemas LedgerKind), each
  // gated by its own permission; the form only offers permitted kinds.
  const ledgerKinds = (
    [
      {
        value: "you_got",
        label: copy.youGot,
        hint: "Money received from the customer",
        permission: "khata.payment.collect",
        needsMode: true,
      },
      {
        value: "you_gave",
        label: copy.youGave,
        hint: "Goods or service given on credit",
        permission: "khata.manual_entry.write",
        needsMode: false,
      },
      {
        value: "waiver",
        label: "Waive dues",
        hint: "Reduce what they owe — no cash moves",
        permission: "khata.waiver_and_refund.write",
        needsMode: false,
      },
      {
        value: "refund",
        label: "Refund given",
        hint: "Money returned to the customer",
        permission: "khata.waiver_and_refund.write",
        needsMode: true,
      },
      {
        value: "opening_balance",
        label: "Opening balance",
        hint: "Balance brought forward",
        permission: "khata.manual_entry.write",
        needsMode: false,
      },
      {
        value: "manual_credit",
        label: "Manual credit",
        hint: "Credit adjustment — no cash moves",
        permission: "khata.manual_entry.write",
        needsMode: false,
      },
    ] as const
  ).filter((option) => hasPermission(membership, option.permission));
  const selectedKind =
    ledgerKinds.find((option) => option.value === kind) ?? ledgerKinds[0];
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<DetailTab>(() =>
    detailTabFromParam(detailParams.get("tab")),
  );
  const selectTab = (next: DetailTab) => {
    setTab(next);
    updateDetailParams((params) =>
      setParam(params, "tab", next === "profile" ? null : next),
    );
  };
  const [editProfile, setEditProfile] = useState(false);
  const [entryFilter, setEntryFilter] = useState<"all" | "charges" | "payments">("all");
  const [entryOpen, setEntryOpen] = useState(false);
  const [amount, setAmount] = useState("");
  const [paymentMode, setPaymentMode] = useState("cash");
  const [entryNote, setEntryNote] = useState("");
  const [entryReference, setEntryReference] = useState("");
  const [voidingEntryId, setVoidingEntryId] = useState<string | null>(null);
  const [voidReason, setVoidReason] = useState("");
  const [entryDate, setEntryDate] = useState("");
  const [blockReason, setBlockReason] = useState("");
  const [profile, setProfile] = useState({
    name: "",
    phone: "",
    email: "",
    company_name: "",
    legal_name: "",
    gstin: "",
    state_code: "",
  });
  const [notes, setNotes] = useState("");
  const [tags, setTags] = useState("");
  const [followUpOpen, setFollowUpOpen] = useState(false);
  const [followUpDate, setFollowUpDate] = useState(() => dateInputAfter(1));
  const [followUpBusy, setFollowUpBusy] = useState(false);
  const [followUpError, setFollowUpError] = useState("");
  const [followUpAdded, setFollowUpAdded] = useState(false);
  const [snapshot, setSnapshot] = useState<CustomerRow | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    setProfile({
      name: customer?.name ?? "",
      phone: customer?.phone ?? "",
      email: customer?.email ?? "",
      company_name: customer?.company_name ?? "",
      legal_name: customer?.legal_name ?? "",
      gstin: customer?.gstin ?? "",
      state_code: customer?.state_code ?? "",
    });
    setNotes(customer?.notes ?? "");
    setTags((customer?.tags ?? []).join(", "));
    setSnapshot(null);
    setBlockReason("");
    setEntryNote("");
    setEntryReference("");
    setEntryDate("");
    setEntryOpen(false);
    setTab(detailTabFromParam(detailParams.get("tab")));
    setEditProfile(false);
    setEntryFilter("all");
    setFollowUpOpen(false);
    setFollowUpDate(dateInputAfter(1));
    setFollowUpError("");
    setFollowUpAdded(false);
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

  const current = snapshot ?? customer;
  const canCreateTask = hasPermission(membership, "tasks.own.manage");
  const todayQueue = useToday(merchantId, Boolean(customer && canCreateTask));
  const shopToday = todayQueue.data?.date ?? dateInputAfter(0);
  const addressSource = emptyAddress({
    address_line1: current?.address_line1 ?? "",
    address_line2: current?.address_line2 ?? "",
    locality: current?.locality ?? "",
    city: current?.city ?? "",
    state: current?.state ?? "",
    country: current?.country ?? "India",
    pincode: current?.pincode ?? "",
  });
  const [address, setAddress] = useState<AddressValue>(addressSource);
  useEffect(() => {
    setAddress((previous) => ({
      ...addressSource,
      city: addressSource.city || previous.city,
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [customer?.id, current?.pincode, current?.address_line1, current?.city]);

  const post = async () => {
    if (!customer || !selectedKind) return;
    setBusy(true);
    setError("");
    try {
      const { error: apiError } = await api.POST(
        "/api/v1/m/{merchant_id}/customers/{customer_id}/ledger",
        {
          params: { path: { merchant_id: merchantId, customer_id: customer.id } },
          body: {
            kind: selectedKind.value,
            amount_paise: rupeesToPaise(amount),
            ...(selectedKind.needsMode
              ? { payment_mode: paymentMode as "cash" }
              : {}),
            ...(selectedKind.value === "opening_balance"
              ? { direction: openingDirection }
              : {}),
            ...(entryNote.trim() ? { note: entryNote.trim() } : {}),
            ...(selectedKind.needsMode && entryReference.trim()
              ? { payment_reference: entryReference.trim() }
              : {}),
            ...(entryDate ? { occurred_at: `${entryDate}T12:00:00` } : {}),
          },
        },
      );
      if (apiError) throw apiError;
      setAmount("");
      setEntryNote("");
      setEntryReference("");
      setEntryDate("");
      setEntryOpen(false);
      await queryClient.invalidateQueries();
      await ledger.refetch();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const reverse = async (entryId: string) => {
    if (!customer || !voidReason.trim()) return;
    setBusy(true);
    setError("");
    try {
      const { error: apiError } = await api.POST(
        "/api/v1/m/{merchant_id}/customers/{customer_id}/ledger/{entry_id}/void",
        {
          params: {
            path: { merchant_id: merchantId, customer_id: customer.id, entry_id: entryId },
          },
          body: { note: voidReason.trim() },
        },
      );
      if (apiError) throw apiError;
      setVoidingEntryId(null);
      setVoidReason("");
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
      const { data, error: apiError } = await api.PATCH(
        "/api/v1/m/{merchant_id}/customers/{customer_id}",
        {
          params: { path: { merchant_id: merchantId, customer_id: customer.id } },
          body: {
            name: profile.name.trim(),
            phone: profile.phone.trim() || null,
            email: profile.email.trim() || null,
            // Omitted when B2B is off so hidden GST values are not cleared.
            ...(customerGst
              ? {
                  company_name: profile.company_name.trim() || null,
                  legal_name: profile.legal_name.trim() || null,
                  gstin: profile.gstin.trim() || null,
                  state_code: profile.state_code.trim() || null,
                }
              : {}),
            tags: tags
              .split(",")
              .map((tag) => tag.trim())
              .filter(Boolean),
          },
        },
      );
      if (apiError) throw apiError;
      setSnapshot(data as unknown as CustomerRow);
      setEditProfile(false);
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
      const { data, error: apiError } = await api.PATCH(
        "/api/v1/m/{merchant_id}/customers/{customer_id}",
        {
          params: { path: { merchant_id: merchantId, customer_id: customer.id } },
          body: addressPatch(address),
        },
      );
      if (apiError) throw apiError;
      setSnapshot(data as unknown as CustomerRow);
      await queryClient.invalidateQueries();
      await ledger.refetch();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const saveNotes = async () => {
    if (!customer) return;
    setBusy(true);
    setError("");
    try {
      const { data, error: apiError } = await api.PATCH(
        "/api/v1/m/{merchant_id}/customers/{customer_id}",
        {
          params: { path: { merchant_id: merchantId, customer_id: customer.id } },
          body: {
            notes: notes.trim(),
          },
        },
      );
      if (apiError) throw apiError;
      setSnapshot(data as unknown as CustomerRow);
      await queryClient.invalidateQueries();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const toggleBlock = async () => {
    if (!customer || !current) return;
    setBusy(true);
    setError("");
    try {
      const { data, error: apiError } = await api.POST(
        "/api/v1/m/{merchant_id}/customers/{customer_id}/block",
        {
          params: { path: { merchant_id: merchantId, customer_id: customer.id } },
          body: {
            blocked: !current.is_blocked,
            ...(!current.is_blocked && blockReason.trim()
              ? { reason: blockReason.trim() }
              : {}),
          },
        },
      );
      if (apiError) throw apiError;
      setBlockReason("");
      setSnapshot(data as unknown as CustomerRow);
      await queryClient.invalidateQueries();
      await ledger.refetch();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const archive = async () => {
    if (!customer) return;
    setBusy(true);
    setError("");
    try {
      const { error: apiError } = await api.DELETE(
        "/api/v1/m/{merchant_id}/customers/{customer_id}",
        { params: { path: { merchant_id: merchantId, customer_id: customer.id } } },
      );
      if (apiError) throw apiError;
      await queryClient.invalidateQueries();
      onClose?.();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const restore = async () => {
    if (!customer) return;
    setBusy(true);
    setError("");
    try {
      const { data, error: apiError } = await api.POST(
        "/api/v1/m/{merchant_id}/customers/{customer_id}/restore",
        { params: { path: { merchant_id: merchantId, customer_id: customer.id } } },
      );
      if (apiError) throw apiError;
      setSnapshot(data as unknown as CustomerRow);
      await queryClient.invalidateQueries();
      await ledger.refetch();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const deletePermanently = async () => {
    if (!customer) return;
    setBusy(true);
    setError("");
    try {
      const { error: apiError } = await api.DELETE(
        "/api/v1/m/{merchant_id}/customers/{customer_id}/permanent",
        { params: { path: { merchant_id: merchantId, customer_id: customer.id } } },
      );
      if (apiError) throw apiError;
      await queryClient.invalidateQueries();
      onClose?.();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const balance = Number(
    ledger.data?.pages[0]?.customer.balance_paise ?? current?.balance_paise ?? 0,
  );

  const profileAddress =
    [
      current?.address_line1,
      current?.address_line2,
      current?.locality,
      current?.city,
      current?.state,
      current?.pincode,
      current?.country,
    ]
      .filter(Boolean)
      .join(", ") ||
    current?.address ||
    null;

  const summaryRows: Array<{ label: string; value: string | null }> = [
    { label: "Phone", value: current?.phone ?? null },
    { label: "Email", value: current?.email ?? null },
    ...(customerGst
      ? [
          { label: "Legal name", value: current?.legal_name ?? null },
          { label: "Company", value: current?.company_name ?? null },
          {
            label: "GSTIN",
            value: current?.gstin
              ? `${current.gstin}${current.state_code ? ` · ${current.state_code}` : ""}`
              : null,
          },
        ]
      : []),
    ...(customerAddress ? [{ label: "Address", value: profileAddress }] : []),
    {
      label: "Tags",
      value: current?.tags?.length ? current.tags.join(", ") : null,
    },
  ];

  // Charges increase what the customer owes (+), credits decrease it (−).
  // Sign-based classification covers every backend entry type incl. waivers
  // and order credits, which type lists silently dropped.
  const shownEntries = useMemo(() => {
    if (entryFilter === "all") return ledgerEntries;
    return ledgerEntries.filter((entry) =>
      entryFilter === "charges"
        ? Number(entry.signed_amount_paise) > 0
        : Number(entry.signed_amount_paise) < 0,
    );
  }, [ledgerEntries, entryFilter]);

  const stats = customerOrders.data?.stats;

  const addFollowUp = async () => {
    if (!current || !followUpDate) return;
    setFollowUpBusy(true);
    setFollowUpError("");
    try {
      const { error: apiError } = await api.POST("/api/v1/m/{merchant_id}/tasks", {
        params: { path: { merchant_id: merchantId } },
        body: {
          title: `Follow up: ${current.name}`,
          due_date: followUpDate,
          customer_id: current.id,
          priority: "normal",
          repeat_cycle: "none",
        },
      });
      if (apiError) throw apiError;
      setFollowUpOpen(false);
      setFollowUpAdded(true);
      await queryClient.invalidateQueries();
    } catch (err) {
      setFollowUpError(errorMessage(err));
    } finally {
      setFollowUpBusy(false);
    }
  };

  const content = (
      <div className="space-y-3 pb-2">
        {/* Identity header: who this is, what they owe, how to reach them. */}
        <div className="spatial-card rounded-2xl p-3 shadow-e3">
          <div className="flex items-start gap-3">
            <span className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-brand-50 text-[15px] font-semibold text-brand-700">
              {initials(current?.name ?? "?")}
            </span>
            <div className="min-w-0 flex-1">
              {embedded ? (
                <p className="truncate text-[16px] font-semibold">{current?.name}</p>
              ) : null}
              <p className="truncate text-xs text-ink-secondary">
                {current?.phone ?? "No phone"}
                {current?.last_activity_at
                  ? ` · active ${formatDate(current.last_activity_at)}`
                  : ""}
              </p>
              <div className="mt-1 flex flex-wrap gap-1">
                {current?.is_blocked ? (
                  <StatusBadge status="blocked" tone="danger" label="Blocked" />
                ) : null}
                {current?.lifecycle_status && current.lifecycle_status !== "active" ? (
                  <StatusBadge status={current.lifecycle_status} />
                ) : null}
                {(current?.tags ?? []).slice(0, 3).map((tag) => (
                  <span
                    key={tag}
                    className="rounded-full bg-surface-subtle px-1.5 py-0.5 text-[10px] text-ink-muted"
                  >
                    {tag}
                  </span>
                ))}
              </div>
            </div>
            <div className="shrink-0 text-right">
              <p className="text-[11px] font-medium uppercase tracking-wide text-ink-secondary">
                {balance > 0 ? copy.pendingDue : balance < 0 ? copy.advance : "Settled"}
              </p>
              <MoneyAmount
                paise={Math.abs(balance)}
                tone={balance > 0 ? "due" : balance < 0 ? "positive" : "muted"}
                size="hero"
              />
            </div>
          </div>
          {current?.is_blocked &&
          (current.blocked_reason || current.blocked_at) ? (
            <p className="mt-1 text-xs text-danger-700">
              {current.blocked_reason ?? "Blocked"}
              {current.blocked_at
                ? ` · since ${formatDate(current.blocked_at)}`
                : ""}
            </p>
          ) : null}
          {stats && stats.order_count > 0 ? (
            <p className="mt-1.5 text-xs text-ink-muted">
              {stats.order_count} {stats.order_count === 1 ? "order" : "orders"} ·{" "}
              {formatPaise(stats.paid_paise)} paid of {formatPaise(stats.total_value_paise)}
            </p>
          ) : null}
          {current?.phone ? (
            <div className="mt-2">
              <ContactActions phone={current.phone} name={current.name} />
            </div>
          ) : null}
        </div>

        <div className="spatial-tray flex gap-1 rounded-xl p-1">
          {detailTabs.map((entry) => (
            <button
              key={entry.key}
              type="button"
              onClick={() => selectTab(entry.key)}
              className={cn(
                "min-h-9 flex-1 rounded-lg px-2 text-[13px] font-medium transition-colors",
                tab === entry.key
                  ? "bg-surface text-ink-primary shadow-e3"
                  : "text-ink-secondary hover:text-ink-primary",
              )}
            >
              {entry.label}
            </button>
          ))}
        </div>

        {tab === "ledger" ? (
          <>
        {balance > 0 && canCreateTask ? (
          <div className="spatial-card rounded-xl p-3">
            {followUpAdded ? (
              <p className="text-sm text-positive-700">
                Follow-up added to Tasks.
                <Link
                  to="/app/tasks"
                  onClick={onClose}
                  className="ml-1 font-medium underline"
                >
                  View
                </Link>
              </p>
            ) : followUpOpen ? (
              <div className="space-y-2">
                <TextInput
                  label="Follow-up date"
                  type="date"
                  min={shopToday}
                  value={followUpDate}
                  onChange={(event) => setFollowUpDate(event.target.value)}
                />
                <div className="flex gap-2">
                  <Button
                    className="flex-1"
                    loading={followUpBusy}
                    disabled={!followUpDate}
                    onClick={() => void addFollowUp()}
                  >
                    Add follow-up
                  </Button>
                  <Button
                    variant="secondary"
                    disabled={followUpBusy}
                    onClick={() => setFollowUpOpen(false)}
                  >
                    Cancel
                  </Button>
                </div>
                {followUpError ? (
                  <p className="spatial-banner rounded-xl bg-danger-50 border-danger-200 px-3 py-2 text-[13px] text-danger-700">
                    {followUpError}
                  </p>
                ) : null}
              </div>
            ) : (
              <Button
                variant="secondary"
                className="w-full"
                onClick={() => {
                  setFollowUpDate(dateInputFrom(shopToday, 1));
                  setFollowUpError("");
                  setFollowUpOpen(true);
                }}
              >
                Set credit follow-up
              </Button>
            )}
          </div>
        ) : null}

            {!entryOpen ? (
              ledgerKinds.length ? (
                <Button variant="secondary" className="w-full" onClick={() => setEntryOpen(true)}>
                  New entry
                </Button>
              ) : null
            ) : (
            <div className="spatial-card rounded-xl p-3">
              <p className="mb-2 text-[12px] text-ink-muted">
                For money received or given outside an order. Payments against a
                specific order are logged from that order.
              </p>
              <Select
                label="Entry type"
                value={selectedKind?.value ?? ""}
                onChange={(event) => setKind(event.target.value)}
              >
                {ledgerKinds.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </Select>
              {selectedKind ? (
                <p className="mt-1 text-[12px] text-ink-muted">{selectedKind.hint}</p>
              ) : null}
              <div className="mt-2 space-y-2">
                <MoneyInput
                  label="Amount"
                  value={amount}
                  onChange={(event) => setAmount(event.target.value)}
                />
                {selectedKind?.value === "opening_balance" ? (
                  <Segmented
                    label="Balance is"
                    value={openingDirection}
                    onChange={setOpeningDirection}
                    options={[
                      { value: "debit", label: "They owe (+)" },
                      { value: "credit", label: "Advance (−)" },
                    ]}
                  />
                ) : null}
                {selectedKind?.needsMode ? (
                  <>
                    <Select
                      label={
                        selectedKind.value === "refund" ? "Returned via" : "Received via"
                      }
                      value={paymentMode}
                      onChange={(event) => setPaymentMode(event.target.value)}
                    >
                      <option value="cash">Cash</option>
                      <option value="upi">UPI</option>
                      <option value="bank_transfer">Bank transfer</option>
                      <option value="card">Card</option>
                      <option value="other">Other</option>
                    </Select>
                    <TextInput
                      label="Reference / UTR"
                      hint="optional"
                      value={entryReference}
                      onChange={(event) => setEntryReference(event.target.value)}
                    />
                  </>
                ) : null}
                <TextInput
                  label="Note"
                  hint="optional"
                  value={entryNote}
                  onChange={(event) => setEntryNote(event.target.value)}
                />
                <TextInput
                  label="Date"
                  hint="optional — backdate if needed"
                  type="date"
                  value={entryDate}
                  onChange={(event) => setEntryDate(event.target.value)}
                />
                <div className="flex gap-2">
                  <Button
                    className="flex-1"
                    loading={busy}
                    disabled={!selectedKind || rupeesToPaise(amount) <= 0}
                    onClick={() => void post()}
                  >
                    Save entry
                  </Button>
                  <Button
                    variant="secondary"
                    disabled={busy}
                    onClick={() => setEntryOpen(false)}
                  >
                    Cancel
                  </Button>
                </div>
              </div>
            </div>
            )}

            {error ? (
              <p className="spatial-banner rounded-xl bg-danger-50 border-danger-200 px-3 py-2 text-[13px] text-danger-700">{error}</p>
            ) : null}

            <div>
              <div className="mb-1 flex items-center justify-between gap-2">
                <p className="text-[13px] font-medium text-ink-secondary">{copy.statement}</p>
              </div>
              <div className="mb-2 flex gap-1.5">
                {(
                  [
                    { key: "all", label: "All" },
                    { key: "charges", label: "Charges (+)" },
                    { key: "payments", label: "Credits (−)" },
                  ] as const
                ).map((entry) => (
                  <button
                    key={entry.key}
                    type="button"
                    onClick={() => setEntryFilter(entry.key)}
                    className={
                      entryFilter === entry.key
                        ? "spatial-chip min-h-11 rounded-full bg-brand-50 px-3 text-[12px] font-medium text-brand-700 ring-1 ring-brand-200"
                        : "spatial-chip min-h-11 rounded-full border border-border-subtle px-3 text-[12px] text-ink-secondary"
                    }
                  >
                    {entry.label}
                  </button>
                ))}
              </div>
              {ledger.isLoading ? <p className="text-sm text-ink-muted">Loading…</p> : null}
              {!ledger.isLoading && shownEntries.length === 0 ? (
                <p className="text-[13px] text-ink-muted">No entries yet.</p>
              ) : null}
              <ul className="space-y-1">
                {shownEntries.map((entry) => (
                  <li
                    key={String(entry.id)}
                    className="flex items-center justify-between gap-2 rounded-lg border border-border-subtle px-3 py-2"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-[13px] font-medium">
                        {String(entry.entry_type) === "void_reversal"
                          ? "Correction"
                          : titleCase(String(entry.entry_type))}
                      </p>
                      <p className="truncate text-xs text-ink-muted">
                        {formatDateTime(String(entry.occurred_at ?? entry.created_at))}
                        {entry.payment_mode
                          ? ` · ${titleCase(String(entry.payment_mode))}`
                          : ""}
                        {entry.payment_reference
                          ? ` · ${String(entry.payment_reference)}`
                          : ""}
                        {entry.note ? ` · ${String(entry.note)}` : ""}
                      </p>
                      {entry.voided_by_entry_id ? (
                        <StatusBadge status="voided" className="mt-1" />
                      ) : null}
                      {entry.reference_order_id ? (
                        <Link
                          to={`/app/orders?order=${String(entry.reference_order_id)}`}
                          onClick={onClose}
                          className="mt-0.5 inline-block text-xs font-medium text-brand-700 underline"
                        >
                          View order →
                        </Link>
                      ) : null}
                    </div>
                    <div className="shrink-0 text-right">
                      <MoneyAmount paise={Number(entry.signed_amount_paise)} signed size="sm" />
                      {entry.balance_after_paise != null ? (
                        <span className="block text-[11px] text-ink-muted">
                          Balance {formatPaise(Number(entry.balance_after_paise))}
                        </span>
                      ) : null}
                      {!entry.voided_by_entry_id &&
                      !["void_reversal", "merge_transfer"].includes(
                        String(entry.entry_type),
                      ) &&
                      !entry.reference_order_id &&
                      canVoid ? (
                        voidingEntryId === String(entry.id) ? (
                          <span className="mt-1 block w-44 space-y-1">
                            <TextInput
                              aria-label="Why are you cancelling this entry?"
                              placeholder="Why are you cancelling this entry?"
                              value={voidReason}
                              onChange={(event) => setVoidReason(event.target.value)}
                            />
                            <span className="block text-[11px] text-ink-muted">
                              A correction entry will be added to restore the balance.
                            </span>
                            <span className="flex gap-1">
                              <Button
                                variant="danger"
                                className="h-8 min-h-8 flex-1 px-1.5 text-xs"
                                disabled={busy || !voidReason.trim()}
                                onClick={() => void reverse(String(entry.id))}
                              >
                                Cancel entry
                              </Button>
                              <Button
                                variant="ghost"
                                className="h-8 min-h-8 px-1.5 text-xs"
                                disabled={busy}
                                onClick={() => {
                                  setVoidingEntryId(null);
                                  setVoidReason("");
                                }}
                              >
                                Keep entry
                              </Button>
                            </span>
                          </span>
                        ) : (
                          <button
                            type="button"
                            className="mt-0.5 text-xs font-medium text-danger-700 underline"
                            disabled={busy}
                            onClick={() => {
                              setVoidingEntryId(String(entry.id));
                              setVoidReason("");
                            }}
                          >
                            {copy.reverseEntry}
                          </button>
                        )
                      ) : entry.reference_order_id && !entry.voided_by_entry_id ? (
                        <span className="block text-[11px] text-ink-muted">
                          Cancel from the order
                        </span>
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
          </>
        ) : null}

        {tab === "orders" ? (
          <div className="space-y-2">
            {stats ? (
              <div className="grid grid-cols-3 gap-2">
                <div className="spatial-card rounded-xl p-2.5">
                  <p className="text-xs text-ink-secondary">Orders</p>
                  <p className="text-lg font-semibold tabular-nums">{stats.order_count}</p>
                </div>
                <div className="spatial-card rounded-xl p-2.5">
                  <p className="text-xs text-ink-secondary">Order value</p>
                  <p className="text-[13px] font-semibold tabular-nums">
                    {formatPaise(stats.total_value_paise)}
                  </p>
                </div>
                <div className="spatial-card rounded-xl p-2.5">
                  <p className="text-xs text-ink-secondary">Paid</p>
                  <p className="text-[13px] font-semibold tabular-nums">
                    {formatPaise(stats.paid_paise)}
                  </p>
                </div>
              </div>
            ) : null}
            {stats?.last_order_at ? (
              <p className="px-1 text-xs text-ink-muted">
                Last order {formatDate(stats.last_order_at)}
              </p>
            ) : null}
            {customerOrders.isLoading ? (
              <p className="text-sm text-ink-muted">Loading…</p>
            ) : (customerOrders.data?.items ?? []).length === 0 ? (
              <p className="text-[13px] text-ink-muted">No orders or bills yet.</p>
            ) : (
              <>
                <ul className="space-y-2">
                  {(customerOrders.data?.items ?? []).slice(0, 5).map((order) => (
                    <li key={order.id}>
                      <Link
                        to={`/app/orders?order=${order.id}`}
                        onClick={onClose}
                        className="spatial-card flex items-center justify-between gap-2 rounded-xl px-3 py-2.5"
                      >
                        <span className="min-w-0">
                          <span className="block truncate text-[14px] font-medium">
                            {order.order_number}
                          </span>
                          <span className="mt-0.5 flex flex-wrap items-center gap-1.5">
                            <StatusBadge status={order.order_status} />
                            <StatusBadge status={order.payment_status} />
                            <span className="text-xs text-ink-muted">
                              {formatDate(order.created_at)}
                            </span>
                          </span>
                        </span>
                        <span className="shrink-0 text-right">
                          <MoneyAmount paise={order.grand_total_paise} size="sm" />
                          {order.balance_due_paise > 0 &&
                          order.order_status !== "cancelled" ? (
                            <span className="block text-xs font-medium text-danger-700">
                              {formatPaise(order.balance_due_paise)} due
                            </span>
                          ) : null}
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
                <Link
                  to={`/app/orders?customer=${customer?.id}`}
                  onClick={onClose}
                  className="spatial-row flex min-h-11 items-center justify-between rounded-xl border border-border-subtle px-3 text-[14px] font-medium"
                >
                  View all {customerOrders.data?.total} orders &amp; bills
                  <span aria-hidden="true">→</span>
                </Link>
              </>
            )}
          </div>
        ) : null}

        {tab === "notes" ? (
          <div className="spatial-card space-y-2 rounded-xl p-3">
            <TextArea
              label="Customer Note (internal)"
              hint="team only · shown on every order for this customer"
              rows={4}
              placeholder="Prefers UPI. Delivers on Sundays. Asked for a bulk quote."
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
            />
            <Button
              variant="secondary"
              className="w-full"
              loading={busy}
              onClick={() => void saveNotes()}
            >
              Save note
            </Button>
            {error ? (
              <p className="spatial-banner rounded-xl bg-danger-50 border-danger-200 px-3 py-2 text-[13px] text-danger-700">{error}</p>
            ) : null}
          </div>
        ) : null}

        {tab === "profile" ? (
          <div className="space-y-3">
            {!editProfile ? (
              <>
                <div className="spatial-card space-y-2 rounded-xl p-3">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-[13px] font-medium text-ink-secondary">
                      Customer Note (internal)
                    </p>
                    <button
                      type="button"
                      className="text-[13px] font-medium text-brand-700 underline"
                      onClick={() => selectTab("notes")}
                    >
                      {notes.trim() ? "Edit" : "Add"}
                    </button>
                  </div>
                  <p className="line-clamp-3 text-[14px] text-ink-secondary">
                    {notes.trim() || "No internal note yet — preferences, follow-ups, anything the team should know."}
                  </p>
                </div>
                <div className="spatial-card rounded-xl p-3">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <p className="text-[13px] font-medium text-ink-secondary">Details</p>
                    <Button
                      variant="secondary"
                      className="h-8 min-h-8 px-2.5 text-[13px]"
                      onClick={() => setEditProfile(true)}
                    >
                      Edit
                    </Button>
                  </div>
                  <dl className="space-y-2">
                    {summaryRows.map((row) => (
                      <div key={row.label} className="flex gap-3">
                        <dt className="w-20 shrink-0 text-[12px] font-medium uppercase tracking-wide text-ink-muted">
                          {row.label}
                        </dt>
                        <dd className="min-w-0 flex-1 truncate text-[14px]">
                          {row.value ?? <span className="text-ink-muted">—</span>}
                        </dd>
                      </div>
                    ))}
                  </dl>
                </div>
              </>
            ) : (
              <>
            <div className="spatial-card rounded-xl p-3">
              <p className="mb-2 text-[13px] font-medium text-ink-secondary">Details</p>
              <div className="space-y-2">
                <TextInput
                  label="Name"
                  value={profile.name}
                  onChange={(event) =>
                    setProfile((previous) => ({ ...previous, name: event.target.value }))
                  }
                />
                <PhoneInput
                  label="Phone number"
                  hint="optional"
                  value={profile.phone}
                  onChange={(event) =>
                    setProfile((previous) => ({ ...previous, phone: event.target.value }))
                  }
                />
                <TextInput
                  label="Email"
                  hint="optional"
                  type="email"
                  value={profile.email}
                  onChange={(event) =>
                    setProfile((previous) => ({ ...previous, email: event.target.value }))
                  }
                />
                {customerGst ? (
                  <>
                    <TextInput
                      label="Legal name"
                      hint="optional · as registered for GST bills"
                      value={profile.legal_name}
                      onChange={(event) =>
                        setProfile((previous) => ({
                          ...previous,
                          legal_name: event.target.value,
                        }))
                      }
                    />
                    <TextInput
                      label="Company / business name"
                      hint="optional · for GST bills"
                      value={profile.company_name}
                      onChange={(event) =>
                        setProfile((previous) => ({
                          ...previous,
                          company_name: event.target.value,
                        }))
                      }
                    />
                    <div className="grid grid-cols-2 gap-2">
                      <TextInput
                        label="GSTIN"
                        hint="optional"
                        maxLength={15}
                        value={profile.gstin}
                        onChange={(event) =>
                          setProfile((previous) => ({
                            ...previous,
                            gstin: event.target.value.toUpperCase(),
                          }))
                        }
                      />
                      <TextInput
                        label="State code"
                        hint="e.g. 07"
                        maxLength={2}
                        inputMode="numeric"
                        value={profile.state_code}
                        onChange={(event) =>
                          setProfile((previous) => ({
                            ...previous,
                            state_code: event.target.value.replace(/[^0-9]/g, ""),
                          }))
                        }
                      />
                    </div>
                  </>
                ) : null}
                <TextInput
                  label="Tags"
                  hint="comma separated"
                  placeholder="vip, wholesale"
                  value={tags}
                  onChange={(event) => setTags(event.target.value)}
                />
                <div className="flex gap-2">
                  <Button
                    variant="secondary"
                    className="flex-1"
                    loading={busy}
                    disabled={!profile.name.trim()}
                    onClick={() => void saveProfile()}
                  >
                    Save details
                  </Button>
                  <Button
                    variant="ghost"
                    disabled={busy}
                    onClick={() => setEditProfile(false)}
                  >
                    Cancel
                  </Button>
                </div>
              </div>
            </div>

            {customerAddress ? (
              <div className="spatial-card rounded-xl p-3">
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
            ) : null}

              </>
            )}

            <div className="spatial-card rounded-xl p-3">
              <p className="mb-2 text-[13px] font-medium text-ink-secondary">Manage</p>
              {current?.lifecycle_status === "archived" ? (
                <>
                  <div className="flex flex-wrap items-center gap-2">
                    {canWrite ? (
                      <Button variant="secondary" loading={busy} onClick={() => void restore()}>
                        Restore customer
                      </Button>
                    ) : null}
                    {canWrite ? (
                      <ConfirmButton
                        variant="danger"
                        confirmLabel="Tap again to delete permanently"
                        onConfirm={() => void deletePermanently()}
                      >
                        Delete permanently
                      </ConfirmButton>
                    ) : null}
                  </div>
                  <p className="mt-1.5 text-xs text-ink-muted">
                    This customer is archived and hidden from the active list. Restore
                    brings it back. Delete permanently removes it for good - available
                    only when it has no orders or credit history.
                  </p>
                </>
              ) : (
                <>
                  {canBlock && !current?.is_blocked ? (
                    <div className="mb-2">
                      <TextInput
                        label="Block reason"
                        hint="optional"
                        placeholder="e.g. Cheque returned twice"
                        value={blockReason}
                        onChange={(event) => setBlockReason(event.target.value)}
                      />
                    </div>
                  ) : null}
                  <div className="flex flex-wrap items-center gap-2">
                    {canBlock ? (
                      <Button
                        variant="secondary"
                        loading={busy}
                        disabled={!current?.phone}
                        onClick={() => void toggleBlock()}
                      >
                        {current?.is_blocked ? "Unblock customer" : "Block customer"}
                      </Button>
                    ) : null}
                    {canWrite ? (
                      <ConfirmButton
                        variant="danger"
                        confirmLabel="Tap again to archive"
                        onConfirm={() => void archive()}
                      >
                        Archive
                      </ConfirmButton>
                    ) : null}
                  </div>
                  <p className="mt-1.5 text-xs text-ink-muted">
                    Blocking stops new credit charges. Archiving hides the customer from
                    the active list and keeps the history.
                  </p>
                  {!current?.phone ? (
                    <p className="mt-1 text-xs text-attention-700">
                      Add a phone number to block this customer.
                    </p>
                  ) : null}
                </>
              )}
            </div>

            {error ? (
              <p className="spatial-banner rounded-xl bg-danger-50 border-danger-200 px-3 py-2 text-[13px] text-danger-700">{error}</p>
            ) : null}
          </div>
        ) : null}
      </div>
  );

  if (embedded) return content;
  return (
    <AdaptiveSheet
      open={customer !== null}
      onOpenChange={(open) => {
        if (!open) onClose?.();
      }}
      title={current?.name ?? "Customer"}
      description={current?.phone ?? undefined}
    >
      {content}
    </AdaptiveSheet>
  );
}

/**
 * Individual customer page (/app/customers/:id): the former sheet content
 * (Ledger / Orders / Notes / Profile) as a full page with back navigation.
 */
export function CustomerDetailPage() {
  const { merchantId } = useWorkspace();
  const { customerId } = useParams();
  const { data: customer, isLoading } = useCustomerQuery(merchantId, customerId ?? null);

  return (
    <div className="space-y-3">
      <Link
        to="/app/customers"
        className="inline-flex min-h-11 items-center gap-1.5 text-[14px] font-medium text-brand-700"
      >
        <ArrowLeft className="h-4 w-4" /> All customers
      </Link>
      {isLoading ? (
        <p className="py-6 text-center text-sm text-ink-muted">Loading customer…</p>
      ) : !customer ? (
        <div className="spatial-card rounded-2xl p-5 text-center shadow-e3">
          <p className="text-[15px] font-semibold">Customer not found</p>
          <p className="mt-1 text-[13px] text-ink-secondary">
            This customer may have been merged or removed.
          </p>
        </div>
      ) : (
        <CustomerDetail customer={customer} embedded />
      )}
    </div>
  );
}
