import { ArrowLeft, X } from "lucide-react";
import { useEffect } from "react";
import type { ReactNode } from "react";

import { sheetFocusCapture } from "../../lib/focusScroll";
import { cn } from "../../lib/utils";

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
  theme = "default",
  mode = "sheet",
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  children: ReactNode;
  footer?: ReactNode;
  /** `storefront` applies the Material 3 public-shop theme. */
  theme?: "default" | "storefront";
  /** `page` renders the same content full-screen with a back button. */
  mode?: "sheet" | "page";
}) {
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
      <div className="fixed inset-0 z-50 flex flex-col bg-sf-surface text-sf-on-surface">
        <header className="flex shrink-0 items-center gap-1 border-b border-sf-outline-variant/60 bg-sf-surface px-3 py-2">
          <button
            aria-label="Back"
            title="Back"
            onClick={() => onOpenChange(false)}
            className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-sf-on-surface-variant hover:bg-sf-surface-container-high"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>
          <div className="min-w-0 flex-1">
            <h2 className="truncate font-display text-lg font-semibold tracking-tight">
              {title}
            </h2>
            {description ? (
              <p className="truncate text-[12px] text-sf-on-surface-variant">
                {description}
              </p>
            ) : null}
          </div>
        </header>
        <div
          data-sheet-scroll=""
          className="mx-auto min-h-0 w-full max-w-2xl flex-1 overflow-y-auto px-4 py-4"
          onFocusCapture={(event) => sheetFocusCapture(event.currentTarget, event.target)}
        >
          {children}
        </div>
        {footer ? (
          <div className="shrink-0 bg-sf-surface px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-[0_-6px_24px_rgb(0_0_0_/0.06)]">
            <div className="mx-auto max-w-2xl">{footer}</div>
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-50">
      <button
        aria-label="Close"
        className={cn("absolute inset-0", storefront ? "bg-sf-on-surface/40" : "bg-overlay")}
        onClick={() => onOpenChange(false)}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={cn(
          "absolute inset-y-0 right-0 flex w-full flex-col sm:w-[420px] sm:rounded-l-sf-xl md:w-[440px]",
          storefront
            ? "bg-sf-surface-container-lowest text-sf-on-surface shadow-sf-3"
            : "bg-surface shadow-sheet",
        )}
      >
        <div className="flex items-start justify-between gap-3 px-5 pb-2 pt-4">
          <div>
            <h2
              className={cn(
                storefront
                  ? "font-display text-xl font-semibold tracking-tight"
                  : "text-base font-semibold text-ink-primary",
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
          <button
            aria-label="Close"
            title="Close"
            onClick={() => onOpenChange(false)}
            className={cn(
              "grid h-11 w-11 shrink-0 place-items-center rounded-full",
              storefront
                ? "text-sf-on-surface-variant hover:bg-sf-surface-container-high"
                : "text-ink-secondary hover:bg-surface-subtle",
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
                : "border-t border-border-subtle",
            )}
          >
            {footer}
          </div>
        ) : null}
      </div>
    </div>
  );
}
