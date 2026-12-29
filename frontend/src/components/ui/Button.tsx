import { Loader2 } from "lucide-react";
import type { ButtonHTMLAttributes, ReactNode } from "react";

import { cn } from "../../lib/utils";

type Variant =
  | "primary"
  | "secondary"
  | "positive"
  | "whatsapp"
  | "danger"
  | "ghost"
  | "attention";
type Size = "md" | "lg" | "icon";

const variants: Record<Variant, string> = {
  primary: "spatial-key spatial-key-primary disabled:opacity-60",
  secondary: "spatial-key spatial-key-secondary disabled:opacity-60",
  positive: "spatial-key spatial-key-positive disabled:opacity-60",
  whatsapp: "spatial-key spatial-key-whatsapp disabled:opacity-60",
  danger: "spatial-key spatial-key-danger disabled:opacity-60",
  attention: "spatial-key spatial-key-attention disabled:opacity-60",
  ghost: "spatial-key spatial-key-ghost text-ink-secondary hover:bg-surface-subtle active:bg-surface-hover disabled:opacity-60",
};

const sizes: Record<Size, string> = {
  md: "h-11 px-4 text-[15px]",
  lg: "h-12 px-5 text-base",
  icon: "h-11 w-11",
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
  loading?: boolean;
  leading?: ReactNode;
}

export function Button({
  variant = "primary",
  size = "md",
  loading = false,
  leading,
  className,
  children,
  disabled,
  type = "button",
  ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      className={cn(
        "inline-flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-xl font-medium tracking-[0.01em]",
        "outline-none focus-visible:ring-2 focus-visible:ring-brand-200 focus-visible:ring-offset-1 focus-visible:ring-offset-canvas",
        "disabled:cursor-not-allowed",
        variants[variant],
        sizes[size],
        className,
      )}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...props}
    >
      {loading ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : leading}
      {children}
    </button>
  );
}

/** 44×44 floating glass key for headers, toolbars and list rows. */
export function IconButton({
  label,
  className,
  children,
  disabled,
  type = "button",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button
      type={type}
      aria-label={label}
      title={label}
      className={cn(
        "spatial-icon-key inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-ink-secondary outline-none",
        "focus-visible:ring-2 focus-visible:ring-brand-200 focus-visible:ring-offset-1 focus-visible:ring-offset-canvas",
        "disabled:cursor-not-allowed disabled:opacity-50",
        className,
      )}
      disabled={disabled}
      {...props}
    >
      {children}
    </button>
  );
}
