import * as Dialog from "@radix-ui/react-dialog";
import { ArrowLeft, X } from "lucide-react";
import type { ReactNode } from "react";

import { sheetFocusCapture } from "../../lib/focusScroll";
import { cn } from "../../lib/utils";
import { useKeyboardViewport } from "../../lib/visualViewport";

export interface AdaptiveSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  /** Optional custom header content; `title` stays as the accessible label. */
  headerContent?: ReactNode;
  headerClassName?: string;
  /** Override the header close/back button size for tighter headers. */
  closeButtonClassName?: string;
  children: ReactNode;
  footer?: ReactNode;
  className?: string;
  /** Which edge the drawer hugs. Defaults to the right (detail sheets). */
  side?: "right" | "left";
  /**
   * Label for the top-right dismiss button (default "Close"). With
   * `closeIcon="back"` it labels the back button, for sheets opened from a
   * hub menu that should return there instead of closing.
   */
  closeLabel?: string;
  closeIcon?: "close" | "back";
  /**
   * When set, the back control runs this instead of closing the sheet. Used
   * by multi-step sheets that return to their own menu.
   */
  onBack?: () => void;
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
  headerContent,
  headerClassName,
  closeButtonClassName,
  children,
  footer,
  className,
  side = "right",
  closeLabel,
  closeIcon = "close",
  onBack,
}: AdaptiveSheetProps) {
  const keyboardFrame = useKeyboardViewport();
  const hasBack = Boolean(onBack) || closeIcon === "back";
  const iconButtonClassName = cn(
    "spatial-icon-key grid h-11 w-11 shrink-0 place-items-center rounded-full text-ink-secondary outline-none focus-visible:ring-2 focus-visible:ring-brand-200",
    closeButtonClassName,
  );
  const backButtonClassName = cn(iconButtonClassName, "text-brand-700");
  const closeContent = hasBack ? (
    <ArrowLeft className="h-5 w-5" />
  ) : (
    <X className="h-5 w-5" />
  );
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="spatial-overlay fixed inset-0 z-40 bg-overlay" />
        <Dialog.Content
          style={
            keyboardFrame
              ? {
                  height: `${keyboardFrame.height}px`,
                  top: `${keyboardFrame.offsetTop}px`,
                  bottom: "auto",
                }
              : undefined
          }
          className={cn(
            "spatial-sheet fixed inset-y-0 z-50 flex w-full flex-col outline-none",
            side === "left"
              ? "spatial-sheet-left left-0 right-auto w-[85vw] max-w-[320px] sm:inset-y-3 sm:left-3 sm:rounded-[var(--radius-sheet)]"
              : "right-0 left-auto sm:inset-y-3 sm:right-3 sm:w-[420px] sm:rounded-[var(--radius-sheet)] md:w-[440px]",
            className,
          )}
        >
          <div
            className={cn(
              "flex items-start justify-between gap-2 px-5 pb-2 pt-[max(1rem,env(safe-area-inset-top))]",
              headerClassName,
            )}
          >
            {hasBack ? (
              onBack ? (
                <button
                  type="button"
                  aria-label={closeLabel ?? "Back"}
                  title={closeLabel ?? "Back"}
                  className={backButtonClassName}
                  onClick={onBack}
                >
                  {closeContent}
                </button>
              ) : (
                <Dialog.Close
                  aria-label={closeLabel ?? "Back"}
                  title={closeLabel ?? "Back"}
                  className={backButtonClassName}
                >
                  {closeContent}
                </Dialog.Close>
              )
            ) : null}
            {headerContent ? (
              <>
                <Dialog.Title className="sr-only">{title}</Dialog.Title>
                {description ? (
                  <Dialog.Description className="sr-only">{description}</Dialog.Description>
                ) : null}
                {headerContent}
              </>
            ) : (
              <div className="min-w-0 flex-1">
                <Dialog.Title className="spatial-title text-base font-semibold text-ink-primary">
                  {title}
                </Dialog.Title>
                {description ? (
                  <Dialog.Description className="mt-0.5 text-[13px] leading-snug text-ink-secondary">
                    {description}
                  </Dialog.Description>
                ) : null}
              </div>
            )}
            {hasBack ? (
              onBack ? (
                <Dialog.Close
                  aria-label="Close"
                  title="Close"
                  className={iconButtonClassName}
                >
                  <X className="h-5 w-5" />
                </Dialog.Close>
              ) : null
            ) : (
              <Dialog.Close
                aria-label={closeLabel ?? "Close"}
                title={closeLabel ?? "Close"}
                className={iconButtonClassName}
              >
                <X className="h-5 w-5" />
              </Dialog.Close>
            )}
          </div>
          <div
            data-sheet-scroll=""
            className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-4 safe-bottom"
            onFocusCapture={(event) => sheetFocusCapture(event.currentTarget, event.target)}
          >
            {children}
          </div>
          {footer ? (
            <div className="spatial-sheet-footer sticky bottom-0 px-5 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
              {footer}
            </div>
          ) : null}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
