import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, TrendingUp, Wallet } from "lucide-react";
import { useState } from "react";
import { useSearchParams } from "react-router-dom";

import { api, errorMessage } from "../../api/client";
import { useAuth } from "../../auth/AuthProvider";
import { AdaptiveSheet } from "../../components/ui/AdaptiveSheet";
import { Button } from "../../components/ui/Button";
import { MoneyInput, Select, TextInput } from "../../components/ui/Field";
import { LoadMore } from "../../components/ui/LoadMore";
import { MoneyAmount } from "../../components/ui/MoneyAmount";
import { PageHeader } from "../../components/ui/PageHeader";
import { copy } from "../../lib/copy";
import { rupeesToPaise } from "../../lib/money";
import { formatDate } from "../../lib/utils";
import { PAGE_SIZE, useCashflow, useWorkspace } from "./hooks";

interface MoneyEntry {
  id: string;
  entry_type: string;
  amount_paise: number;
  payment_mode: string;
  party_name?: string | null;
  category_name?: string | null;
  accounting_kind?: string;
  occurred_at: string;
  status: string;
  note?: string | null;
}

export function MoneyPage() {
  const { merchantId } = useWorkspace();
  const { membership } = useAuth();
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const addOpen = params.get("new") === "1";
  const { data: cashflow } = useCashflow(merchantId);
  const entries = useEntries(merchantId);
  const categories = useCategories(merchantId);
  const profit = useProfit(merchantId, membership?.role === "owner");

  const setAddOpen = (open: boolean) => {
    const next = new URLSearchParams(params);
    if (open) next.set("new", "1");
    else next.delete("new");
    setParams(next, { replace: true });
  };

  const personalRows = cashflow?.expenses_by_category.filter(
    (row) => row.accounting_kind === "non_operating",
  );

  return (
    <div className="space-y-3">
      <PageHeader
        title="Money"
        actions={
          <Button leading={<Plus className="h-4 w-4" />} onClick={() => setAddOpen(true)}>
            Expense
          </Button>
        }
      />

      <div className="grid grid-cols-3 gap-2">
        <SummaryTile label="Cash In" paise={cashflow?.total_cash_in_paise} tone="positive" />
        <SummaryTile label="Cash Out" paise={cashflow?.total_cash_out_paise} tone="due" />
        <SummaryTile label="Net" paise={cashflow?.net_cashflow_paise} />
      </div>

      {profit.data ? (
        <section className="rounded-2xl border border-border-subtle bg-surface p-4 shadow-card">
          <h2 className="mb-2 flex items-center gap-2 text-base font-semibold">
            <TrendingUp className="h-4 w-4 text-positive-700" /> {copy.estProfit} this month
          </h2>
          <div className="flex items-end justify-between">
            <MoneyAmount
              paise={Number(profit.data.estimated_net_profit_paise)}
              tone={Number(profit.data.estimated_net_profit_paise) >= 0 ? "positive" : "due"}
              size="hero"
            />
            <span className="text-[13px] text-ink-secondary">
              {Number(profit.data.cogs_coverage_pct)}% with buying cost
            </span>
          </div>
          <p className="mt-1 text-[13px] text-ink-secondary">
            Sales {Number(profit.data.confirmed_sales_net_paise) / 100} − buying cost{" "}
            {Number(profit.data.cogs_paise) / 100} − expenses{" "}
            {Number(profit.data.operating_expenses_net_paise) / 100}
          </p>
        </section>
      ) : null}

      {(cashflow?.expenses_by_category.length ?? 0) > 0 ? (
        <section className="rounded-2xl border border-border-subtle bg-surface p-4 shadow-card">
          <h2 className="mb-2 text-base font-semibold">Where money went</h2>
          <ul className="space-y-1.5">
            {cashflow?.expenses_by_category.map((row) => (
              <li key={`${row.category_name}-${row.accounting_kind}`} className="flex justify-between text-[15px]">
                <span className="text-ink-secondary">
                  {row.category_name}
                  {row.accounting_kind === "non_operating" ? " (personal)" : ""}
                </span>
                <MoneyAmount paise={row.amount_paise} />
              </li>
            ))}
          </ul>
          {personalRows?.length ? (
            <p className="mt-2 text-xs text-ink-muted">
              Personal withdrawals are shown for clarity and not counted in profit.
            </p>
          ) : null}
        </section>
      ) : null}

      <section>
        <h2 className="mb-2 flex items-center gap-2 text-base font-semibold">
          <Wallet className="h-4 w-4 text-ink-secondary" /> Recent entries
        </h2>
        {entries.isLoading ? <p className="text-sm text-ink-muted">Loading…</p> : null}
        {entries.items.length === 0 && !entries.isLoading && !entries.hasNext ? (
          <p className="text-[15px] text-ink-secondary">{copy.empty.money.body}</p>
        ) : null}
        <ul className="space-y-2">
          {entries.items.map((entry) => (
            <li
              key={entry.id}
              className="flex items-center justify-between gap-2 rounded-xl border border-border-subtle bg-surface px-3 py-2.5 shadow-card"
            >
              <div className="min-w-0">
                <p className="truncate text-[15px]">
                  {entry.party_name || entry.category_name || "Entry"}
                  {entry.accounting_kind === "non_operating" ? (
                    <span className="ml-1 text-xs text-ink-muted">(personal)</span>
                  ) : null}
                </p>
                <p className="text-[13px] text-ink-secondary">
                  {formatDate(entry.occurred_at)} · {entry.payment_mode}
                </p>
              </div>
              <MoneyAmount
                paise={entry.entry_type === "expense" ? -entry.amount_paise : entry.amount_paise}
                tone={entry.entry_type === "expense" ? "due" : "positive"}
              />
            </li>
          ))}
        </ul>
        <LoadMore
          shown={entries.items.length}
          total={entries.total}
          hasNext={Boolean(entries.hasNext)}
          loading={entries.loadingMore}
          onLoadMore={entries.loadMore}
        />
      </section>

      <AddExpenseSheet
        open={addOpen}
        onOpenChange={setAddOpen}
        categories={categories.data ?? []}
        onSaved={() => {
          void queryClient.invalidateQueries();
        }}
      />
    </div>
  );
}

