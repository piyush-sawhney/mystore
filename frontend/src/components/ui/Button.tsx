import { Loader2 } from "lucide-react";
import type { ButtonHTMLAttributes, ReactNode } from "react";

import { cn } from "../../lib/utils";

type Variant = "primary" | "secondary" | "whatsapp" | "danger" | "ghost" | "attention";
type Size = "md" | "lg" | "icon";

const variants: Record<Variant, string> = {
  primary:
    "bg-brand-600 text-ink-inverse hover:bg-brand-700 active:bg-brand-700 disabled:bg-brand-600/50",
  secondary:
    "bg-surface text-ink-primary border border-border-strong hover:bg-surface-hover active:bg-surface-hover",
  whatsapp: "bg-whatsapp-600 text-white hover:bg-whatsapp-700 active:bg-whatsapp-700",
  danger: "bg-danger-50 text-danger-700 border border-danger-200 hover:bg-danger-200/60",
  attention:
    "bg-attention-50 text-attention-700 border border-attention-200 hover:bg-attention-200/60",
  ghost: "bg-transparent text-ink-secondary hover:bg-surface-subtle active:bg-surface-hover",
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
        "inline-flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-xl font-medium",
        "transition-colors outline-none focus-visible:ring-2 focus-visible:ring-brand-200",
        "disabled:cursor-not-allowed disabled:opacity-60",
        variants[variant],
        sizes[size],
        className,
      )}
      disabled={disabled || loading}
      {...props}
    >
      {loading ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : leading}
      {children}
    </button>
  );
}
