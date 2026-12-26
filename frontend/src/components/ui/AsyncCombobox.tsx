import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { cn } from "../../lib/utils";
import { TextInput } from "./Field";

export interface ComboboxOption<T = unknown> {
  id: string;
  primary: string;
  secondary?: string;
  data?: T;
}

/**
 * The one async autocomplete pattern: type to search the server, pick from
 * a short list (keyboard ↑/↓/Enter supported), change/clear after picking.
 * Fixed short lists stay on <Select>; anything fetched goes through here so
 * search behaviour (loading, empty state, keyboard) is identical everywhere.
 */
export function AsyncCombobox<T = unknown>({
  label,
  hint = "optional",
  placeholder,
  value,
  onChange,
  load,
  cacheKey,
  emptyText = "No matches",
  minChars = 1,
  autoFocus = false,
}: {
  label?: string;
  hint?: string;
  placeholder?: string;
  value: ComboboxOption<T> | null;
  onChange: (option: ComboboxOption<T> | null) => void;
  load: (search: string) => Promise<Array<ComboboxOption<T>>>;
  cacheKey: string;
  emptyText?: string;
  minChars?: number;
  autoFocus?: boolean;
}) {
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);

  const query = useQuery({
    queryKey: ["async-combobox", cacheKey, search],
    enabled: open && search.trim().length >= minChars,
    queryFn: () => load(search.trim()),
    staleTime: 30_000,
  });
  const results = query.data ?? [];

  useEffect(() => {
    setActiveIndex(0);
  }, [results.length, search]);

  const pick = (option: ComboboxOption<T>) => {
    onChange(option);
    setSearch("");
    setOpen(false);
  };

  if (value) {
    return (
      <div className="spatial-banner flex items-center justify-between gap-2 rounded-xl bg-brand-50 border-brand-200 px-3 py-2 text-[13px] text-brand-700">
        <span className="min-w-0 truncate">
          {value.primary}
          {value.secondary ? ` · ${value.secondary}` : ""}
        </span>
        <button
          type="button"
          className="shrink-0 font-medium underline"
          onClick={() => onChange(null)}
        >
          Change
        </button>
      </div>
    );
  }

  return (
    <div>
      <TextInput
        label={label}
        hint={hint}
        placeholder={placeholder}
        autoFocus={autoFocus}
        value={search}
        role="combobox"
        aria-expanded={open}
        aria-controls={undefined}
        aria-activedescendant={
          open && results[activeIndex] ? `combobox-opt-${results[activeIndex].id}` : undefined
        }
        onChange={(event) => {
          setSearch(event.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => window.setTimeout(() => setOpen(false), 120)}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown") {
            event.preventDefault();
            setOpen(true);
            setActiveIndex((current) =>
              Math.min(current + 1, Math.max(results.length - 1, 0)),
            );
          } else if (event.key === "ArrowUp") {
            event.preventDefault();
            setActiveIndex((current) => Math.max(current - 1, 0));
          } else if (event.key === "Enter" && open && results[activeIndex]) {
            event.preventDefault();
            pick(results[activeIndex]);
          } else if (event.key === "Escape") {
            setOpen(false);
          }
        }}
      />
      {open && search.trim().length >= minChars ? (
        <ul
          role="listbox"
          className="spatial-menu mt-1 max-h-44 overflow-y-auto rounded-xl py-1"
        >
          {query.isLoading ? (
            <li className="px-3 py-2 text-[13px] text-ink-muted">Searching…</li>
          ) : results.length === 0 ? (
            <li className="px-3 py-2 text-[13px] text-ink-muted">{emptyText}</li>
          ) : (
            results.map((option, index) => (
              <li key={option.id}>
                <button
                  type="button"
                  role="option"
                  id={`combobox-opt-${option.id}`}
                  aria-selected={index === activeIndex}
                  className={cn(
                    "spatial-row flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-[14px]",
                    index === activeIndex && "bg-surface-subtle",
                  )}
                  onMouseDown={(event) => {
                    event.preventDefault();
                    pick(option);
                  }}
                  onMouseEnter={() => setActiveIndex(index)}
                >
                  <span className="min-w-0 truncate">{option.primary}</span>
                  {option.secondary ? (
                    <span className="shrink-0 text-xs text-ink-muted">
                      {option.secondary}
                    </span>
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
