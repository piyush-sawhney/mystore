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
  const { shopOpen, toggleShopOpen, busy } = useStoreStatus(merchantId);
  const canToggle = membership?.role === "owner" || membership?.role === "manager";
  if (!canToggle) return null;

  return (
    <div className="space-y-3 p-3">
      <p className="spatial-label">Shop status</p>
      <div className="space-y-2">
        <SwitchRow
          label="Shop is open"
          hint="Off shows a closed notice and stops new orders. Your menu stays visible."
          checked={shopOpen}
          disabled={busy}
          tone="positive"
          onChange={() => void toggleShopOpen()}
        />
      </div>
    </div>
  );
}