function SummaryTile({
  label,
  paise,
  tone = "default",
}: {
  label: string;
  paise?: number;
  tone?: "default" | "positive" | "due";
}) {
  return (
    <div className="rounded-xl border border-border-subtle bg-surface p-3">
      <p className="text-xs text-ink-secondary">{label}</p>
      <MoneyAmount paise={paise} tone={tone} size="lg" className="mt-0.5 block" />
    </div>
  );
}

function useEntries(merchantId: string) {
  const query = useInfiniteQuery({
    queryKey: ["money-entries", merchantId],
    initialPageParam: 0,
    queryFn: async ({ pageParam }) => {
      const { data, error } = await api.GET("/api/v1/m/{merchant_id}/money/entries", {
        params: {
          path: { merchant_id: merchantId },
          query: { limit: PAGE_SIZE, offset: pageParam },
        },
      });
      if (error) throw error;
      return data as unknown as { items: MoneyEntry[]; total: number };
    },
    getNextPageParam: (_last, pages) => {
      const loaded = pages.reduce((count, page) => count + page.items.length, 0);
      return loaded < (pages[0]?.total ?? 0) ? loaded : undefined;
    },
  });
  const items = (query.data?.pages ?? []).flatMap((page) => page.items);
  return {
    ...query,
    items,
    total: query.data?.pages[0]?.total ?? 0,
    hasNext: query.hasNextPage,
    loadingMore: query.isFetchingNextPage,
    loadMore: () => void query.fetchNextPage(),
  };
}

