import { Plus } from "lucide-react";
import { useSearchParams } from "react-router-dom";

import { useAuth } from "../../auth/AuthProvider";
import { Button } from "../../components/ui/Button";
import { Segmented } from "../../components/ui/Field";
import { PageHeader } from "../../components/ui/PageHeader";
import {
  canRecordMoney,
  hasPermission,
  moneyPermissions,
} from "../../lib/permissions";
import { useWorkspace } from "./hooks";
import { AddExpenseSheet } from "./money/AddExpenseSheet";
import { DayToDayTab } from "./money/DayToDayTab";
import { FinanceTab } from "./money/FinanceTab";
import { useMoneyCategories } from "./money/queries";

type MoneyTab = "day-to-day" | "finance";

/**
 * One Money screen, two audiences:
 * - Day-to-day: expense entry for staff, cashflow and ledger for managers.
 * - Finance: owner-only profit, GST, categories and billing.
 * The tab is URL state so deep links keep working; the server still enforces
 * every permission behind it.
 */
export function MoneyPage() {
  const { merchantId } = useWorkspace();
  const { membership } = useAuth();
  const [params, setParams] = useSearchParams();
  const categories = useMoneyCategories(merchantId);

  const canUseFinance = hasPermission(membership, moneyPermissions.profitRead);
  const canAdd = canRecordMoney(membership);
  const canAddIncome = hasPermission(membership, moneyPermissions.ledgerManage);
  const addOpen = params.get("new") === "1";
  const tab: MoneyTab =
    params.get("tab") === "finance" && canUseFinance ? "finance" : "day-to-day";

  const updateParam = (key: string, value: string | null) => {
    const next = new URLSearchParams(params);
    if (value === null) next.delete(key);
    else next.set(key, value);
    setParams(next, { replace: true });
  };

  return (
    <div className="space-y-3">
      <PageHeader
        title="Money"
        actions={
          canAdd ? (
            <Button
              leading={<Plus className="h-4 w-4" />}
              onClick={() => updateParam("new", "1")}
            >
              Expense
            </Button>
          ) : undefined
        }
      />

      {canUseFinance ? (
        <Segmented
          options={[
            { value: "day-to-day", label: "Day-to-day" },
            { value: "finance", label: "Finance" },
          ]}
          value={tab}
          onChange={(value) => updateParam("tab", value === "finance" ? "finance" : null)}
        />
      ) : null}

      {tab === "finance" ? (
        <FinanceTab merchantId={merchantId} />
      ) : (
        <DayToDayTab
          merchantId={merchantId}
          onAddExpense={() => updateParam("new", "1")}
        />
      )}

      {canAdd ? (
        <AddExpenseSheet
          open={addOpen}
          onOpenChange={(open) => updateParam("new", open ? "1" : null)}
          categories={categories.data ?? []}
          canAddIncome={canAddIncome}
        />
      ) : null}
    </div>
  );
}
