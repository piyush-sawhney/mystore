import type { HTMLAttributes, ReactNode } from "react";

import { cn } from "../../lib/utils";

/** Floating glass card: soft gradient, hairline edge and layered elevation. */
export function Card({
  className,
  children,
  ...props
}: HTMLAttributes<HTMLElement> & { children: ReactNode }) {
  return (
    <section className={cn("spatial-card p-4", className)} {...props}>
      {children}
    </section>
  );
}

/** Icon tile used at the head of settings and list rows. */
export function IconTile({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  return (
    <span
      aria-hidden
      className={cn(
        "spatial-icon-tile grid h-9 w-9 shrink-0 place-items-center rounded-xl text-ink-secondary",
        className,
      )}
    >
      {children}
    </span>
  );
}
