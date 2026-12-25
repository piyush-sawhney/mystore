import * as Dialog from "@radix-ui/react-dialog";
import { ArrowLeft, X } from "lucide-react";
import type { ReactNode } from "react";

import { sheetFocusCapture } from "../../lib/focusScroll";
import { cn } from "../../lib/utils";

export interface AdaptiveSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  children: ReactNode;
  footer?: ReactNode;
  className?: string;
  /** Which edge the drawer hugs. Defaults to the right (detail sheets). */
  side?: "right" | "left";
  /**
   * Label for the top-right dismiss button (default "Close"). With
   * `closeIcon="back"` it renders as a labelled back button, for sheets
   * opened from a hub menu that should return there instead of closing.
   */
  closeLabel?: string;
  closeIcon?: "close" | "back";
}

/**
 * The app's only overlay: a right-side sidebar at every screen size.
 * On a phone it fills the width and slides in like a page; on desktop it is a
 * calm right drawer. Focus is trapped, Escape closes, and the primary action
 * stays above the mobile keyboard via the sticky footer.
 */
export function AdaptiveSheet({
  open,
  onOpenChange,
  title,
  description,
  children,
  footer,
  className,
  side = "right",
  closeLabel,
  closeIcon = "close",
}: AdaptiveSheetProps) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-overlay data-[state=open]:animate-in" />
        <Dialog.Content
          className={cn(
            "fixed inset-y-0 z-50 flex w-full flex-col bg-surface shadow-sheet outline-none",
            side === "left"
              ? "left-0 right-auto w-[85vw] max-w-[320px] sm:rounded-r-2xl"
              : "right-0 left-auto sm:w-[420px] sm:rounded-l-2xl md:w-[440px]",
            className,
          )}
        >
          <div className="flex items-start justify-between gap-3 px-5 pb-2 pt-4">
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
              aria-label={closeLabel ?? "Close"}
              title={closeLabel ?? "Close"}
              className={
                closeIcon === "back"
                  ? "flex min-h-11 shrink-0 items-center gap-1 rounded-full px-2.5 text-[13px] font-medium text-brand-700 hover:bg-surface-subtle"
                  : "grid h-11 w-11 shrink-0 place-items-center rounded-full text-ink-secondary hover:bg-surface-subtle"
              }
            >
              {closeIcon === "back" ? (
                <>
                  <ArrowLeft className="h-4 w-4" />
                  {closeLabel ?? "Back"}
                </>
              ) : (
                <X className="h-5 w-5" />
              )}
            </Dialog.Close>
          </div>
          <div
            data-sheet-scroll=""
            className="min-h-0 flex-1 overflow-y-auto px-5 pb-4 safe-bottom"
            onFocusCapture={(event) => sheetFocusCapture(event.currentTarget, event.target)}
          >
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
