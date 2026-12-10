import { X } from "lucide-react";
import { useEffect } from "react";
import type { ReactNode } from "react";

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
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  children: ReactNode;
  footer?: ReactNode;
  /** `storefront` applies the Material 3 public-shop theme. */
  theme?: "default" | "storefront";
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

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center md:items-center">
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
          "relative flex max-h-[90dvh] w-full flex-col md:max-w-lg",
          storefront
            ? "rounded-t-sf-xl bg-sf-surface-container-lowest text-sf-on-surface shadow-sf-3 md:rounded-sf-xl"
            : "rounded-t-2xl bg-surface shadow-sheet md:rounded-2xl",
        )}
      >
        <div
          className={cn(
            "mx-auto mt-2 h-1.5 w-10 shrink-0 rounded-full md:hidden",
            storefront ? "bg-sf-outline-variant" : "bg-border-strong",
          )}
        />
        <div className="flex items-start justify-between gap-3 px-5 pb-2 pt-3">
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
        <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-4">{children}</div>
        {footer ? (
          <div
            className={cn(
              "border-t px-5 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]",
              storefront
                ? "border-sf-outline-variant bg-sf-surface-container-lowest"
                : "border-border-subtle",
            )}
          >
            {footer}
          </div>
        ) : null}
      </div>
    </div>
  );
}
