import { ArrowLeft, X } from "lucide-react";
import { useEffect } from "react";
import type { ReactNode } from "react";

import { sheetFocusCapture } from "../../lib/focusScroll";
import { cn } from "../../lib/utils";
import { useKeyboardViewport } from "../../lib/visualViewport";

/**
 * Dependency-free bottom sheet for the public storefront / Digital Parchi.
 * Same visual language as <AdaptiveSheet> (which uses Radix) but with zero
 * Radix bytes on routes that must stay under the 90 KB budget.
 */
export function PublicSheet({
  open,
  onOpenChange,
  title,
  description,
  children,
  footer,
  actions,
  theme = "default",
  mode = "sheet",
  minimalHeader = false,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  children: ReactNode;
  footer?: ReactNode;
  /** Optional icon buttons rendered at the end of the header (share, cart…). */
  actions?: ReactNode;
  /** `storefront` applies the `sf-*` public-shop palette. */
  theme?: "default" | "storefront";
  /** `page` renders the same content full-screen with a back button. */
  mode?: "sheet" | "page";
  /** Show only the leading navigation button and actions (the body owns the title). */
  minimalHeader?: boolean;
}) {
  const keyboardFrame = useKeyboardViewport();
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onOpenChange(false);
    };
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [open, onOpenChange]);

  if (!open) return null;

  const storefront = theme === "storefront";

  if (mode === "page") {
    return (
      <div
        style={
          keyboardFrame
            ? {
                height: `${keyboardFrame.height}px`,
                top: `${keyboardFrame.offsetTop}px`,
                bottom: "auto",
              }
            : undefined
        }
        className="fixed inset-0 z-50 flex flex-col bg-sf-surface text-sf-on-surface"
      >
        <header
          className={cn(
            "shrink-0 bg-sf-surface px-4 pb-2 pt-[max(0.5rem,env(safe-area-inset-top))]",
            !minimalHeader && "border-b border-sf-outline-variant/60",
          )}
        >
          <div className="mx-auto flex w-full max-w-2xl items-center gap-1 md:max-w-3xl">
            <button
              aria-label="Back"
              title="Back"
              onClick={() => onOpenChange(false)}
              className="spatial-icon-key grid h-11 w-11 shrink-0 place-items-center rounded-full text-sf-on-surface-variant"
            >
              <ArrowLeft className="h-5 w-5" />
            </button>
            {minimalHeader ? (
              <div className="min-w-0 flex-1" />
            ) : (
              <div className="min-w-0 flex-1">
                <h2 className="spatial-title truncate font-display text-lg font-semibold">
                  {title}
                </h2>
                {description ? (
                  <p className="truncate text-[12px] text-sf-on-surface-variant">
                    {description}
                  </p>
                ) : null}
              </div>
            )}
            {actions ? (
              <div className="flex shrink-0 items-center gap-1">{actions}</div>
            ) : null}
          </div>
        </header>
        <div
          data-sheet-scroll=""
          className="mx-auto min-h-0 w-full max-w-2xl flex-1 overflow-y-auto px-4 py-4 md:max-w-3xl"
          onFocusCapture={(event) => sheetFocusCapture(event.currentTarget, event.target)}
        >
          {children}
        </div>
        {footer ? (
          <div className="shrink-0 bg-sf-surface px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-[0_-6px_24px_rgb(0_0_0_/0.06)]">
            <div className="mx-auto max-w-2xl md:max-w-3xl">{footer}</div>
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-50">
      <button
        aria-label="Close"
        className={cn("spatial-overlay absolute inset-0", storefront ? "bg-sf-on-surface/40" : "bg-overlay")}
        onClick={() => onOpenChange(false)}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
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
          "spatial-sheet absolute inset-y-0 right-0 flex w-full flex-col sm:inset-y-3 sm:right-3 sm:w-[420px] sm:rounded-[var(--radius-sheet)] md:w-[440px]",
          storefront ? "text-sf-on-surface" : "",
        )}
      >
        <div className="flex items-start justify-between gap-3 px-5 pb-2 pt-[max(1rem,env(safe-area-inset-top))]">
          {minimalHeader ? (
            <div className="min-w-0 flex-1" />
          ) : (
            <div className="min-w-0 flex-1">
              <h2
                className={cn(
                  storefront
                    ? "spatial-title font-display text-xl font-semibold"
                    : "spatial-title text-base font-semibold text-ink-primary",
                )}
              >
                {title}
              </h2>
              {description ? (
                <p
                  className={cn(
                    "mt-0.5 text-[13px]",
                    storefront ? "text-sf-on-surface-variant" : "text-ink-secondary",
                  )}
                >
                  {description}
                </p>
              ) : null}
            </div>
          )}
          {actions ? (
            <div className="flex shrink-0 items-center gap-1">{actions}</div>
          ) : null}
          <button
            aria-label="Close"
            title="Close"
            onClick={() => onOpenChange(false)}
            className={cn(
              "spatial-icon-key grid h-11 w-11 shrink-0 place-items-center rounded-full outline-none focus-visible:ring-2",
              storefront
                ? "text-sf-on-surface-variant focus-visible:ring-sf-primary/40"
                : "text-ink-secondary focus-visible:ring-brand-200",
            )}
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        <div
          data-sheet-scroll=""
          className="min-h-0 flex-1 overflow-y-auto px-5 pb-4"
          onFocusCapture={(event) => sheetFocusCapture(event.currentTarget, event.target)}
        >
          {children}
        </div>
        {footer ? (
          <div
            className={cn(
              "px-5 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]",
              storefront
                ? "bg-sf-surface-container-lowest shadow-[0_-6px_24px_rgb(0_0_0_/0.06)]"
                : "spatial-sheet-footer",
            )}
          >
            {footer}
          </div>
        ) : null}
      </div>
    </div>
  );
}
