import { useAuth } from "../auth/AuthProvider";
import { useStoreStatus } from "../features/workspace/hooks";
import { cn } from "../lib/utils";

/**
 * The quick-settings shop toggles — the single place for open/closed and
 * accepting-orders (owner/manager only; renders nothing otherwise).
 * Closed hides the whole shop page; open-but-not-accepting keeps the page
 * visible and stops new order requests.
 */
export function StoreStatusControls({ merchantId }: { merchantId: string }) {
  const { membership } = useAuth();
  const {
    shopLive,
    acceptingOrders,
    toggleShopLive,
    toggleAcceptingOrders,
    busy,
  } = useStoreStatus(merchantId);
  const canToggle = membership?.role === "owner" || membership?.role === "manager";
  if (!canToggle) return null;

  return (
    <div className="space-y-3 p-3">
      <p className="text-[13px] font-semibold text-ink-primary">Shop status</p>
      <div className="space-y-2">
        <StoreStatusSwitch
          label="Shop is open"
          hint="Off hides your whole shop page."
          checked={shopLive}
          disabled={busy}
          onChange={() => void toggleShopLive()}
        />
        <StoreStatusSwitch
          label="Accepting orders"
          hint={
            shopLive
              ? "Customers can send order requests."
              : "Make the shop open first."
          }
          checked={acceptingOrders}
          disabled={busy || !shopLive}
          onChange={() => void toggleAcceptingOrders()}
        />
      </div>
    </div>
  );
}

function StoreStatusSwitch({
  label,
  hint,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  hint: string;
  checked: boolean;
  disabled: boolean;
  onChange: () => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={onChange}
      className="flex min-h-11 w-full items-center justify-between gap-3 text-left disabled:opacity-60"
    >
      <span>
        <span className="block text-[13px] text-ink-primary">{label}</span>
        <span className="block text-[12px] text-ink-muted">{hint}</span>
      </span>
      <span
        className={cn(
          "relative h-5 w-9 shrink-0 rounded-full transition-colors",
          checked ? "bg-positive-700" : "bg-border-strong",
        )}
      >
        <span
          className={cn(
            "absolute left-0.5 top-0.5 h-4 w-4 rounded-full bg-white transition-transform",
            checked && "translate-x-4",
          )}
        />
      </span>
    </button>
  );
}

