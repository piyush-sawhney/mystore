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
  OrderNewCustomerInput,
} from "./types";

export interface OrderCustomerPickerProps {
  draft: OrderDraft;
  capabilities: OrderComposerCapabilities;
  grandTotalPaise: number;
  searchCustomers: (search: string) => Promise<OrderCustomerOption[]>;
  createCustomer?: (input: OrderNewCustomerInput) => Promise<OrderCustomerOption>;
  onLink: (customer: OrderCustomerOption | null) => void;
  onPatch: (patch: Partial<OrderDraft>) => void;
}

/**
 * Customer step shared by online and offline New Order. Picking a customer
 * links Khata and auto-fills the buyer snapshot; a new customer form collects
 * address/GST fields only when the shop's global settings enable them.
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
  const [walkInOpen, setWalkInOpen] = useState(false);
  const [newCustomer, setNewCustomer] = useState<OrderNewCustomerInput>({
    name: "",
    phone: "",
  });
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
    setWalkInOpen(false);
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
      const input: OrderNewCustomerInput = {
        name,
        phone: newCustomer.phone,
        ...(capabilities.customerAddressEnabled
          ? { address: newCustomer.address?.trim() ?? "" }
          : {}),
        ...(capabilities.customerGstEnabled
          ? {
              companyName: newCustomer.companyName?.trim() ?? "",
              legalName: newCustomer.legalName?.trim() ?? "",
              gstin: newCustomer.gstin?.trim().toUpperCase() ?? "",
              stateCode: newCustomer.stateCode?.trim() ?? "",
            }
          : {}),
      };
      const created = await createCustomer(input);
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

  const buyerFields = (
    <>
      <div className="grid grid-cols-2 gap-2">
        <TextInput
          label="Customer name"
          placeholder="Enter customer name"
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
          placeholder="Enter billing address"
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
            placeholder="Enter GSTIN"
            value={draft.buyerGstin}
            onChange={(event) => onPatch({ buyerGstin: event.target.value })}
          />
          <TextInput
            label="State code"
            hint="place of supply"
            placeholder="Enter state code"
            value={draft.buyerStateCode}
            onChange={(event) => onPatch({ buyerStateCode: event.target.value })}
          />
        </div>
      ) : null}
    </>
  );

  return (
    <section className="space-y-3" aria-label="Customer">
      {selected ? (
        <>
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
              {selected.address ? (
                <p className="truncate text-[12px] text-ink-muted">{selected.address}</p>
              ) : null}
              {selected.gstin ? (
                <p className="truncate text-[12px] text-ink-muted">
                  GSTIN {selected.gstin}
                  {selected.stateCode ? ` · State ${selected.stateCode}` : ""}
                </p>
              ) : null}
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
                setWalkInOpen(false);
              }}
            >
              <X className="h-4 w-4" />
            </Button>
          </div>
          <details className="spatial-card rounded-xl p-3">
            <summary className="cursor-pointer text-[13px] text-ink-secondary">
              Edit contact &amp; billing details
            </summary>
            <div className="mt-2 space-y-2">{buyerFields}</div>
          </details>
        </>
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
                  No matches — create a new customer or continue as walk-in.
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
                          setWalkInOpen(false);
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

          {createOpen ? (
            <div className="spatial-inset space-y-2 rounded-xl p-3">
              <p className="text-[13px] font-medium text-ink-secondary">New customer</p>
              <div className="grid grid-cols-2 gap-2">
                <TextInput
                  label="Name"
                  placeholder="Enter customer name"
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
              </div>
              {capabilities.customerAddressEnabled ? (
                <TextInput
                  label="Billing address"
                  hint="optional"
                  placeholder="Enter billing address"
                  value={newCustomer.address ?? ""}
                  onChange={(event) =>
                    setNewCustomer((current) => ({
                      ...current,
                      address: event.target.value,
                    }))
                  }
                />
              ) : null}
              {capabilities.customerGstEnabled ? (
                <div className="grid grid-cols-2 gap-2">
                  <TextInput
                    label="Company name"
                    hint="optional"
                    value={newCustomer.companyName ?? ""}
                    onChange={(event) =>
                      setNewCustomer((current) => ({
                        ...current,
                        companyName: event.target.value,
                      }))
                    }
                  />
                  <TextInput
                    label="Legal name"
                    hint="optional"
                    value={newCustomer.legalName ?? ""}
                    onChange={(event) =>
                      setNewCustomer((current) => ({
                        ...current,
                        legalName: event.target.value,
                      }))
                    }
                  />
                  <TextInput
                    label="GSTIN"
                    hint="optional"
                    placeholder="Enter GSTIN"
                    value={newCustomer.gstin ?? ""}
                    onChange={(event) =>
                      setNewCustomer((current) => ({
                        ...current,
                        gstin: event.target.value.toUpperCase(),
                      }))
                    }
                  />
                  <TextInput
                    label="State code"
                    hint="place of supply"
                    placeholder="Enter state code"
                    value={newCustomer.stateCode ?? ""}
                    onChange={(event) =>
                      setNewCustomer((current) => ({
                        ...current,
                        stateCode: event.target.value,
                      }))
                    }
                  />
                </div>
              ) : null}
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
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              {createCustomer ? (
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
              ) : null}
              <button
                type="button"
                onClick={() => setWalkInOpen((current) => !current)}
                className="flex min-h-9 items-center text-[13px] font-medium text-ink-secondary"
              >
                {walkInOpen ? "Hide walk-in details" : "Walk-in customer"}
              </button>
            </div>
          )}

          {walkInOpen && !createOpen ? (
            <div className="space-y-2">{buyerFields}</div>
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
    </section>
  );
}
