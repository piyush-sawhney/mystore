import { X } from "lucide-react";
import { useEffect } from "react";
import type { ReactNode } from "react";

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
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  children: ReactNode;
  footer?: ReactNode;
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

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center md:items-center">
      <button
        aria-label="Close"
        className="absolute inset-0 bg-overlay"
        onClick={() => onOpenChange(false)}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="relative flex max-h-[90dvh] w-full flex-col rounded-t-2xl bg-surface shadow-sheet md:max-w-lg md:rounded-2xl"
      >
        <div className="mx-auto mt-2 h-1.5 w-10 shrink-0 rounded-full bg-border-strong md:hidden" />
        <div className="flex items-start justify-between gap-3 px-5 pb-2 pt-3">
          <div>
            <h2 className="text-base font-semibold text-ink-primary">{title}</h2>
            {description ? (
              <p className="mt-0.5 text-[13px] text-ink-secondary">{description}</p>
            ) : null}
          </div>
          <button
            aria-label="Close"
            onClick={() => onOpenChange(false)}
            className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-ink-secondary hover:bg-surface-subtle"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-4">{children}</div>
        {footer ? (
          <div className="border-t border-border-subtle px-5 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
            {footer}
          </div>
        ) : null}
      </div>
    </div>
  );
}
