import type { ReactNode } from "react";

/**
 * Section heading with an optional summary pill, matching the accordion hints.
 * Keeps every sidebar (order, item, customer) on the same rhythm.
 */
export function SectionTitle({
  children,
  hint,
}: {
  children: ReactNode;
  hint?: string;
}) {
  return (
    <div className="flex min-w-0 items-baseline justify-between gap-2">
      <p className="spatial-label">{children}</p>
      {hint ? (
        <span className="spatial-badge shrink-0 rounded-full bg-surface-subtle px-2 py-0.5 text-ink-muted">
          {hint}
        </span>
      ) : null}
    </div>
  );
}
