import { CalendarDays, Check, Eye, EyeOff, Loader2, Search, X } from "lucide-react";
import { Fragment, isValidElement, useEffect, useId, useMemo, useRef, useState } from "react";
import type {
  ChangeEvent,
  InputHTMLAttributes,
  KeyboardEvent,
  ReactNode,
  TextareaHTMLAttributes,
} from "react";

import { formatRupeeInput } from "../../lib/money";
import { canonicalPhone, nationalPhone } from "../../lib/phone";
import { cn, formatDmy } from "../../lib/utils";

const control =
  "spatial-field w-full px-3 text-[15px] outline-none disabled:cursor-not-allowed";

export function Label({
  children,
  htmlFor,
  hint,
  required,
}: {
  children: ReactNode;
  htmlFor?: string;
  hint?: string;
  required?: boolean;
}) {
  return (
    <div className="mb-1 flex items-baseline justify-between gap-2">
      <label htmlFor={htmlFor} className="spatial-label">
        {children}
        {required ? (
          <span className="ml-0.5 font-semibold text-danger-700" title="Required">
            *
          </span>
        ) : null}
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
  required,
  ...props
}: InputHTMLAttributes<HTMLInputElement> & { label?: string; hint?: string }) {
  const inputId = id ?? props.name;
  return (
    <div>
      {label ? (
        <Label htmlFor={inputId} hint={hint} required={required}>
          {label}
        </Label>
      ) : null}
      <input id={inputId} required={required} className={cn(control, "h-11", className)} {...props} />
    </div>
  );
}

/**
 * Date input that keeps the native picker but always displays Indian
 * DD/MM/YYYY format, regardless of the browser's locale.
 */
export function DateInput({
  label,
  hint,
  id,
  className,
  required,
  value,
  onChange,
  ...props
}: Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "value" | "onChange"> & {
  label?: string;
  hint?: string;
  value: string;
  onChange: (event: ChangeEvent<HTMLInputElement>) => void;
}) {
  const inputId = id ?? props.name;
  const display =
    value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? formatDmy(value) : "";
  return (
    <div>
      {label ? (
        <Label htmlFor={inputId} hint={hint} required={required}>
          {label}
        </Label>
      ) : null}
      <div className="relative">
        <input
          id={inputId}
          type="date"
          lang="en-IN"
          required={required}
          value={value}
          onChange={onChange}
          onClick={(event) => {
            try {
              event.currentTarget.showPicker?.();
            } catch {
              /* Native picker unavailable; keyboard input still works. */
            }
          }}
          className="peer absolute inset-0 z-10 h-full w-full cursor-pointer opacity-0"
          {...props}
        />
        <div
          aria-hidden="true"
          className={cn(
            control,
            "flex min-w-0 h-11 items-center justify-between gap-2 peer-focus-visible:ring-2 peer-focus-visible:ring-brand-200",
            !display && "text-ink-muted",
            className,
          )}
        >
          <span className="min-w-0 flex-1 truncate whitespace-nowrap tabular-nums">
            {display || "DD/MM/YYYY"}
          </span>
          <CalendarDays className="h-4 w-4 shrink-0 text-ink-muted" />
        </div>
      </div>
    </div>
  );
}

/**
 * Phone input with a fixed +91 country-code prefix. Shows only the national
 * number (stored +91… values are stripped for display) and emits the
 * canonical +91… value once a full national number is typed; partial input
 * is emitted as bare national digits so typing/backspacing feels natural.
 * The backend also normalizes, so either form is accepted on submit.
 */
export function PhoneInput({
  label,
  hint,
  id,
  className,
  required,
  value,
  onChange,
  placeholder,
  ...props
}: InputHTMLAttributes<HTMLInputElement> & { label?: string; hint?: string }) {
  const inputId = id ?? props.name;
  return (
    <div>
      {label ? (
        <Label htmlFor={inputId} hint={hint} required={required}>
          {label}
        </Label>
      ) : null}
      <div className="relative">
        <span
          aria-hidden="true"
          className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[15px] font-medium text-ink-secondary"
        >
          +91
        </span>
        <input
          id={inputId}
          required={required}
          type="tel"
          inputMode="tel"
          autoComplete="tel-national"
          placeholder={placeholder ?? "Enter mobile number"}
          className={cn(control, "h-11 pl-12", className)}
          value={nationalPhone(String(value ?? ""))}
          onChange={(event) => {
            const national = nationalPhone(event.target.value);
            const next = national.length >= 10 ? canonicalPhone(national) : national;
            onChange?.({
              ...event,
              target: { ...event.target, value: next },
            } as ChangeEvent<HTMLInputElement>);
          }}
          {...props}
        />
      </div>
    </div>
  );
}

