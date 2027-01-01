import { useQueryClient } from "@tanstack/react-query";
import { Search, Wallet, X } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";

import { api, errorMessage } from "../../../api/client";
import { useAuth } from "../../../auth/AuthProvider";
import { Button } from "../../../components/ui/Button";
import { ConfirmButton } from "../../../components/ui/ConfirmButton";
import { Segmented, TextInput } from "../../../components/ui/Field";
import { LoadMore } from "../../../components/ui/LoadMore";
import { MoneyAmount } from "../../../components/ui/MoneyAmount";
import { StatusBadge } from "../../../components/ui/StatusBadge";
import { copy } from "../../../lib/copy";
import { formatPaise } from "../../../lib/money";
import { hasPermission, moneyPermissions } from "../../../lib/permissions";
import { formatDate, titleCase } from "../../../lib/utils";
import { useMoneyEntries, useCashflowSummary } from "./queries";
import { SummaryTile } from "./SummaryTile";

type EntryFilter = "all" | "expense" | "other_income";

/**
 * The operational side of Money: cash snapshot and ledger for managers and
 * owners; a plain expense form for staff (who cannot read the ledger).
 */
export function DayToDayTab({
  merchantId,
  onAddExpense,
}: {
  merchantId: string;
  onAddExpense: () => void;
}) {
  const { membership } = useAuth();
  const canCashflow = hasPermission(membership, moneyPermissions.cashflowRead);
  const canLedger = hasPermission(membership, moneyPermissions.ledgerRead);
  const canFinance = hasPermission(membership, moneyPermissions.profitRead);
  const [entryFilter, setEntryFilter] = useState<EntryFilter>("all");
  const [search, setSearch] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");
  const [showVoided, setShowVoided] = useState(false);
  const [voidingId, setVoidingId] = useState<string | null>(null);
  const [voidReason, setVoidReason] = useState("");
  const [voidBusy, setVoidBusy] = useState(false);
  const [voidError, setVoidError] = useState("");
  const queryClient = useQueryClient();

  const cashflow = useCashflowSummary(merchantId, { enabled: canCashflow });
  const entries = useMoneyEntries(merchantId, {
    enabled: canLedger,
    entryType: entryFilter === "all" ? "" : entryFilter,
    search: appliedSearch,
    status: showVoided ? "voided" : "active",
  });

  // The backend asks for the kind-specific manage permission to void.
  const canVoidEntry = (kind: string | undefined) =>
    hasPermission(
      membership,
      kind === "non_operating"
        ? moneyPermissions.nonOperatingManage
        : moneyPermissions.ledgerManage,
    );

  const voidEntry = async (entryId: string) => {
    setVoidBusy(true);
    setVoidError("");
    try {
      const { error: apiError } = await api.POST(
        "/api/v1/m/{merchant_id}/money/entries/{entry_id}/void",
        {
          params: { path: { merchant_id: merchantId, entry_id: entryId } },
          body: { reason: voidReason.trim() },
        },
      );
      if (apiError) throw apiError;
      setVoidingId(null);
      setVoidReason("");
      await queryClient.invalidateQueries();
    } catch (err) {
      setVoidError(errorMessage(err));
    } finally {
      setVoidBusy(false);
    }
  };

  const expenseRows = cashflow.data?.expenses_by_category ?? [];

  return (
    <div className="space-y-3">
      {canCashflow ? (
        <div className="grid grid-cols-3 gap-2">
          <SummaryTile
            label={copy.cashIn}
            paise={cashflow.data?.total_cash_in_paise}
            tone="positive"
          />
          <SummaryTile
            label={copy.cashOut}
            paise={cashflow.data?.total_cash_out_paise}
            tone="due"
          />
          <SummaryTile label="Net" paise={cashflow.data?.net_cashflow_paise} />
        </div>
      ) : null}

      {canCashflow && cashflow.data ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 spatial-inset rounded-xl px-3 py-2 text-[13px] text-ink-secondary">
          <span>
            Khata collected{" "}
            <MoneyAmount paise={cashflow.data.khata_net_collected_paise} tone="positive" size="sm" />
          </span>
          <span>
            Walk-in sales{" "}
            <MoneyAmount paise={cashflow.data.walkin_net_collected_paise} tone="positive" size="sm" />
          </span>
          <span>
            Other income{" "}
            <MoneyAmount paise={cashflow.data.other_income_paise} tone="positive" size="sm" />
          </span>
        </div>
      ) : null}

      {canCashflow && !canFinance && expenseRows.length ? (
        <section className="spatial-card rounded-2xl p-4 shadow-e3">
          <h2 className="mb-2 text-base font-semibold">Where money went</h2>
          <ul className="space-y-1.5">
            {expenseRows.map((row) => (
              <li
                key={`${row.category_name}-${row.accounting_kind}`}
                className="flex justify-between text-[15px]"
              >
                <span className="text-ink-secondary">{row.category_name}</span>
                <MoneyAmount paise={row.amount_paise} />
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {canLedger ? (
        <section>
          <div className="mb-2 flex items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-base font-semibold">
              <Wallet className="h-4 w-4 text-ink-secondary" /> Recent entries
            </h2>
          </div>
          <div className="mb-2 space-y-2">
            <Segmented
              options={[
                { value: "all", label: "All" },
                { value: "expense", label: "Expenses" },
                { value: "other_income", label: "Payment Received" },
              ]}
              value={entryFilter}
              onChange={setEntryFilter}
            />
            <div className="flex justify-end">
              <button
                type="button"
                aria-pressed={showVoided}
                onClick={() => {
                  setShowVoided((current) => !current);
                  setVoidingId(null);
                }}
                className={
                  showVoided
                    ? "spatial-chip min-h-11 rounded-full bg-brand-50 px-3 text-[12px] font-medium text-brand-700 ring-1 ring-brand-200"
                    : "spatial-chip min-h-11 rounded-full border border-border-subtle px-3 text-[12px] font-medium text-ink-secondary"
                }
              >
                Cancelled entries
              </button>
            </div>
            <form
              className="flex items-end gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                setAppliedSearch(search.trim());
              }}
            >
              <div className="min-w-0 flex-1">
                <TextInput
                  aria-label="Search entries"
                  placeholder="Search party, note or bill no."
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                />
              </div>
              {appliedSearch ? (
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="Clear search"
                  onClick={() => {
                    setSearch("");
                    setAppliedSearch("");
                  }}
                >
                  <X className="h-4 w-4" />
                </Button>
              ) : (
                <Button variant="secondary" size="icon" type="submit" aria-label="Search">
                  <Search className="h-4 w-4" />
                </Button>
              )}
            </form>
          </div>

          {entries.isLoading ? <p className="text-sm text-ink-muted">Loading…</p> : null}
          {entries.items.length === 0 && !entries.isLoading && !entries.hasNext ? (
            <p className="text-[15px] text-ink-secondary">
              {showVoided ? "No cancelled entries." : copy.empty.money.body}
            </p>
          ) : null}
          <ul className="space-y-2">
            {entries.items.map((entry) => {
              const isVoided = entry.status === "voided" || showVoided;
              const meta = [
                formatDate(entry.occurred_at),
                titleCase(entry.payment_mode),
                entry.party_name && entry.category_name ? entry.category_name : null,
                entry.bill_ref ? `Bill ${entry.bill_ref}` : null,
              ]
                .filter(Boolean)
                .join(" · ");
              const subMeta = [
                entry.note || null,
                entry.gst_amount_paise
                  ? `GST ${formatPaise(entry.gst_amount_paise)}`
                  : null,
              ]
                .filter(Boolean)
                .join(" · ");
              return (
                <li
                  key={entry.id}
                  className="spatial-card rounded-xl px-3 py-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-[15px]">
                        {entry.party_name ||
                          entry.category_name ||
                          (entry.entry_type === "expense" ? "Expenses" : "Payment Received")}
                        {entry.accounting_kind === "non_operating" ? (
                          <span className="ml-1 text-xs text-ink-muted">(personal)</span>
                        ) : null}
                        {entry.accounting_kind === "inventory_purchase" ? (
                          <span className="ml-1 text-xs text-ink-muted">(stock)</span>
                        ) : null}
                      </p>
                      <p className="text-[13px] text-ink-secondary">{meta}</p>
                      {subMeta ? (
                        <p className="truncate text-xs text-ink-muted">{subMeta}</p>
                      ) : null}
                      {entry.order_id || entry.customer_id ? (
                        <p className="flex flex-wrap items-center gap-x-2 text-xs text-ink-muted">
                          {entry.order_id ? (
                            <Link
                              to={`/app/orders?order=${entry.order_id}`}
                              className="font-medium text-brand-600 underline"
                            >
                              Order {entry.order_number ?? ""}
                              {entry.order_status === "cancelled" ? " (cancelled)" : ""}
                            </Link>
                          ) : null}
                          {entry.customer_id ? (
                            <Link
                              to={`/app/customers/${entry.customer_id}`}
                              className="font-medium text-brand-600 underline"
                            >
                              {entry.customer_name ?? "Customer"}
                            </Link>
                          ) : null}
                        </p>
                      ) : null}
                      {isVoided ? (
                        <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-ink-muted">
                          <StatusBadge status="voided" />
                          {entry.void_reason ? <span>{entry.void_reason}</span> : null}
                        </p>
                      ) : null}
                    </div>
                    <div className="shrink-0 text-right">
                      <span className={isVoided ? "line-through" : undefined}>
                        <MoneyAmount
                          paise={
                            entry.entry_type === "expense"
                              ? -entry.amount_paise
                              : entry.amount_paise
                          }
                          tone={
                            isVoided
                              ? "muted"
                              : entry.entry_type === "expense"
                                ? "due"
                                : "positive"
                          }
                        />
                      </span>
                      {!isVoided && canVoidEntry(entry.accounting_kind) ? (
                        <button
                          type="button"
                          onClick={() => {
                            setVoidingId(entry.id);
                            setVoidReason("");
                            setVoidError("");
                          }}
                          className="block min-h-8 text-xs font-medium text-danger-700 underline"
                        >
                          Cancel entry
                        </button>
                      ) : null}
                    </div>
                  </div>
                  {voidingId === entry.id ? (
                    <div className="mt-2 space-y-2 spatial-inset rounded-xl p-2">
                      <TextInput
                        label="Why are you cancelling this?"
                        placeholder="Enter reason for cancellation"
                        value={voidReason}
                        onChange={(event) => setVoidReason(event.target.value)}
                      />
                      <p className="text-[12px] text-ink-muted">
                        It will stay in your records but will not count in your totals.
                      </p>
                      {voidError ? (
                        <p
                          role="alert"
                          className="spatial-banner rounded-xl bg-danger-50 border-danger-200 px-3 py-2 text-[13px] text-danger-700"
                        >
                          {voidError}
                        </p>
                      ) : null}
                      <div className="flex gap-2">
                        <ConfirmButton
                          variant="danger"
                          className="flex-1"
                          loading={voidBusy}
                          disabled={!voidReason.trim()}
                          confirmLabel="Tap again to cancel"
                          onConfirm={() => void voidEntry(entry.id)}
                        >
                          Cancel entry
                        </ConfirmButton>
                        <Button
                          variant="secondary"
                          disabled={voidBusy}
                          onClick={() => setVoidingId(null)}
                        >
                          Keep it
                        </Button>
                      </div>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
          <LoadMore
            shown={entries.items.length}
            total={entries.total}
            hasNext={Boolean(entries.hasNext)}
            loading={entries.loadingMore}
            onLoadMore={entries.loadMore}
          />
        </section>
      ) : (
        <section className="spatial-card rounded-2xl p-4 shadow-e3">
          <h2 className="text-base font-semibold">Record expense</h2>
          <p className="mt-1 text-[15px] text-ink-secondary">
            Expense entries reach the owner right away. Only owners and managers can see
            the full money ledger.
          </p>
          <Button className="mt-3 w-full" onClick={onAddExpense}>
            Add expense
          </Button>
        </section>
      )}
    </div>
  );
}
