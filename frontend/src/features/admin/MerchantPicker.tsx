import { Search, X } from "lucide-react";
import { useDeferredValue, useState } from "react";

import { TextInput } from "../../components/ui/Field";
import { useMerchantLookup } from "./queries";

/**
 * Shop filter for the audit page: type a name or slug and pick one, instead
 * of pasting a UUID. The selected id is what the API filters on.
 */
export function MerchantPicker({
  merchantId,
  onChange,
}: {
  merchantId: string;
  onChange: (merchantId: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [selectedName, setSelectedName] = useState<string | null>(null);
  const deferred = useDeferredValue(query.trim());
  const { data: results, isFetching } = useMerchantLookup(deferred);
  const open = deferred.length >= 2;

  if (merchantId) {
    return (
      <div className="flex min-h-11 items-center justify-between gap-2 rounded-xl border border-border-strong bg-surface px-3 text-[13px]">
        <span className="truncate">{selectedName ?? `shop ${merchantId.slice(0, 8)}…`}</span>
        <button
          aria-label="Clear shop filter"
          className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-ink-muted hover:bg-surface-subtle hover:text-ink-primary"
          onClick={() => {
            onChange("");
            setSelectedName(null);
            setQuery("");
          }}
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    );
  }

  return (
    <div className="relative">
      <Search className="pointer-events-none absolute left-3 top-1/2 z-10 h-4 w-4 -translate-y-1/2 text-ink-muted" />
      <TextInput
        placeholder="Filter by shop name or slug"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        className="pl-9"
        aria-label="Filter audit by shop"
      />
      {open ? (
        <ul className="absolute z-20 mt-1 max-h-64 w-full overflow-y-auto rounded-xl border border-border-subtle bg-surface py-1 shadow-card">
          {isFetching && !results ? (
            <li className="px-3 py-2 text-[13px] text-ink-muted">Searching…</li>
          ) : results && results.length > 0 ? (
            results.map((merchant) => (
              <li key={merchant.id}>
                <button
                  type="button"
                  className="w-full px-3 py-2 text-left hover:bg-surface-subtle"
                  onClick={() => {
                    setSelectedName(merchant.display_name);
                    onChange(merchant.id);
                  }}
                >
                  <span className="block truncate text-[13px] font-medium">
                    {merchant.display_name}
                  </span>
                  <span className="block truncate text-[11px] text-ink-muted">
                    /{merchant.slug}
                  </span>
                </button>
              </li>
            ))
          ) : (
            <li className="px-3 py-2 text-[13px] text-ink-muted">No shops match</li>
          )}
        </ul>
      ) : null}
    </div>
  );
}
