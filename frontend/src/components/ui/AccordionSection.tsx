import { ChevronDown } from "lucide-react";
import { useEffect, useState } from "react";
import type { ReactNode } from "react";

import { cn } from "../../lib/utils";

/**
 * Calm "More details" progressive disclosure. Native <details> keeps it
 * accessible and dependency-free.
 */
export function AccordionSection({
  title = "More details",
  hint,
  children,
  defaultOpen = false,
  className,
}: {
  title?: string;
  /** Tiny summary shown next to the title, e.g. "6 prices" or "GST 5%". */
  hint?: string;
  children: ReactNode;
  defaultOpen?: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState(defaultOpen);
  // Callers flip `defaultOpen` on to reveal content they just created (a new
  // option, an add-on editor). Open when that happens, but never force a
  // close: dismissing the content should not collapse the whole section.
  useEffect(() => {
    if (defaultOpen) setOpen(true);
  }, [defaultOpen]);
  return (
    <details
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
      className={cn(
        "spatial-card group rounded-xl",
        className,
      )}
    >
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 rounded-xl px-4 text-[15px] font-medium text-ink-secondary outline-none focus-visible:ring-2 focus-visible:ring-brand-200">
        <span className="flex min-w-0 items-center gap-2">
          <span className="truncate">{title}</span>
          {hint ? (
            <span className="spatial-badge shrink-0 rounded-full bg-surface-subtle px-2 py-0.5 text-ink-muted">
              {hint}
            </span>
          ) : null}
        </span>
        <ChevronDown className="h-4 w-4 shrink-0 transition-transform group-open:rotate-180" />
      </summary>
      <div className="space-y-3 border-t border-border-subtle px-4 py-3" style={{ boxShadow: "inset 0 1px 0 rgb(255 255 255 / 0.7)" }}>{children}</div>
    </details>
  );
}
