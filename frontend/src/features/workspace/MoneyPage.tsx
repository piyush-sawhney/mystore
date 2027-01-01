import { ArrowDownToLine, Plus, Tags } from "lucide-react";
import { useState } from "react";
import { setParam, useWorkspaceParams } from "../../lib/workspaceParams";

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
import { CategoriesSheet } from "./money/CategoryManager";
import { DayToDayTab } from "./money/DayToDayTab";
import { FinanceTab } from "./money/FinanceTab";
import { MoneyEntrySheet } from "./money/MoneyEntrySheet";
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
  const { params, update } = useWorkspaceParams();
  const categories = useMoneyCategories(merchantId);
  const [categoriesOpen, setCategoriesOpen] = useState(false);

  const canUseFinance = hasPermission(membership, moneyPermissions.profitRead);
  const canAdd = canRecordMoney(membership);
  const canAddIncome = hasPermission(membership, moneyPermissions.ledgerManage);
  const canManageCategories =
    hasPermission(membership, moneyPermissions.ledgerManage) ||
    hasPermission(membership, moneyPermissions.nonOperatingManage);
  const addOpen = params.get("new") === "1";
  const moneyInOpen = params.get("new") === "in";
  const tab: MoneyTab =
    params.get("tab") === "finance" && canUseFinance ? "finance" : "day-to-day";

  const updateParam = (key: string, value: string | null) =>
    update((next) => setParam(next, key, value));

  return (
    <div className="space-y-3">
      <PageHeader
        title="Money"
        actions={
          canManageCategories ? (
            <Button
              variant="secondary"
              className="px-3 text-[13px]"
              leading={<Tags className="h-4 w-4" />}
              onClick={() => setCategoriesOpen(true)}
            >
              Categories
            </Button>
          ) : undefined
        }
      />

      {canAdd || canAddIncome ? (
        <div className="flex gap-2">
          {canAddIncome ? (
            <Button
              variant="secondary"
              className="min-w-0 flex-1"
              leading={<ArrowDownToLine className="h-4 w-4" />}
              onClick={() => updateParam("new", "in")}
            >
              Payment Received
            </Button>
          ) : null}
          {canAdd ? (
            <Button
              className="min-w-0 flex-1"
              leading={<Plus className="h-4 w-4" />}
              onClick={() => updateParam("new", "1")}
            >
              Expenses
            </Button>
          ) : null}
        </div>
      ) : null}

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
        <MoneyEntrySheet
          mode="expense"
          open={addOpen}
          onOpenChange={(open) => updateParam("new", open ? "1" : null)}
          categories={categories.data ?? []}
        />
      ) : null}
      {canAddIncome ? (
        <MoneyEntrySheet
          mode="other_income"
          open={moneyInOpen}
          onOpenChange={(open) => updateParam("new", open ? "in" : null)}
          categories={categories.data ?? []}
        />
      ) : null}
      {canManageCategories ? (
        <CategoriesSheet
          open={categoriesOpen}
          onOpenChange={setCategoriesOpen}
          merchantId={merchantId}
        />
      ) : null}
    </div>
  );
}
