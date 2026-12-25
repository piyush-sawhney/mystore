import { MessageCircle, Plus, Search, UserRound } from "lucide-react";
import { useEffect, useState } from "react";

import { AdaptiveSheet } from "../../components/ui/AdaptiveSheet";
import { Button } from "../../components/ui/Button";
import { ContactActions } from "../../components/ui/ContactActions";
import { PageHeader } from "../../components/ui/PageHeader";
import { MoneyInput, PhoneInput, Segmented, TextInput } from "../../components/ui/Field";
import { MoneyAmount } from "../../components/ui/MoneyAmount";
import { formatDateTime } from "../../lib/utils";
import { rupeesToPaise } from "../../lib/money";
import { canonicalPhone } from "../../lib/phone";
import { useLocal } from "../LocalProvider";
import type { LocalCustomer } from "../types";

const tabs = [
  { key: "all", label: "All" },
  { key: "dues", label: "Pending Dues" },
  { key: "advance", label: "Advance" },
] as const;

export function LocalCustomersPage({
  intent,
  onIntentDone,
}: {
  intent: string | null;
  onIntentDone: () => void;
}) {
  const { customers, addCustomer, updateCustomer, addLedgerEntry, shop } = useLocal();
  const [search, setSearch] = useState("");
  const [tab, setTab] = useState<string>("all");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [form, setForm] = useState({ name: "", phone: "", address: "" });
  const [error, setError] = useState("");

  const selected = customers.find((customer) => customer.id === selectedId) ?? null;

  const openAdd = () => {
    setForm({ name: "", phone: "", address: "" });
    setError("");
    setAddOpen(true);
  };

  useEffect(() => {
    if (intent === "add") {
      openAdd();
      onIntentDone();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [intent]);

  const needle = search.trim().toLowerCase();
  const visible = customers.filter((customer) => {
    if (tab === "dues" && customer.balancePaise <= 0) return false;
    if (tab === "advance" && customer.balancePaise >= 0) return false;
    if (!needle) return true;
    return `${customer.name} ${customer.phone ?? ""}`.toLowerCase().includes(needle);
  });

  const submit = async () => {
    if (!form.name.trim()) {
      setError("Add a name so you recognise this customer.");
      return;
    }
    await addCustomer(form);
    setAddOpen(false);
  };

  return (
    <div className="space-y-3">
      <PageHeader
        title="Customers"
        actions={
          <Button leading={<Plus className="h-4 w-4" />} onClick={openAdd}>
            Customer
          </Button>
        }
      />

      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" />
        <input
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Search name or phone"
          className="h-11 w-full rounded-xl border border-border-strong bg-surface pl-9 pr-3 text-[15px] outline-none focus:border-brand-600 focus:ring-2 focus:ring-brand-200"
        />
      </div>

      <div className="flex gap-2">
        {tabs.map((entry) => (
          <button
            key={entry.key}
            onClick={() => setTab(entry.key)}
            className={
              tab === entry.key
                ? "min-h-9 rounded-full bg-brand-50 px-3.5 text-[13px] font-medium text-brand-700 ring-1 ring-brand-200"
                : "min-h-9 rounded-full border border-border-subtle bg-surface px-3.5 text-[13px] text-ink-secondary"
            }
          >
            {entry.label}
          </button>
        ))}
      </div>

      {visible.length === 0 ? (
        <div className="rounded-2xl border border-border-subtle bg-surface p-6 text-center shadow-card">
          <UserRound className="mx-auto mb-2 h-6 w-6 text-ink-muted" />
          <p className="text-base font-semibold">No customers yet</p>
          <p className="mt-1 text-[15px] text-ink-secondary">
            All clear! No pending dues right now.
          </p>
          <Button className="mt-4" onClick={openAdd}>
            Add Customer
          </Button>
        </div>
      ) : null}

      <ul className="space-y-2">
        {visible.map((customer) => (
          <li key={customer.id}>
            <div className="flex items-center gap-2 rounded-2xl border border-border-subtle bg-surface p-3 shadow-card">
              <button
                className="flex min-w-0 flex-1 items-center gap-3 text-left"
                onClick={() => setSelectedId(customer.id)}
              >
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-surface-subtle text-sm font-semibold text-ink-secondary">
                  {customer.name.slice(0, 1).toUpperCase()}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px] font-medium">{customer.name}</span>
                  <span className="block truncate text-[13px] text-ink-secondary">
                    {customer.phone || customer.address || "No phone"}
                  </span>
                </span>
                <span className="shrink-0 text-right">
                  <MoneyAmount
                    paise={customer.balancePaise}
                    tone={
                      customer.balancePaise > 0
                        ? "due"
                        : customer.balancePaise < 0
                          ? "positive"
                          : "muted"
                    }
                  />
                  <span className="block text-xs text-ink-muted">
                    {customer.balancePaise > 0
                      ? "Pending Due"
                      : customer.balancePaise < 0
                        ? "Advance"
                        : "Settled"}
                  </span>
                </span>
              </button>
              {customer.phone ? (
                <a
                  aria-label="Message on WhatsApp"
                  href={`https://wa.me/${canonicalPhone(customer.phone).replace(/\D/g, "")}`}
                  target="_blank"
                  rel="noreferrer"
                  className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-whatsapp-600 hover:bg-whatsapp-50"
                >
                  <MessageCircle className="h-5 w-5" />
                </a>
              ) : null}
            </div>
          </li>
        ))}
      </ul>

      <AdaptiveSheet
        open={addOpen}
        onOpenChange={setAddOpen}
        title="Add customer"
        footer={
          <Button className="w-full" size="lg" onClick={() => void submit()}>
            Save customer
          </Button>
        }
      >
        <div className="space-y-3">
          <TextInput
            label="Name"
            autoFocus
            placeholder="Ramesh"
            value={form.name}
            onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))}
          />
          <PhoneInput
            label="WhatsApp number"
            hint="optional"
            value={form.phone}
            onChange={(event) => setForm((current) => ({ ...current, phone: event.target.value }))}
          />
          {shop.customerAddress !== false ? (
            <TextInput
              label="Address"
              hint="optional"
              placeholder="12, Gandhi Market, Pune"
              value={form.address}
              onChange={(event) =>
                setForm((current) => ({ ...current, address: event.target.value }))
              }
            />
          ) : null}
          {error ? (
            <p className="rounded-xl bg-danger-50 px-3 py-2 text-[13px] text-danger-700">{error}</p>
          ) : null}
        </div>
      </AdaptiveSheet>

      <CustomerDetailSheet
        customer={selected}
        showAddress={shop.customerAddress !== false}
        onClose={() => setSelectedId(null)}
        onSaveAddress={(address) =>
          selected ? updateCustomer(selected.id, { address }) : Promise.resolve()
        }
        onAddEntry={(kind, amountPaise, note) =>
          selected
            ? addLedgerEntry(selected.id, kind, amountPaise, note)
            : Promise.resolve()
        }
      />
    </div>
  );
}

