import * as Dialog from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "../../lib/utils";

export interface AdaptiveSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  children: ReactNode;
  footer?: ReactNode;
  /** Desktop presentation: centered short modal or calm right drawer. */
  desktop?: "modal" | "drawer";
  className?: string;
}

/**
 * Mobile bottom sheet <-> desktop dialog/drawer.
 * Focus is trapped, Escape closes, and the primary action stays above the
 * mobile keyboard via the sticky footer.
 */
export function AdaptiveSheet({
  open,
  onOpenChange,
  title,
  description,
  children,
  footer,
  desktop = "modal",
  className,
}: AdaptiveSheetProps) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-overlay data-[state=open]:animate-in" />
        <Dialog.Content
          className={cn(
            "fixed z-50 flex flex-col bg-surface shadow-sheet outline-none",
            // Mobile: bottom sheet.
            "inset-x-0 bottom-0 max-h-[90dvh] rounded-t-2xl",
            // Desktop: modal or drawer.
            desktop === "drawer"
              ? "md:inset-y-0 md:right-0 md:left-auto md:w-[440px] md:max-h-none md:rounded-none md:rounded-l-2xl"
              : "md:inset-x-auto md:top-1/2 md:bottom-auto md:left-1/2 md:w-full md:max-w-lg md:-translate-x-1/2 md:-translate-y-1/2 md:rounded-2xl",
            className,
          )}
        >
          <div className="mx-auto mt-2 h-1.5 w-10 shrink-0 rounded-full bg-border-strong md:hidden" />
          <div className="flex items-start justify-between gap-3 px-5 pb-2 pt-3">
            <div>
              <Dialog.Title className="text-base font-semibold text-ink-primary">
                {title}
              </Dialog.Title>
              {description ? (
                <Dialog.Description className="mt-0.5 text-[13px] text-ink-secondary">
                  {description}
                </Dialog.Description>
              ) : null}
            </div>
            <Dialog.Close
              aria-label="Close"
              className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-ink-secondary hover:bg-surface-subtle"
            >
              <X className="h-5 w-5" />
            </Dialog.Close>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-4 safe-bottom">
            {children}
          </div>
          {footer ? (
            <div className="sticky bottom-0 border-t border-border-subtle bg-surface px-5 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
              {footer}
            </div>
          ) : null}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
