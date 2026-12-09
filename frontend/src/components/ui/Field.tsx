import type {
  InputHTMLAttributes,
  ReactNode,
  SelectHTMLAttributes,
  TextareaHTMLAttributes,
} from "react";

import { cn } from "../../lib/utils";

const control =
  "w-full rounded-xl border border-border-strong bg-surface px-3 text-[15px] text-ink-primary " +
  "placeholder:text-ink-muted outline-none focus:border-brand-600 focus:ring-2 focus:ring-brand-200 " +
  "disabled:cursor-not-allowed disabled:bg-surface-subtle";

export function Label({
  children,
  htmlFor,
  hint,
}: {
  children: ReactNode;
  htmlFor?: string;
  hint?: string;
}) {
  return (
    <div className="mb-1 flex items-baseline justify-between gap-2">
      <label htmlFor={htmlFor} className="text-[13px] font-medium text-ink-secondary">
        {children}
      </label>
      {hint ? <span className="text-xs text-ink-muted">{hint}</span> : null}
    </div>
  );
}

export function TextInput({
  label,
  hint,
  id,
  className,
  ...props
}: InputHTMLAttributes<HTMLInputElement> & { label?: string; hint?: string }) {
  const inputId = id ?? props.name;
  return (
    <div>
      {label ? (
        <Label htmlFor={inputId} hint={hint}>
          {label}
        </Label>
      ) : null}
      <input id={inputId} className={cn(control, "h-11", className)} {...props} />
    </div>
  );
}

export function MoneyInput({
  label,
  id,
  className,
  ...props
}: InputHTMLAttributes<HTMLInputElement> & { label?: string }) {
  const inputId = id ?? props.name;
  return (
    <div>
      {label ? <Label htmlFor={inputId}>{label}</Label> : null}
      <div className="relative">
        <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-lg text-ink-secondary">
          ₹
        </span>
        <input
          id={inputId}
          inputMode="decimal"
          className={cn(control, "h-12 pl-8 text-lg font-semibold tabular-nums", className)}
          {...props}
        />
      </div>
    </div>
  );
}

export function TextArea({
  label,
  hint,
  id,
  className,
  ...props
}: TextareaHTMLAttributes<HTMLTextAreaElement> & { label?: string; hint?: string }) {
  const inputId = id ?? props.name;
  return (
    <div>
      {label ? (
        <Label htmlFor={inputId} hint={hint}>
          {label}
        </Label>
      ) : null}
      <textarea id={inputId} className={cn(control, "min-h-20 py-2", className)} {...props} />
    </div>
  );
}

export function Select({
  label,
  hint,
  id,
  className,
  children,
  ...props
}: SelectHTMLAttributes<HTMLSelectElement> & { label?: string; hint?: string }) {
  const inputId = id ?? props.name;
  return (
    <div>
      {label ? (
        <Label htmlFor={inputId} hint={hint}>
          {label}
        </Label>
      ) : null}
      <select id={inputId} className={cn(control, "h-11", className)} {...props}>
        {children}
      </select>
    </div>
  );
}

export function Segmented<T extends string>({
  options,
  value,
  onChange,
  label,
}: {
  options: { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  label?: string;
}) {
  return (
    <div>
      {label ? <Label>{label}</Label> : null}
      <div className="flex gap-1 rounded-xl bg-surface-subtle p-1">
        {options.map((option) => (
          <button
            key={option.value}
            type="button"
            onClick={() => onChange(option.value)}
            className={cn(
              "min-h-9 flex-1 rounded-lg px-3 text-[13px] font-medium transition-colors",
              value === option.value
                ? "bg-surface text-ink-primary shadow-card"
                : "text-ink-secondary hover:text-ink-primary",
            )}
          >
            {option.label}
          </button>
        ))}
      </div>
    </div>
  );
}
