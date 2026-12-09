import { ChevronDown } from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "../../lib/utils";

/**
 * Calm "More details" progressive disclosure. Native <details> keeps it
 * accessible and dependency-free.
 */
export function AccordionSection({
  title = "More details",
  children,
  defaultOpen = false,
  className,
}: {
  title?: string;
  children: ReactNode;
  defaultOpen?: boolean;
  className?: string;
}) {
  return (
    <details
      open={defaultOpen}
      className={cn(
        "group rounded-xl border border-border-subtle bg-surface",
        className,
      )}
    >
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 px-4 text-[15px] font-medium text-ink-secondary">
        {title}
        <ChevronDown className="h-4 w-4 transition-transform group-open:rotate-180" />
      </summary>
      <div className="space-y-3 border-t border-border-subtle px-4 py-3">{children}</div>
    </details>
  );
}