export function MoneyInput({
  label,
  hint,
  id,
  className,
  required,
  formatIndian = false,
  onChange,
  ...props
}: InputHTMLAttributes<HTMLInputElement> & {
  label?: string;
  hint?: string;
  /** Group whole rupees Indian-style while typing ("125000" -> "1,25,000"). */
  formatIndian?: boolean;
}) {
  const inputId = id ?? props.name;
  const handleChange = (event: ChangeEvent<HTMLInputElement>) => {
    if (formatIndian) {
      const input = event.target;
      const raw = input.value;
      const caret = input.selectionStart ?? raw.length;
      const significantBefore = raw.slice(0, caret).replace(/[^\d.]/g, "").length;
      const formatted = formatRupeeInput(raw);
      input.value = formatted;
      if (document.activeElement === input) {
        let position = 0;
        let seen = 0;
        while (position < formatted.length && seen < significantBefore) {
          if (/[\d.]/.test(formatted[position] ?? "")) seen += 1;
          position += 1;
        }
        requestAnimationFrame(() => {
          if (document.activeElement === input) input.setSelectionRange(position, position);
        });
      }
    }
    onChange?.(event);
  };
  return (
    <div>
      {label ? (
        <Label htmlFor={inputId} hint={hint} required={required}>
          {label}
        </Label>
      ) : null}
      <div className="relative">
        <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-lg text-ink-secondary">
          ₹
        </span>
        <input
          id={inputId}
          required={required}
          inputMode="decimal"
          className={cn(control, "h-12 pl-8 text-lg font-semibold tabular-nums", className)}
          {...props}
          onChange={handleChange}
        />
      </div>
    </div>
  );
}

