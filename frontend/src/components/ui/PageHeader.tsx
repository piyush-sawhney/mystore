import { ChevronLeft } from "lucide-react";
import type { ReactNode } from "react";
import { useLocation, useNavigate } from "react-router-dom";

import { IconButton } from "./Button";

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
  balanced = false,
}: {
  title: string;
  subtitle?: string;
  /** Show a back arrow on screens reached from another screen. */
  back?: boolean;
  /** Safe destination when the screen was opened directly (no in-app history). */
  backTo?: string;
  actions?: ReactNode;
  /** Split the header evenly between the title and actions, vertically centred. */
  balanced?: boolean;
}) {
  const navigate = useNavigate();
  const location = useLocation();
  const goBack = () => {
    // A fresh tab / deep link has no previous in-app entry ("default" key).
    if (location.key === "default") navigate(backTo ?? "/app/settings");
    else navigate(-1);
  };
  return (
    <div
      className={
        balanced
          ? "flex items-center gap-2 pt-2"
          : "flex items-start justify-between gap-2 pt-2"
      }
    >
      <div
        className={
          balanced
            ? "flex min-h-11 min-w-0 flex-1 items-center gap-1"
            : "flex min-w-0 items-center gap-1"
        }
      >
        {back ? (
          <IconButton label="Back" onClick={goBack} className="-ml-1 rounded-full">
            <ChevronLeft className="h-5 w-5" />
          </IconButton>
        ) : null}
        <div className="min-w-0">
          <h1 className="spatial-title truncate text-xl font-semibold text-ink-primary">{title}</h1>
          {subtitle ? (
            <p className="truncate text-[13px] text-ink-secondary">{subtitle}</p>
          ) : null}
        </div>
      </div>
      {actions ? (
        <div
          className={
            balanced
              ? "flex min-h-11 min-w-0 flex-1 flex-wrap items-center justify-end gap-2"
              : "flex shrink-0 items-center gap-2"
          }
        >
          {actions}
        </div>
      ) : null}
    </div>
  );
}
