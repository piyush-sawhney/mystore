import { Monitor, Moon, Sun, type LucideIcon } from "lucide-react";

import { cn } from "../../lib/utils";
import { useTheme, type ThemePreference } from "../../lib/theme";
import { Segmented } from "./Field";

const OPTIONS: { value: ThemePreference; label: string; icon: LucideIcon }[] = [
  { value: "light", label: "Light", icon: Sun },
  { value: "dark", label: "Dark", icon: Moon },
  { value: "system", label: "System", icon: Monitor },
];

const ORDER: ThemePreference[] = ["light", "dark", "system"];

/**
 * One-tap appearance switcher: cycles Light → Dark → System.
 * 44×44 target, same material as the other header icon keys.
 */
export function ThemeToggleButton({ className }: { className?: string }) {
  const { preference, resolved, setPreference } = useTheme();
  const current = OPTIONS.find((option) => option.value === preference) ?? OPTIONS[2];
  const next =
    OPTIONS.find(
      (option) => option.value === ORDER[(ORDER.indexOf(current.value) + 1) % ORDER.length],
    ) ?? OPTIONS[0];
  const Icon = current.icon;
  const description =
    preference === "system"
      ? `Theme: System (${resolved} now). Switch to ${next.label}`
      : `Theme: ${current.label}. Switch to ${next.label}`;
  return (
    <button
      type="button"
      aria-label={description}
      title={description}
      className={cn(
        "spatial-icon-key grid h-11 w-11 shrink-0 place-items-center rounded-full text-ink-secondary outline-none focus-visible:ring-2 focus-visible:ring-brand-200",
        className,
      )}
      onClick={() => setPreference(next.value)}
    >
      <Icon className="h-5 w-5" strokeWidth={1.75} />
    </button>
  );
}

/** Three-way Light / Dark / System control for Settings and the local menu. */
export function ThemeSegmented() {
  const { preference, resolved, setPreference } = useTheme();
  return (
    <div className="space-y-2">
      <Segmented
        label="Theme"
        options={OPTIONS.map(({ value, label }) => ({ value, label }))}
        value={preference}
        onChange={setPreference}
      />
      <p className="text-[12px] text-ink-muted">
        {preference === "system"
          ? `Matches your device setting (${resolved} right now). Saved on this device only.`
          : `Always ${preference.toLowerCase()} on this device.`}
      </p>
    </div>
  );
}
