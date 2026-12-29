import { useAuth } from "../auth/AuthProvider";
import { useStoreStatus } from "../features/workspace/hooks";
import { SwitchRow } from "./ui/Switches";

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

  return (
    <div className="space-y-1.5">
      <div className="spatial-card rounded-2xl px-3">
        <SwitchRow
          label="Shop open"
          hint={
            shopOpen
              ? "Taking new orders"
              : "Closed — customers see a notice, no new orders"
          }
          checked={shopOpen}
          disabled={busy}
          tone="positive"
          offTone="danger"
          onChange={() => void toggleShopOpen()}
        />
      </div>
      {error ? (
        <p role="alert" className="px-3 text-[12px] text-danger-700">
          {error}
        </p>
      ) : null}
    </div>
  );
}
