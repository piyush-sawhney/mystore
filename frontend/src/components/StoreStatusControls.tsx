import { useAuth } from "../auth/AuthProvider";
import { useStoreStatus } from "../features/workspace/hooks";
import { Segmented } from "./ui/Field";
import { StatusLight } from "./ui/StatusLight";

/**
 * The quick-settings shop toggle — the single place for open/closed
 * (owner/manager only; renders nothing otherwise). Open shops take new
 * storefront orders; closed shops stay browsable with a closed notice.
 */
export function StoreStatusControls({ merchantId }: { merchantId: string }) {
  const { membership } = useAuth();
  const { shopOpen, toggleShopOpen, busy, error } = useStoreStatus(merchantId);
  const canToggle = membership?.role === "owner" || membership?.role === "manager";
  if (!canToggle) return null;

  const statusLabel = shopOpen ? "Shop open" : "Shop closed";
  return (
    <div className="space-y-1.5">
      <div className="spatial-card rounded-2xl px-3 py-3">
        <div className="flex items-center gap-3">
          <StatusLight
            tone={shopOpen ? "positive" : "danger"}
            label={statusLabel}
            pulse={!shopOpen}
            className="h-4 w-4"
          />
          <div className="min-w-0 flex-1">
            <p className="text-[15px] font-medium text-ink-primary">{statusLabel}</p>
            <p className="mt-0.5 text-[12px] leading-snug text-ink-muted">
              {shopOpen ? "Taking new orders" : "Not taking orders"}
            </p>
          </div>
          <Segmented
            size="compact"
            ariaLabel="Shop open"
            className="shrink-0"
            options={[
              { value: "off", label: "Off", tone: "danger" },
              { value: "on", label: "On", tone: "positive" },
            ]}
            value={shopOpen ? "on" : "off"}
            onChange={(value) => {
              if ((value === "on") !== shopOpen) void toggleShopOpen();
            }}
            disabled={busy}
          />
        </div>
      </div>
      {error ? (
        <p role="alert" className="px-3 text-[12px] text-danger-700">
          {error}
        </p>
      ) : null}
    </div>
  );
}