function CustomerDetailSheet({
  customer,
  showAddress,
  onClose,
  onSaveAddress,
  onAddEntry,
}: {
  customer: LocalCustomer | null;
  showAddress: boolean;
  onClose: () => void;
  onSaveAddress: (address: string) => Promise<void>;
  onAddEntry: (
    kind: "you_gave" | "you_got",
    amountPaise: number,
    note: string | null,
  ) => Promise<void>;
}) {
  const [mode, setMode] = useState<"you_got" | "you_gave">("you_got");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [address, setAddress] = useState("");

  useEffect(() => {
    setAddress(customer?.address ?? "");
    setAmount("");
    setNote("");
  }, [customer?.id, customer?.address]);

  return (
    <AdaptiveSheet
      open={customer !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={customer?.name ?? "Customer"}
      description={customer?.phone ?? undefined}
    >
      {customer ? (
        <div className="space-y-3 pb-2">
          <div className="rounded-xl bg-surface-subtle p-3 text-center">
            <p className="text-[13px] text-ink-secondary">
              {customer.balancePaise > 0
                ? "Pending Due"
                : customer.balancePaise < 0
                  ? "Advance"
                  : "Settled"}
            </p>
            <MoneyAmount
              paise={Math.abs(customer.balancePaise)}
              tone={
                customer.balancePaise > 0
                  ? "due"
                  : customer.balancePaise < 0
                    ? "positive"
                    : "muted"
              }
              size="hero"
            />
          </div>

          {customer.phone ? (
            <ContactActions phone={customer.phone} name={customer.name} />
          ) : null}

          <div className="rounded-xl border border-border-subtle p-3">
            <p className="mb-2 text-[12px] text-ink-muted">
              For money received or given outside an order. Payments against a
              specific order are marked paid on that order.
            </p>
            <Segmented
              label="New entry"
              value={mode}
              onChange={setMode}
              options={[
                { value: "you_got", label: "You Got" },
                { value: "you_gave", label: "You Gave" },
              ]}
            />
            <div className="mt-2 space-y-2">
              <MoneyInput
                label="Amount"
                value={amount}
                onChange={(event) => setAmount(event.target.value)}
              />
              <TextInput
                label="Note"
                hint="optional"
                value={note}
                onChange={(event) => setNote(event.target.value)}
              />
              <Button
                className="w-full"
                onClick={() => {
                  void onAddEntry(mode, rupeesToPaise(amount), note || null).then(() => {
                    setAmount("");
                    setNote("");
                  });
                }}
              >
                Save entry
              </Button>
            </div>
          </div>

          {showAddress ? (
            <div className="rounded-xl border border-border-subtle p-3">
              <p className="mb-1 text-[13px] font-medium text-ink-secondary">Address</p>
              <div className="flex gap-2">
                <TextInput
                  className="flex-1"
                  placeholder="Add an address"
                  value={address}
                  onChange={(event) => setAddress(event.target.value)}
                />
                <Button variant="secondary" onClick={() => void onSaveAddress(address)}>
                  Save
                </Button>
              </div>
            </div>
          ) : null}

          <div>
            <p className="mb-1 text-[13px] font-medium text-ink-secondary">Statement</p>
            <ul className="space-y-1">
              {customer.entries.map((entry) => (
                <li
                  key={entry.id}
                  className="flex items-center justify-between gap-2 rounded-lg border border-border-subtle px-3 py-2"
                >
                  <div className="min-w-0">
                    <p className="truncate text-[13px] font-medium capitalize">
                      {entry.kind.replace(/_/g, " ")}
                    </p>
                    <p className="truncate text-xs text-ink-muted">
                      {formatDateTime(entry.createdAt)}
                      {entry.note ? ` · ${entry.note}` : ""}
                    </p>
                  </div>
                  <MoneyAmount paise={entry.amountPaise} signed size="sm" />
                </li>
              ))}
              {customer.entries.length === 0 ? (
                <li className="text-[13px] text-ink-muted">No entries yet.</li>
              ) : null}
            </ul>
          </div>
        </div>
      ) : null}
    </AdaptiveSheet>
  );
}
