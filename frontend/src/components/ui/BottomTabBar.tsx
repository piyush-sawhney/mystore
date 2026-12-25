import type { ReactNode } from "react";

import { cn } from "../../lib/utils";

/**
 * Shared mobile tab tray for the signed-in workspace and the guest local
 * counter: one floating glass pill with a raised centre orb slot. Each shell
 * keeps its own items and handlers.
 */
export function BottomTabBar({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <nav
      aria-label="Primary"
      className={cn(
        "spatial-tabbar fixed inset-x-3 bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-30 rounded-[26px] md:hidden",
        className,
      )}
    >
      <div className="relative flex h-16 items-stretch justify-around px-2">{children}</div>
    </nav>
  );
}
