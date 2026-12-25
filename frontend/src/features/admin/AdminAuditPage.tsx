import { useDeferredValue, useState } from "react";
import { useSearchParams } from "react-router-dom";

import { EmptyStateCard } from "../../components/ui/EmptyStateCard";
import { LoadMore } from "../../components/ui/LoadMore";
import { PageHeader } from "../../components/ui/PageHeader";
import { Select } from "../../components/ui/Field";
import { AuditEntryCard } from "./AuditEntry";
import { AdminSecurityCard } from "./AdminSecurityCard";
import { AdminError, AdminSpinner } from "./adminUi";
import { MerchantPicker } from "./MerchantPicker";
import { useAdminAudit } from "./queries";

/** Who changed what: every admin write on the platform, newest first. */
export function AdminAuditPage() {
  const [searchParams] = useSearchParams();
  const [merchantId, setMerchantId] = useState(
    () => searchParams.get("merchant_id") ?? "",
  );
  const [action, setAction] = useState("");
  const deferredMerchantId = useDeferredValue(merchantId.trim());

  const {
    data,
    error,
    isLoading,
    isFetchingNextPage,
    hasNextPage,
    fetchNextPage,
    refetch,
  } = useAdminAudit({ merchantId: deferredMerchantId, action });

  const items = data?.pages.flatMap((page) => page.items) ?? [];
  const total = data?.pages[0]?.total ?? 0;

  return (
    <div className="space-y-3">
      <PageHeader title="Audit" subtitle={`${total} admin actions`} />

      <AdminSecurityCard />

      <div className="grid gap-2 sm:grid-cols-2">
        <MerchantPicker merchantId={merchantId} onChange={setMerchantId} />
        <Select
          value={action}
          onChange={(event) => setAction(event.target.value)}
          aria-label="Filter by action"
        >
          <option value="">All actions</option>
          <option value="update_entitlements">Update entitlements</option>
          <option value="manual_payment">Manual payment</option>
          <option value="extend_subscription">Extend subscription</option>
          <option value="set_extra_seats">Set extra seats</option>
          <option value="set_storage_packs">Set storage packs</option>
          <option value="set_merchant_status">Set shop status</option>
        </Select>
      </div>

      {isLoading ? (
        <AdminSpinner />
      ) : error ? (
        <AdminError error={error} onRetry={() => void refetch()} />
      ) : items.length === 0 ? (
        <EmptyStateCard
          title="No admin actions yet"
          body="Entitlement changes, payments and plan actions will appear here."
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
