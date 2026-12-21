import { Search, Wallet, X } from "lucide-react";
import { useState } from "react";

import { useAuth } from "../../../auth/AuthProvider";
import { Button } from "../../../components/ui/Button";
import { Segmented, TextInput } from "../../../components/ui/Field";
import { LoadMore } from "../../../components/ui/LoadMore";
import { MoneyAmount } from "../../../components/ui/MoneyAmount";
import { copy } from "../../../lib/copy";
import { hasPermission, moneyPermissions } from "../../../lib/permissions";
import { formatDate } from "../../../lib/utils";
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

  const cashflow = useCashflowSummary(merchantId, { enabled: canCashflow });
  const entries = useMoneyEntries(merchantId, {
    enabled: canLedger,
    entryType: entryFilter === "all" ? "" : entryFilter,
    search: appliedSearch,
  });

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

      {canCashflow && !canFinance && expenseRows.length ? (
        <section className="rounded-2xl border border-border-subtle bg-surface p-4 shadow-card">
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
                { value: "expense", label: "Money out" },
                { value: "other_income", label: "Money in" },
              ]}
              value={entryFilter}
              onChange={setEntryFilter}
            />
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
      ) : (
        <section className="rounded-2xl border border-border-subtle bg-surface p-4 shadow-card">
          <h2 className="text-base font-semibold">Record what you spend</h2>
          <p className="mt-1 text-[15px] text-ink-secondary">
            Expenses you add reach the owner right away. Only owners and managers can see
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
