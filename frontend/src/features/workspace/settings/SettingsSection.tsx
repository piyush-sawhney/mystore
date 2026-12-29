import { ChevronDown } from "lucide-react";
import { useState } from "react";
import type { ReactNode } from "react";

import { cn } from "../../../lib/utils";
import { SwitchVisual, type SwitchTone } from "../../../components/ui/Switches";

export function SettingsSection({
  id,
  icon,
  title,
  description,
  hint,
  toggle,
  defaultOpen = false,
  open: controlledOpen,
  onOpenChange,
  children,
}: {
  id?: string;
  icon: ReactNode;
  title: string;
  description?: string;
  hint?: string;
  toggle?: {
    checked: boolean;
    onChange: (value: boolean) => void;
    tone?: SwitchTone;
    offTone?: SwitchTone;
  };
  defaultOpen?: boolean;
  /** Optional controlled expansion (used for `?section=` deep links). */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  children?: ReactNode;
}) {
  const [localOpen, setLocalOpen] = useState(defaultOpen);
  const expanded = toggle ? toggle.checked : (controlledOpen ?? localOpen);
  const toggleOpen = () => {
    if (toggle) toggle.onChange(!toggle.checked);
    else if (controlledOpen === undefined) setLocalOpen((value) => !value);
    else onOpenChange?.(!controlledOpen);
  };
  return (
    <section
      id={id}
      className="overflow-hidden spatial-card rounded-2xl shadow-e3"
    >
      <button
        type="button"
        aria-expanded={expanded}
        onClick={toggleOpen}
        className="flex w-full items-center gap-3 px-4 py-3 text-left outline-none transition-colors active:bg-surface-subtle focus-visible:ring-2 focus-visible:ring-brand-200 focus-visible:ring-inset"
      >
        <span
          className={cn(
            "spatial-icon-tile grid h-9 w-9 shrink-0 place-items-center rounded-xl transition-colors",
            expanded ? "bg-brand-50 text-brand-700" : "bg-surface-subtle text-ink-secondary",
          )}
        >
          {icon}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-semibold leading-tight">{title}</span>
          {description ? (
            <span className="mt-0.5 block text-[12px] leading-snug text-ink-muted">
              {description}
            </span>
          ) : null}
        </span>
        {hint ? (
          <span className="spatial-badge shrink-0 rounded-full bg-surface-subtle px-2 py-0.5 text-ink-muted">
            {hint}
          </span>
        ) : null}
        {toggle ? (
          <SwitchVisual
            checked={toggle.checked}
            tone={toggle.tone}
            offTone={toggle.offTone}
          />
        ) : (
          <ChevronDown
            className={cn(
              "h-4 w-4 shrink-0 text-ink-muted transition-transform",
              expanded && "rotate-180",
            )}
          />
        )}
      </button>
      {expanded && children ? (
        <div className="space-y-3 border-t border-border-subtle px-4 py-4">{children}</div>
      ) : null}
    </section>
  );
}

