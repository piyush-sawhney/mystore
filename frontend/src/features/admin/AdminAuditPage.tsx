import { Download, RefreshCw } from "lucide-react";
import { useDeferredValue, useState } from "react";
import { useSearchParams } from "react-router-dom";

import { errorMessage } from "../../api/client";
import { Button } from "../../components/ui/Button";
import { EmptyStateCard } from "../../components/ui/EmptyStateCard";
import { LoadMore } from "../../components/ui/LoadMore";
import { PageHeader } from "../../components/ui/PageHeader";
import { Select, TextInput } from "../../components/ui/Field";
import { AuditEntryCard, AUDIT_ACTION_OPTIONS } from "./AuditEntry";
import { AdminError, AdminSpinner, fromDateInput } from "./adminUi";
import { MerchantPicker } from "./MerchantPicker";
import {
  downloadAdminCsv,
  useAdminAdmins,
  useAdminAudit,
} from "./queries";

/** Who changed what: every admin write on the platform, newest first. */
export function AdminAuditPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [merchantId, setMerchantId] = useState(
    () => searchParams.get("merchant_id") ?? "",
  );
  const [action, setAction] = useState(() => searchParams.get("action") ?? "");
  const [actorUserId, setActorUserId] = useState(
    () => searchParams.get("actor_user_id") ?? "",
  );
  const [sinceDate, setSinceDate] = useState(() => searchParams.get("since") ?? "");
  const [untilDate, setUntilDate] = useState(() => searchParams.get("until") ?? "");
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);

  const deferredMerchantId = useDeferredValue(merchantId.trim());
  const admins = useAdminAdmins();

  const since = sinceDate ? fromDateInput(sinceDate) : null;
  const until = untilDate ? fromDateInput(untilDate, true) : null;

  const {
    data,
    error,
    isLoading,
    isFetchingNextPage,
    hasNextPage,
    fetchNextPage,
    refetch,
  } = useAdminAudit({
    merchantId: deferredMerchantId,
    action,
    actorUserId,
    since: since ?? "",
    until: until ?? "",
  });

  const items = data?.pages.flatMap((page) => page.items) ?? [];
  const total = data?.pages[0]?.total ?? 0;
  const hasFilters = Boolean(
    deferredMerchantId || action || actorUserId || sinceDate || untilDate,
  );

  const clearFilters = () => {
    setMerchantId("");
    setAction("");
    setActorUserId("");
    setSinceDate("");
    setUntilDate("");
    setSearchParams({}, { replace: true });
  };

  const exportCsv = async () => {
    setExporting(true);
    setExportError(null);
    try {
      await downloadAdminCsv(
        "/api/v1/admin/audit/export.csv",
        {
          merchant_id: deferredMerchantId || undefined,
          action: action || undefined,
          actor_user_id: actorUserId || undefined,
          since: since || undefined,
          until: until || undefined,
        },
        "mystore-admin-audit.csv",
      );
    } catch (err) {
      setExportError(errorMessage(err));
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="space-y-3">
      <PageHeader
        title="Audit"
        subtitle={`${total} admin actions${hasFilters ? " (filtered)" : ""}`}
        actions={
          <div className="flex items-center gap-2">
            <Button variant="secondary" loading={exporting} onClick={() => void exportCsv()}>
              <Download className="h-4 w-4" />
              Export CSV
            </Button>
            <Button variant="secondary" onClick={() => void refetch()}>
              <RefreshCw className="h-4 w-4" />
              Refresh
            </Button>
          </div>
        }
      />

      <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-5">
        <MerchantPicker merchantId={merchantId} onChange={setMerchantId} />
        <Select
          value={action}
          onChange={(event) => setAction(event.target.value)}
          aria-label="Filter by action"
        >
          <option value="">All actions</option>
          {AUDIT_ACTION_OPTIONS.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </Select>
        <Select
          value={actorUserId}
          onChange={(event) => setActorUserId(event.target.value)}
          aria-label="Filter by admin"
        >
          <option value="">All admins</option>
          {(admins.data ?? []).map((admin) => (
            <option key={admin.id} value={admin.id}>
              {admin.email ?? admin.id.slice(0, 8)}
              {admin.is_you ? " (you)" : ""}
            </option>
          ))}
        </Select>
        <TextInput
          type="date"
          aria-label="From date"
          value={sinceDate}
          onChange={(event) => setSinceDate(event.target.value)}
        />
        <TextInput
          type="date"
          aria-label="To date"
          value={untilDate}
          onChange={(event) => setUntilDate(event.target.value)}
        />
      </div>

      {hasFilters ? (
        <div>
          <Button variant="ghost" onClick={clearFilters}>
            Clear filters
          </Button>
        </div>
      ) : null}

      {exportError ? (
        <p role="alert" className="text-[13px] text-danger-700">
          {exportError}
        </p>
      ) : null}

      {isLoading ? (
        <AdminSpinner />
      ) : error ? (
        <AdminError error={error} onRetry={() => void refetch()} />
      ) : items.length === 0 ? (
        <EmptyStateCard
          title={hasFilters ? "No matching admin actions" : "No admin actions yet"}
          body={
            hasFilters
              ? "Try wider dates or clear the filters."
              : "Entitlement changes, plan changes, payments and plan actions will appear here."
          }
          action={
            hasFilters ? (
              <Button variant="secondary" onClick={clearFilters}>
                Clear filters
              </Button>
            ) : undefined
          }
        />
      ) : (
        <>
          <ul className="space-y-2">
            {items.map((entry) => (
              <AuditEntryCard key={entry.id} entry={entry} />
            ))}
          </ul>
          <LoadMore
            shown={items.length}
            total={total}
            hasNext={Boolean(hasNextPage)}
            loading={isFetchingNextPage}
            onLoadMore={() => void fetchNextPage()}
          />
        </>
      )}
    </div>
  );
}
