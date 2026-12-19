import { ChevronLeft } from "lucide-react";
import type { ReactNode } from "react";
import { useNavigate } from "react-router-dom";

/**
 * One predictable header for every workspace screen: optional back arrow,
 * title (+ subtitle) and the screen's primary actions on the right.
 */
export function PageHeader({
  title,
  subtitle,
  back = false,
  actions,
}: {
  title: string;
  subtitle?: string;
  /** Show a back arrow on screens reached from another screen. */
  back?: boolean;
  actions?: ReactNode;
}) {
  const navigate = useNavigate();
  return (
    <div className="flex items-start justify-between gap-2 pt-2">
      <div className="flex min-w-0 items-center gap-1">
        {back ? (
          <button
            aria-label="Back"
            title="Back"
            onClick={() => navigate(-1)}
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
