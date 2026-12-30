import { MessageCircle, Plus, UserRound } from "lucide-react";
import { useEffect, useState } from "react";

import { AdaptiveSheet } from "../../components/ui/AdaptiveSheet";
import { Button } from "../../components/ui/Button";
import { ConfirmButton } from "../../components/ui/ConfirmButton";
import { ContactActions } from "../../components/ui/ContactActions";
import { PageHeader } from "../../components/ui/PageHeader";
import { Banner } from "../../components/ui/Banner";
import { Chip } from "../../components/ui/Chip";
import { EmptyStateCard } from "../../components/ui/EmptyStateCard";
import { MoneyInput, PhoneInput, SearchInput, Segmented, TextInput } from "../../components/ui/Field";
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
  const { customers, orders, addCustomer, updateCustomer, deleteCustomer, addLedgerEntry, shop } =
    useLocal();
  const [search, setSearch] = useState("");
  const [tab, setTab] = useState<string>("all");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [form, setForm] = useState({ name: "", phone: "", address: "" });
  const [error, setError] = useState("");

  const selected = customers.find((customer) => customer.id === selectedId) ?? null;
  const selectedHasOrders = selected
    ? orders.some((order) => order.customerId === selected.id)
    : false;
  const selectedHasHistory = selected
    ? selected.entries.length > 0 || selected.balancePaise !== 0
    : false;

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

      <SearchInput
        aria-label="Search customers"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
        onClear={() => setSearch("")}
        placeholder="Search name or phone"
      />

      <div className="flex gap-2">
        {tabs.map((entry) => (
          <Chip key={entry.key} active={tab === entry.key} onClick={() => setTab(entry.key)}>
            {entry.label}
          </Chip>
        ))}
      </div>

      {visible.length === 0 ? (
        <EmptyStateCard
          icon={<UserRound className="h-6 w-6" />}
          title="No customers yet"
          body="All clear! No pending dues right now."
          action={<Button onClick={openAdd}>Add Customer</Button>}
        />
      ) : null}

      <ul className="space-y-2">
        {visible.map((customer) => (
          <li key={customer.id}>
            <div className="flex items-center gap-2 spatial-card rounded-2xl p-3 shadow-e3">
              <button
                className="flex min-w-0 flex-1 items-center gap-3 rounded-xl text-left outline-none focus-visible:ring-2 focus-visible:ring-brand-200"
                onClick={() => setSelectedId(customer.id)}
              >
                <span className="spatial-inset grid h-10 w-10 shrink-0 place-items-center rounded-full text-sm font-semibold text-brand-700">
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
                  className="spatial-icon-key grid h-11 w-11 shrink-0 place-items-center rounded-full text-whatsapp-600 outline-none focus-visible:ring-2 focus-visible:ring-brand-200"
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
            placeholder="Enter customer name"
            value={form.name}
            onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))}
          />
          <PhoneInput
            label="Phone number"
            hint="optional"
            value={form.phone}
            onChange={(event) => setForm((current) => ({ ...current, phone: event.target.value }))}
          />
          {shop.customerAddress !== false ? (
            <TextInput
              label="Address"
              hint="optional"
              placeholder="Enter full address"
              value={form.address}
              onChange={(event) =>
                setForm((current) => ({ ...current, address: event.target.value }))
              }
            />
          ) : null}
          {error ? (
            <Banner tone="danger">{error}</Banner>
          ) : null}
        </div>
      </AdaptiveSheet>

      <CustomerDetailSheet
        customer={selected}
        showAddress={shop.customerAddress !== false}
        hasOrders={selectedHasOrders}
        hasHistory={selectedHasHistory}
        onClose={() => setSelectedId(null)}
        onSaveAddress={(address) =>
          selected ? updateCustomer(selected.id, { address }) : Promise.resolve()
        }
        onAddEntry={(kind, amountPaise, note) =>
          selected
            ? addLedgerEntry(selected.id, kind, amountPaise, note)
            : Promise.resolve()
        }
        onDelete={() => {
          if (!selected) return Promise.resolve();
          return deleteCustomer(selected.id).then(() => setSelectedId(null));
        }}
      />
    </div>
  );
}

function CustomerDetailSheet({
  customer,
  showAddress,
  hasOrders,
  hasHistory,
  onClose,
  onSaveAddress,
  onAddEntry,
  onDelete,
}: {
  customer: LocalCustomer | null;
  showAddress: boolean;
  hasOrders: boolean;
  hasHistory: boolean;
  onClose: () => void;
  onSaveAddress: (address: string) => Promise<void>;
  onAddEntry: (
    kind: "you_gave" | "you_got",
    amountPaise: number,
    note: string | null,
  ) => Promise<void>;
  onDelete: () => Promise<void>;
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
          <div className="spatial-inset rounded-xl p-3 text-center">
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

          <div className="spatial-inset rounded-xl p-3">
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
            <div className="spatial-inset rounded-xl p-3">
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
                  className="spatial-card flex items-center justify-between gap-2 rounded-lg px-3 py-2"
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

          <div className="space-y-1.5">
            {hasOrders || hasHistory ? (
              <p className="text-xs text-ink-muted">
                {hasOrders
                  ? "This customer has orders and cannot be deleted."
                  : "This customer has khata history and cannot be deleted."}
              </p>
            ) : (
              <>
                <ConfirmButton
                  variant="danger"
                  className="w-full"
                  confirmLabel="Tap again to delete customer"
                  onConfirm={() => void onDelete()}
                >
                  Delete customer
                </ConfirmButton>
                <p className="text-xs text-ink-muted">
                  Permanently removes this customer. Only customers with no orders or
                  khata history can be deleted.
                </p>
              </>
            )}
          </div>
        </div>
      ) : null}
    </AdaptiveSheet>
  );
}