function useCategories(merchantId: string) {
  return useQuery({
    queryKey: ["money-categories", merchantId],
    queryFn: async () => {
      const { data, error } = await api.GET("/api/v1/m/{merchant_id}/money/categories", {
        params: { path: { merchant_id: merchantId } },
      });
      if (error) throw error;
      return data as unknown as Array<{
        id: string;
        name: string;
        entry_type: string;
        accounting_kind: string;
      }>;
    },
  });
}

function useProfit(merchantId: string, enabled: boolean) {
  return useQuery({
    queryKey: ["profit", merchantId],
    enabled,
    retry: false,
    queryFn: async () => {
      const { data, error } = await api.GET("/api/v1/m/{merchant_id}/money/profit", {
        params: { path: { merchant_id: merchantId } },
      });
      if (error) throw error;
      return data as unknown as Record<string, unknown>;
    },
  });
}

function AddExpenseSheet({
  open,
  onOpenChange,
  categories,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  categories: Array<{ id: string; name: string; entry_type: string }>;
  onSaved: () => void;
}) {
  const { merchantId } = useWorkspace();
  const [entryType, setEntryType] = useState<"expense" | "other_income">("expense");
  const [amount, setAmount] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [paymentMode, setPaymentMode] = useState("cash");
  const [party, setParty] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const options = categories.filter((category) => category.entry_type === entryType);

  const submit = async () => {
    setBusy(true);
    setError("");
    try {
      const { error: apiError } = await api.POST("/api/v1/m/{merchant_id}/money/entries", {
        params: { path: { merchant_id: merchantId } },
        body: {
          entry_type: entryType,
          amount_paise: rupeesToPaise(amount),
          category_id: categoryId || null,
          payment_mode: paymentMode as "cash",
          party_name: party || null,
          note: note || null,
        },
      });
      if (apiError) throw apiError;
      setAmount("");
      setParty("");
      setNote("");
      onOpenChange(false);
      onSaved();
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
      title="Add Expense"
      footer={
        <Button className="w-full" size="lg" loading={busy} onClick={() => void submit()}>
          Save
        </Button>
      }
    >
      <div className="space-y-3">
        <div className="flex gap-1 rounded-xl bg-surface-subtle p-1">
          {(["expense", "other_income"] as const).map((value) => (
            <button
              key={value}
              onClick={() => {
                setEntryType(value);
                setCategoryId("");
              }}
              className={
                entryType === value
                  ? "min-h-9 flex-1 rounded-lg bg-surface text-[13px] font-medium shadow-card"
                  : "min-h-9 flex-1 rounded-lg text-[13px] text-ink-secondary"
              }
            >
              {value === "expense" ? "Money Out" : "Money In"}
            </button>
          ))}
        </div>
        <MoneyInput
          label="Amount"
          autoFocus
          value={amount}
          onChange={(event) => setAmount(event.target.value)}
        />
        <div className="flex flex-wrap gap-1.5">
          {options.slice(0, 6).map((category) => (
            <button
              key={category.id}
              onClick={() => setCategoryId(category.id)}
              className={
                categoryId === category.id
                  ? "min-h-9 rounded-full bg-brand-50 px-3 text-[13px] font-medium text-brand-700 ring-1 ring-brand-200"
                  : "min-h-9 rounded-full border border-border-subtle bg-surface px-3 text-[13px] text-ink-secondary"
              }
            >
              {category.name}
            </button>
          ))}
        </div>
        <Select
          label="Category"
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
          <option value="cash">Cash</option>
          <option value="upi">UPI</option>
          <option value="bank_transfer">Bank transfer</option>
          <option value="card">Card</option>
          <option value="other">Other</option>
        </Select>
        <details className="rounded-xl border border-border-subtle p-3">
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
              label="Note"
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
          </div>
        </details>
        {error ? (
          <p className="rounded-xl bg-danger-50 px-3 py-2 text-[13px] text-danger-700">{error}</p>
        ) : null}
      </div>
    </AdaptiveSheet>
  );
}
