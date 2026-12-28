import { AlertCircle, Search, UserRound, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { Button } from "../ui/Button";
import { PhoneInput, SearchInput, TextInput } from "../ui/Field";
import { formatPaise } from "../../lib/money";
import { cn, initials } from "../../lib/utils";
import { formatCustomerBalance } from "./draft";
import type {
  OrderComposerCapabilities,
  OrderCustomerOption,
  OrderDraft,
} from "./types";

export interface OrderCustomerPickerProps {
  draft: OrderDraft;
  capabilities: OrderComposerCapabilities;
  grandTotalPaise: number;
  searchCustomers: (search: string) => Promise<OrderCustomerOption[]>;
  createCustomer?: (input: { name: string; phone: string }) => Promise<OrderCustomerOption>;
  onLink: (customer: OrderCustomerOption | null) => void;
  onPatch: (patch: Partial<OrderDraft>) => void;
}

/**
 * Customer + contact block shared by online and offline New Order.
 * Picking a customer links their Khata and pre-fills the buyer snapshot;
 * walk-in orders keep just the name/phone fields.
 */
export function OrderCustomerPicker({
  draft,
  capabilities,
  grandTotalPaise,
  searchCustomers,
  createCustomer,
  onLink,
  onPatch,
}: OrderCustomerPickerProps) {
  const [search, setSearch] = useState("");
  const [results, setResults] = useState<OrderCustomerOption[]>([]);
  const [searching, setSearching] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [newCustomer, setNewCustomer] = useState({ name: "", phone: "" });
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState("");
  const requestId = useRef(0);

  const selected = draft.customer;

  useEffect(() => {
    if (selected || search.trim().length === 0) {
      setResults([]);
      setSearching(false);
      return;
    }
    const trimmed = search.trim();
    const id = ++requestId.current;
    setSearching(true);
    const timer = setTimeout(() => {
      searchCustomers(trimmed)
        .then((rows) => {
          if (id === requestId.current) {
            setResults(rows);
            setError("");
          }
        })
        .catch((err) => {
          if (id === requestId.current) {
            setResults([]);
            setError(err instanceof Error ? err.message : "Could not search customers.");
          }
        })
        .finally(() => {
          if (id === requestId.current) setSearching(false);
        });
    }, 220);
    return () => clearTimeout(timer);
  }, [search, selected, searchCustomers]);

  const openCreate = () => {
    setNewCustomer({ name: search.trim(), phone: "" });
    setCreateOpen(true);
    setError("");
  };

  const create = async () => {
    if (!createCustomer) return;
    const name = newCustomer.name.trim();
    if (!name) {
      setError("Enter the customer's name.");
      return;
    }
    setCreating(true);
    setError("");
    try {
      const created = await createCustomer({ name, phone: newCustomer.phone });
      onLink(created);
      setCreateOpen(false);
      setNewCustomer({ name: "", phone: "" });
      setSearch("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create customer.");
    } finally {
      setCreating(false);
    }
  };

  const balanceText = selected ? formatCustomerBalance(selected.balancePaise) : null;

  return (
    <section className="space-y-2" aria-label="Customer">
      {selected ? (
        <div
          className={cn(
            "spatial-card flex items-center gap-2.5 rounded-xl p-2.5",
            selected.isBlocked && "border-attention-200",
          )}
        >
          <span
            aria-hidden="true"
            className="spatial-inset grid h-10 w-10 shrink-0 place-items-center rounded-full text-sm font-semibold text-brand-700"
          >
            {initials(selected.name)}
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-[15px] font-medium text-ink-primary">
              {selected.name}
            </p>
            <p className="truncate text-[12px] text-ink-secondary">
              {selected.phone ?? "No phone"}
              {balanceText ? ` · ${balanceText}` : ""}
            </p>
            {selected.isBlocked ? (
              <p className="mt-0.5 flex items-center gap-1 text-[12px] text-attention-700">
                <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                {selected.blockedReason?.trim()
                  ? `Blocked: ${selected.blockedReason}`
                  : "Blocked customer"}
              </p>
            ) : null}
          </div>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Change customer"
            className="h-9 w-9 min-h-9 min-w-9 shrink-0"
            onClick={() => {
              onLink(null);
              setSearch("");
              setResults([]);
            }}
          >
            <X className="h-4 w-4" />
          </Button>
        </div>
      ) : (
        <>
          <SearchInput
            aria-label="Find customer"
            label="Find customer"
            hint="optional · links Khata"
            placeholder="Type name or phone"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            onClear={() => setSearch("")}
            loading={searching}
          />
          {error ? (
            <p role="alert" className="text-[12px] text-danger-700">
              {error}
            </p>
          ) : null}
          {search.trim().length > 0 ? (
            <ul className="spatial-menu max-h-48 overflow-y-auto rounded-xl py-1">
              {searching ? (
                <li className="px-3 py-2 text-[13px] text-ink-muted">Searching…</li>
              ) : results.length === 0 ? (
                <li className="px-3 py-2 text-[13px] text-ink-muted">
                  No matches — keep typing a name below to save as walk-in.
                </li>
              ) : (
                results.map((customer) => {
                  const balance = formatCustomerBalance(customer.balancePaise);
                  return (
                    <li key={customer.id}>
                      <button
                        type="button"
                        className="spatial-row flex w-full items-center justify-between gap-2 px-3 py-2 text-left"
                        onClick={() => {
                          onLink(customer);
                          setSearch("");
                          setResults([]);
                        }}
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <UserRound className="h-4 w-4 shrink-0 text-ink-muted" />
                          <span className="min-w-0">
                            <span className="block truncate text-[14px] text-ink-primary">
                              {customer.name}
                            </span>
                            {customer.phone ? (
                              <span className="block truncate text-[12px] text-ink-muted">
                                {customer.phone}
                              </span>
                            ) : null}
                          </span>
                        </span>
                        {balance ? (
                          <span className="shrink-0 text-[12px] text-ink-secondary">
                            {balance}
                          </span>
                        ) : null}
                      </button>
                    </li>
                  );
                })
              )}
            </ul>
          ) : null}
          {createCustomer ? (
            createOpen ? (
              <div className="spatial-inset space-y-2 rounded-xl p-3">
                <p className="text-[13px] font-medium text-ink-secondary">
                  New customer
                </p>
                <TextInput
                  label="Name"
                  placeholder="Ramesh"
                  value={newCustomer.name}
                  onChange={(event) =>
                    setNewCustomer((current) => ({ ...current, name: event.target.value }))
                  }
                />
                <PhoneInput
                  label="Phone number"
                  hint="optional"
                  value={newCustomer.phone}
                  onChange={(event) =>
                    setNewCustomer((current) => ({ ...current, phone: event.target.value }))
                  }
                />
                <div className="flex gap-2">
                  <Button
                    variant="secondary"
                    className="flex-1"
                    onClick={() => setCreateOpen(false)}
                  >
                    Cancel
                  </Button>
                  <Button
                    className="flex-1"
                    loading={creating}
                    disabled={!newCustomer.name.trim()}
                    onClick={() => void create()}
                  >
                    Create &amp; link
                  </Button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={openCreate}
                className="flex min-h-9 items-center gap-1.5 text-[13px] font-medium text-brand-700"
              >
                <Search className="h-3.5 w-3.5" />
                {search.trim()
                  ? `Create "${search.trim()}" as a new customer`
                  : "New customer"}
              </button>
            )
          ) : null}
        </>
      )}

      {selected && draft.accepted ? (
        <p
          className={cn(
            "spatial-inset rounded-xl px-3 py-2 text-[12px] leading-snug",
            selected.isBlocked ? "text-attention-700" : "text-ink-secondary",
          )}
        >
          {selected.isBlocked
            ? `${selected.name} is blocked — Khata charges are not allowed until they are unblocked.`
            : `${
                grandTotalPaise > 0 ? formatPaise(grandTotalPaise) : "The order total"
              } will be added to ${selected.name}'s Khata. Record a payment below to settle it now.`}
        </p>
      ) : null}

      <div className="grid grid-cols-2 gap-2">
        <TextInput
          label="Customer name"
          placeholder="Walk-in"
          value={draft.buyerName}
          onChange={(event) => onPatch({ buyerName: event.target.value })}
        />
        <PhoneInput
          label="Phone number"
          hint="optional"
          value={draft.buyerPhone}
          onChange={(event) => onPatch({ buyerPhone: event.target.value })}
        />
      </div>

      {capabilities.customerAddressEnabled ? (
        <TextInput
          label="Billing address"
          hint="optional"
          placeholder="House, street, city, PIN"
          value={draft.buyerAddress}
          onChange={(event) => onPatch({ buyerAddress: event.target.value })}
        />
      ) : null}

      {capabilities.customerGstEnabled ? (
        <div className="grid grid-cols-2 gap-2">
          <TextInput
            label="Company name"
            hint="optional"
            value={draft.buyerCompanyName}
            onChange={(event) => onPatch({ buyerCompanyName: event.target.value })}
          />
          <TextInput
            label="Legal name"
            hint="optional"
            value={draft.buyerLegalName}
            onChange={(event) => onPatch({ buyerLegalName: event.target.value })}
          />
          <TextInput
            label="GSTIN"
            hint="optional"
            placeholder="27ABCDE1234F1Z5"
            value={draft.buyerGstin}
            onChange={(event) => onPatch({ buyerGstin: event.target.value })}
          />
          <TextInput
            label="State code"
            hint="place of supply"
            placeholder="27"
            value={draft.buyerStateCode}
            onChange={(event) => onPatch({ buyerStateCode: event.target.value })}
          />
        </div>
      ) : null}
    </section>
  );
}