export function PasswordInput({
  label,
  hint,
  id,
  className,
  required,
  ...props
}: InputHTMLAttributes<HTMLInputElement> & { label?: string; hint?: string }) {
  const [visible, setVisible] = useState(false);
  const inputId = id ?? props.name;
  return (
    <div>
      {label ? (
        <Label htmlFor={inputId} hint={hint} required={required}>
          {label}
        </Label>
      ) : null}
      <div className="relative">
        <input
          id={inputId}
          required={required}
          type={visible ? "text" : "password"}
          className={cn(control, "h-11 pr-12", className)}
          {...props}
        />
        <button
          type="button"
          aria-label={visible ? "Hide password" : "Show password"}
          aria-pressed={visible}
          onClick={() => setVisible((value) => !value)}
          className="spatial-icon-key absolute right-1 top-1/2 grid h-9 w-9 -translate-y-1/2 place-items-center rounded-lg text-ink-muted hover:text-ink-primary"
        >
          {visible ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
        </button>
      </div>
    </div>
  );
}

export function TextArea({
  label,
  hint,
  id,
  className,
  required,
  ...props
}: TextareaHTMLAttributes<HTMLTextAreaElement> & { label?: string; hint?: string }) {
  const inputId = id ?? props.name;
  return (
    <div>
      {label ? (
        <Label htmlFor={inputId} hint={hint} required={required}>
          {label}
        </Label>
      ) : null}
      <textarea id={inputId} required={required} className={cn(control, "min-h-20 py-2", className)} {...props} />
    </div>
  );
}

interface ParsedOption {
  value: string;
  label: string;
  disabled?: boolean;
}

function flattenText(node: ReactNode): string {
  if (node == null || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(flattenText).join("");
  if (isValidElement(node)) {
    return flattenText((node.props as { children?: ReactNode }).children);
  }
  return "";
}

/** Read the <option> children so existing call sites keep their markup. */
function collectOptions(children: ReactNode): ParsedOption[] {
  const options: ParsedOption[] = [];
  const walk = (node: ReactNode) => {
    if (node == null || typeof node === "boolean") return;
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    if (!isValidElement(node)) return;
    if (node.type === "option") {
      const props = node.props as {
        value?: string | number;
        disabled?: boolean;
        children?: ReactNode;
      };
      options.push({
        value: String(props.value ?? ""),
        label: flattenText(props.children) || String(props.value ?? ""),
        disabled: props.disabled,
      });
      return;
    }
    if (node.type === Fragment) {
      walk((node.props as { children?: ReactNode }).children);
    }
  };
  walk(children);
  return options;
}

export interface SelectChangeEvent {
  target: { value: string };
}

/**
 * Searchable dropdown. Looks and behaves like a select, but typing filters the
 * options - long item, category and role lists stay usable on a phone.
 */
export function Select({
  label,
  hint,
  id,
  className,
  value = "",
  onChange,
  children,
  disabled,
  required,
  placeholder = "Type to search…",
  ...props
}: Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange" | "children"> & {
  label?: string;
  hint?: string;
  value?: string;
  onChange?: (event: SelectChangeEvent) => void;
  children?: ReactNode;
}) {
  const inputId = id ?? props.name;
  const listId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const options = useMemo(() => collectOptions(children), [children]);
  const selected = options.find((option) => option.value === value);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [highlight, setHighlight] = useState(0);

  // The label itself is not a filter: focusing shows everything, typing narrows.
  const effectiveQuery = open && selected && query === selected.label ? "" : query;
  const needle = effectiveQuery.trim().toLowerCase();
  const filtered = needle
    ? options.filter((option) => option.label.toLowerCase().includes(needle))
    : options;

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: MouseEvent | TouchEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false);
        setQuery("");
      }
    };
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("touchstart", onPointer);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("touchstart", onPointer);
    };
  }, [open]);

  const openList = () => {
    if (disabled) return;
    setOpen(true);
    setQuery(selected?.label ?? "");
    setHighlight(Math.max(0, options.findIndex((option) => option.value === value)));
  };

  const choose = (option: ParsedOption) => {
    if (option.disabled) return;
    onChange?.({ target: { value: option.value } });
    setOpen(false);
    setQuery("");
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (!open) {
      if (event.key === "ArrowDown" || event.key === "Enter") {
        event.preventDefault();
        openList();
      }
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setHighlight((current) => Math.min(current + 1, filtered.length - 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setHighlight((current) => Math.max(current - 1, 0));
    } else if (event.key === "Enter") {
      event.preventDefault();
      const option = filtered[highlight];
      if (option) choose(option);
    } else if (event.key === "Escape") {
      event.preventDefault();
      setOpen(false);
      setQuery("");
    }
  };

  return (
    <div ref={rootRef}>
      {label ? (
        <Label htmlFor={inputId} hint={hint} required={required}>
          {label}
        </Label>
      ) : null}
      <input
        {...props}
        id={inputId}
        required={required}
        aria-required={required || undefined}
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        autoComplete="off"
        disabled={disabled}
        value={open ? query : (selected?.label ?? "")}
        placeholder={open ? placeholder : (selected ? undefined : placeholder)}
        onFocus={(event) => {
          openList();
          event.target.select();
        }}
        onClick={() => {
          if (!open) openList();
        }}
        onChange={(event) => {
          setOpen(true);
          setQuery(event.target.value);
          setHighlight(0);
        }}
        onKeyDown={onKeyDown}
        className={cn(control, "h-11", className)}
      />
      {open ? (
        <ul
          id={listId}
          role="listbox"
          className="spatial-menu mt-1 max-h-56 overflow-y-auto rounded-xl py-1"
        >
          {filtered.length === 0 ? (
            <li className="px-3 py-2 text-[13px] text-ink-muted">No matches</li>
          ) : (
            filtered.map((option, index) => (
              <li key={`${option.value}-${index}`}>
                <button
                  type="button"
                  role="option"
                  aria-selected={option.value === value}
                  disabled={option.disabled}
                  onMouseEnter={() => setHighlight(index)}
                  onClick={() => choose(option)}
                  data-highlighted={index === highlight || undefined}
                  className={cn(
                    "spatial-option flex w-full items-center gap-1.5 px-3 py-2 text-left text-[14px] disabled:opacity-40",
                    option.value === value ? "font-medium text-brand-700" : "text-ink-primary",
                  )}
                >
                  <span className="min-w-0 flex-1 truncate">{option.label}</span>
                  {option.value === value ? (
                    <Check className="h-3.5 w-3.5 shrink-0" />
                  ) : null}
                </button>
              </li>
            ))
          )}
        </ul>
      ) : null}
    </div>
  );
}

export type SegmentedTone = "brand" | "positive" | "danger" | "attention";

const segmentedTone: Record<SegmentedTone, string> = {
  brand: "bg-brand-50 text-brand-700 ring-brand-200",
  positive: "bg-positive-50 text-positive-700 ring-positive-200",
  danger: "bg-danger-50 text-danger-700 ring-danger-200",
  attention: "bg-attention-50 text-attention-700 ring-attention-200",
};

export function Segmented<T extends string>({
  options,
  value,
  onChange,
  label,
  ariaLabel,
  disabled = false,
  size = "md",
  fullWidth = false,
  className,
}: {
  options: { value: T; label: string; tone?: SegmentedTone }[];
  value: T;
  onChange: (value: T) => void;
  label?: string;
  ariaLabel?: string;
  disabled?: boolean;
  /** `compact` fits inline beside a row label; `md` is the full-width tray. */
  size?: "md" | "compact";
  /** Stretch the compact tray and its options across the available width. */
  fullWidth?: boolean;
  className?: string;
}) {
  const compact = size === "compact";
  return (
    <div
      className={cn(
        compact && !fullWidth && "inline-block",
        fullWidth && "w-full",
        className,
      )}
    >
      {label ? <Label>{label}</Label> : null}
      <div
        role="group"
        aria-label={ariaLabel ?? label}
        className={cn(
          "spatial-tray flex gap-1 rounded-xl p-1",
          compact && "gap-0.5 rounded-xl p-0.5",
          compact && !fullWidth && "inline-flex",
          disabled && "opacity-50",
        )}
      >
        {options.map((option) => {
          const selected = value === option.value;
          return (
            <button
              key={option.value}
              type="button"
              disabled={disabled}
              aria-pressed={selected}
              onClick={() => onChange(option.value)}
              data-active={selected || undefined}
              className={cn(
                "spatial-segment rounded-lg font-medium",
                compact
                  ? "min-h-9 px-2.5 text-[12px]"
                  : "min-h-11 flex-1 px-3 text-[13px]",
                fullWidth && "flex-1",
                selected
                  ? option.tone
                    ? cn("shadow-e3 ring-1", segmentedTone[option.tone])
                    : undefined
                  : "text-ink-secondary hover:text-ink-primary",
              )}
            >
              {option.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}


export function SearchInput({
  label,
  hint,
  id,
  className,
  value,
  onChange,
  onClear,
  loading = false,
  ...props
}: InputHTMLAttributes<HTMLInputElement> & {
  label?: string;
  hint?: string;
  onClear?: () => void;
  loading?: boolean;
}) {
  const inputId = id ?? props.name;
  const hasValue = String(value ?? "").length > 0;
  return (
    <div>
      {label ? (
        <Label htmlFor={inputId} hint={hint}>
          {label}
        </Label>
      ) : null}
      <div className="relative">
        {loading ? (
          <Loader2
            aria-hidden
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-ink-muted"
          />
        ) : (
          <Search
            aria-hidden
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted"
          />
        )}
        <input
          id={inputId}
          type="search"
          aria-busy={loading || undefined}
          value={value}
          onChange={onChange}
          className={cn(control, "h-11 pl-9", hasValue && "pr-11", className)}
          {...props}
        />
        {hasValue && onClear ? (
          <button
            type="button"
            aria-label="Clear search"
            title="Clear search"
            onClick={onClear}
            className="spatial-icon-key absolute right-1 top-1/2 grid h-9 w-9 -translate-y-1/2 place-items-center rounded-lg text-ink-muted hover:text-ink-primary"
          >
            <X className="h-4 w-4" />
          </button>
        ) : null}
      </div>
    </div>
  );
}
