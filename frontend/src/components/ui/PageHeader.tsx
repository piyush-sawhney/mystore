import { ChevronLeft } from "lucide-react";
import type { ReactNode } from "react";
import { useLocation, useNavigate } from "react-router-dom";

/**
 * One predictable header for every workspace screen: optional back arrow,
 * title (+ subtitle) and the screen's primary actions on the right.
 */
export function PageHeader({
  title,
  subtitle,
  back = false,
  backTo,
  actions,
}: {
  title: string;
  subtitle?: string;
  /** Show a back arrow on screens reached from another screen. */
  back?: boolean;
  /** Safe destination when the screen was opened directly (no in-app history). */
  backTo?: string;
  actions?: ReactNode;
}) {
  const navigate = useNavigate();
  const location = useLocation();
  const goBack = () => {
    // A fresh tab / deep link has no previous in-app entry ("default" key).
    if (location.key === "default") navigate(backTo ?? "/app/settings");
    else navigate(-1);
  };
  return (
    <div className="flex items-start justify-between gap-2 pt-2">
      <div className="flex min-w-0 items-center gap-1">
        {back ? (
          <button
            aria-label="Back"
            title="Back"
            onClick={goBack}
            className="-ml-2 grid h-10 w-10 shrink-0 place-items-center rounded-full text-ink-secondary hover:bg-surface-subtle"
          >
            <ChevronLeft className="h-5 w-5" />
          </button>
        ) : null}
        <div className="min-w-0">
          <h1 className="truncate text-xl font-semibold tracking-tight">{title}</h1>
          {subtitle ? (
            <p className="truncate text-[13px] text-ink-secondary">{subtitle}</p>
          ) : null}
        </div>
      </div>
      {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
    </div>
  );
}
