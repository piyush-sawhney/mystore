import type { ReactNode } from "react";

import { cn } from "../../lib/utils";

/** One calm card, one sentence, one direct CTA. No giant illustrations. */
export function EmptyStateCard({
  title,
  body,
  action,
  icon,
  className,
}: {
  title: string;
  body: string;
  action?: ReactNode;
  icon?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "rounded-2xl border border-border-subtle bg-surface p-6 text-center shadow-card",
        className,
      )}
    >
      {icon ? <div className="mb-3 flex justify-center text-ink-muted">{icon}</div> : null}
      <p className="text-base font-semibold text-ink-primary">{title}</p>
      <p className="mx-auto mt-1 max-w-sm text-[15px] text-ink-secondary">{body}</p>
      {action ? <div className="mt-4 flex justify-center">{action}</div> : null}
    </div>
  );
}
