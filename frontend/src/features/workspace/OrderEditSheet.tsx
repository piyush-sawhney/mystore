import { useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";

import { api, errorMessage } from "../../api/client";
import type { components } from "../../api/schema";
import { useAuth } from "../../auth/AuthProvider";
import { AdaptiveSheet } from "../../components/ui/AdaptiveSheet";
import { Button } from "../../components/ui/Button";
import { MoneyInput, Select, TextArea, TextInput } from "../../components/ui/Field";
import { paiseToRupees, rupeesToPaise } from "../../lib/money";
import { useItems, useWorkspace, type OrderDetailRow } from "./hooks";

type OrderUpdate = components["schemas"]["OrderUpdate"];
type LineInput = components["schemas"]["LineInput"];
type ExtraChargeInput = components["schemas"]["ExtraChargeInput"];

interface EditLine {
  key: string;
  itemId: string | null;
  variantId: string | null;
  name: string;
  itemType: string;
  qty: string;
  /** Rupees; empty means "use the catalog price". */
  unitPrice: string;
  lineDiscountPaise: number;
  modifiers: unknown[];
  customerNote: string;
  schedulingMode: string;
  startsAt: string | null;
  endsAt: string | null;
  preferredLabel: string | null;
  scheduleLabel: string | null;
  taxRateBps: number | null;
  hsnSacCode: string | null;
}

interface ExtraChargeRow {
  key: string;
  label: string;
  chargeType: string;
  amount: string;
  isTaxable: boolean;
  taxRateBps: number;
  isTaxInclusive: boolean;
}

const chargeTypes = [
  "delivery",
  "packaging",
  "service_fee",
  "security_deposit",
  "custom",
  "other",
] as const;

/**
 * Merchant-side order editor. The PATCH endpoint replaces lines wholesale, so
 * existing lines carry over variant, modifiers and booking slots to keep a qty
 * change from silently dropping them.
 */
export function OrderEditSheet({
  order,
  open,
  onOpenChange,
}: {
  order: OrderDetailRow | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { merchantId } = useWorkspace();
  const { membership } = useAuth();
  const queryClient = useQueryClient();
  const { data: itemsData } = useItems(merchantId, open);

  const canPrice = membership?.role === "owner" || membership?.role === "manager";
  const activeItems = (itemsData?.items ?? []).filter((item) => item.visibility !== "archived");

  const [lines, setLines] = useState<EditLine[]>([]);
  const [linesDirty, setLinesDirty] = useState(false);
  const [newItemId, setNewItemId] = useState("");
  const [discountType, setDiscountType] = useState("none");
  const [discountValue, setDiscountValue] = useState("");
  const [discountLabel, setDiscountLabel] = useState("");
  const [charges, setCharges] = useState<ExtraChargeRow[]>([]);
  const [fulfillment, setFulfillment] = useState("");
  const [customerNote, setCustomerNote] = useState("");
  const [internalNote, setInternalNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open || !order) return;
    const bookingByItem = new Map<string, NonNullable<OrderDetailRow["bookings"]>[number]>();
    for (const booking of order.bookings ?? []) {
      if (booking.order_item_id) bookingByItem.set(String(booking.order_item_id), booking);
    }
    setLines(
      (order.items ?? []).map((item, index) => {
        const booking = item.id ? bookingByItem.get(String(item.id)) : undefined;
        return {
          key: String(item.id ?? `line-${index}`),
          itemId: item.catalog_item_id ?? null,
          variantId: item.variant_id ?? null,
          name: item.name ?? "Item",
          itemType: item.item_type ?? "physical",
          qty: String(Number(item.qty ?? 1)),
          unitPrice:
            item.unit_price_paise != null ? paiseToRupees(Number(item.unit_price_paise)) : "",
          lineDiscountPaise: Number(item.line_discount_paise ?? 0),
          modifiers: Array.isArray(item.selected_modifiers) ? item.selected_modifiers : [],
          customerNote: item.customer_note ?? "",
          schedulingMode: booking?.scheduling_mode ?? "none",
          startsAt: booking?.starts_at ?? null,
          endsAt: booking?.ends_at ?? null,
          preferredLabel: booking?.preferred_label ?? null,
          scheduleLabel: booking?.schedule_label ?? null,
          taxRateBps: item.tax_rate_bps ?? null,
          hsnSacCode: item.hsn_sac_code ?? null,
        };
      }),
    );
    setLinesDirty(false);
    setNewItemId("");
    setDiscountType(order.discount_type ?? "none");
    setDiscountValue(
      order.discount_type === "percent"
        ? String(Number(order.discount_value ?? 0) / 100)
        : paiseToRupees(Number(order.discount_value ?? 0)),
    );
    setDiscountLabel(order.discount_label ?? "");
    setCharges(
      (order.extra_charges ?? []).map((charge, index) => ({
        key: `charge-${index}`,
        label: String(charge.label ?? ""),
        chargeType: String(charge.charge_type ?? "other"),
        amount: paiseToRupees(Number(charge.amount_paise ?? 0)),
        isTaxable: Boolean(charge.is_taxable ?? true),
        taxRateBps: Number(charge.tax_rate_bps ?? 0),
        isTaxInclusive: Boolean(charge.is_tax_inclusive ?? true),
      })),
    );
    setFulfillment(order.fulfillment_mode ?? "");
    setCustomerNote(order.customer_note ?? "");
    setInternalNote(order.internal_note ?? "");
    setError("");
    // Re-seed only when a different order opens; a background refetch must not
    // wipe what the merchant is typing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, order?.id]);

  const hasCustomLine = lines.some((line) => !line.itemId);
  const canEditLines = canPrice || !hasCustomLine;

  const updateLine = (key: string, patch: Partial<EditLine>) => {
    setLinesDirty(true);
    setLines((current) =>
      current.map((line) => (line.key === key ? { ...line, ...patch } : line)),
    );
  };

  const removeLine = (key: string) => {
    if (lines.length <= 1) return;
    setLinesDirty(true);
    setLines((current) => current.filter((line) => line.key !== key));
  };

  const addLine = () => {
    const item = activeItems.find((entry) => entry.id === newItemId);
    if (!item) return;
    setLinesDirty(true);
    setLines((current) => [
      ...current,
      {
        key: `new-${Date.now()}`,
        itemId: item.id,
        variantId: null,
        name: item.name,
        itemType: item.item_type,
        qty: "1",
        unitPrice: "",
        lineDiscountPaise: 0,
        modifiers: [],
        customerNote: "",
        schedulingMode: "none",
        startsAt: null,
        endsAt: null,
        preferredLabel: null,
        scheduleLabel: null,
        taxRateBps: null,
        hsnSacCode: null,
      },
    ]);
    setNewItemId("");
  };

  const addCharge = () =>
    setCharges((current) => [
      ...current,
      {
        key: `charge-${Date.now()}`,
        label: "",
        chargeType: "other",
        amount: "",
        isTaxable: true,
        taxRateBps: 0,
        isTaxInclusive: true,
      },
    ]);

  const patchCharge = (key: string, patch: Partial<ExtraChargeRow>) =>
    setCharges((current) =>
      current.map((charge) => (charge.key === key ? { ...charge, ...patch } : charge)),
    );

  const buildLines = (): LineInput[] =>
    lines.map((line) => {
      const modifiers = line.modifiers.filter(
        (modifier): modifier is Record<string, unknown> =>
          Boolean(modifier) && typeof modifier === "object",
      );
      // Stored unit prices already include modifier deltas, but the backend
      // adds them back on top of an explicit price - so send the base price.
      const modifierDelta = modifiers.reduce(
        (sum, modifier) => sum + Number(modifier.price_delta_paise ?? 0),
        0,
      );
      const payload: LineInput = {
        catalog_item_id: line.itemId,
        variant_id: line.variantId,
        name: line.itemId ? null : line.name.trim(),
        item_type: line.itemType as LineInput["item_type"],
        qty: Number(line.qty),
        line_discount_paise: line.lineDiscountPaise,
        selected_modifiers: modifiers as LineInput["selected_modifiers"],
        customer_note: line.customerNote.trim() || null,
        scheduling_mode: line.schedulingMode as LineInput["scheduling_mode"],
        preferred_label: line.preferredLabel,
        starts_at: line.startsAt,
        ends_at: line.endsAt,
        schedule_label: line.scheduleLabel,
        tax_rate_bps: line.itemId ? null : line.taxRateBps,
        hsn_sac_code: line.itemId ? null : line.hsnSacCode,
      };
      const price = line.unitPrice.trim();
      if (canPrice && price) {
        payload.unit_price_paise = Math.max(rupeesToPaise(price) - modifierDelta, 0);
      }
      return payload;
    });

  const save = async () => {
    if (!order) return;
    const invalidQty = lines.some((line) => !(Number(line.qty) > 0));
    if (linesDirty && invalidQty) {
      setError("Every item needs a quantity above zero.");
      return;
    }
    if (linesDirty && canPrice) {
      const incomplete = lines.find(
        (line) => !line.itemId && (!line.name.trim() || !line.unitPrice.trim()),
      );
      if (incomplete) {
        setError("Custom items need a name and a price.");
        return;
      }
    }
    setBusy(true);
    setError("");
    try {
      const payload: OrderUpdate = {
        fulfillment_mode: (fulfillment || null) as OrderUpdate["fulfillment_mode"],
        customer_note: customerNote.trim() || null,
        internal_note: internalNote.trim() || null,
      };
      if (canPrice) {
        payload.discount_type = discountType as OrderUpdate["discount_type"];
        payload.discount_value =
          discountType === "percent"
            ? Math.round(Number(discountValue || 0) * 100)
            : rupeesToPaise(discountValue);
        payload.discount_label = discountLabel.trim() || null;
        payload.extra_charges = charges
          .filter((charge) => charge.label.trim())
          .map<ExtraChargeInput>((charge) => ({
            label: charge.label.trim(),
            charge_type: charge.chargeType as ExtraChargeInput["charge_type"],
            amount_paise: rupeesToPaise(charge.amount),
            is_taxable: charge.chargeType === "security_deposit" ? false : charge.isTaxable,
            tax_rate_bps: charge.taxRateBps,
            is_tax_inclusive: charge.isTaxInclusive,
          }));
      }
      if (linesDirty) payload.lines = buildLines();

      const { error: apiError } = await api.PATCH("/api/v1/m/{merchant_id}/orders/{order_id}", {
        params: { path: { merchant_id: merchantId, order_id: order.id } },
        body: payload,
      });
      if (apiError) throw apiError;
      await queryClient.invalidateQueries();
      onOpenChange(false);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AdaptiveSheet
      open={open}
      onOpenChange={onOpenChange}
      title="Edit order"
      description="Change items, discount, delivery or notes. Stock and dues update automatically."
      desktop="drawer"
      footer={
        <Button className="w-full" size="lg" loading={busy} onClick={() => void save()}>
          Save changes
        </Button>
      }
    >
      <div className="space-y-4 pb-2">
        <section className="space-y-2">
          <p className="text-[13px] font-medium text-ink-secondary">Items</p>
          {lines.map((line) => (
            <div key={line.key} className="rounded-xl border border-border-subtle p-2.5">
              <div className="flex items-center justify-between gap-2">
                {line.itemId ? (
                  <p className="min-w-0 truncate text-[15px]">{line.name}</p>
                ) : (
                  <div className="min-w-0 flex-1">
                    <TextInput
                      aria-label="Custom item name"
                      placeholder="Custom item"
                      value={line.name}
                      disabled={!canPrice}
                      onChange={(event) => updateLine(line.key, { name: event.target.value })}
                    />
                  </div>
                )}
                {canEditLines ? (
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Remove ${line.name}`}
                    disabled={lines.length <= 1}
                    onClick={() => removeLine(line.key)}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                ) : null}
              </div>
              <div className="mt-2 flex items-end gap-2">
                <div className="w-24">
                  <TextInput
                    label="Qty"
                    inputMode="decimal"
                    value={line.qty}
                    disabled={!canEditLines}
                    onChange={(event) => updateLine(line.key, { qty: event.target.value })}
                  />
                </div>
                {canPrice ? (
                  <div className="min-w-0 flex-1">
                    <MoneyInput
                      label="Unit price"
                      hint={line.itemId ? "catalog if blank" : undefined}
                      placeholder="0"
                      value={line.unitPrice}
                      onChange={(event) =>
                        updateLine(line.key, { unitPrice: event.target.value })
                      }
                    />
                  </div>
                ) : (
                  <p className="pb-3 text-[13px] text-ink-muted">
                    {line.unitPrice ? `₹${line.unitPrice}` : "Catalog price"}
                  </p>
                )}
              </div>
            </div>
          ))}
          {!canEditLines ? (
            <p className="rounded-xl bg-attention-50 px-3 py-2 text-[13px] text-attention-700">
              This order has a custom-priced item. Ask a manager to edit the items.
            </p>
          ) : (
            <div className="flex items-end gap-2">
              <div className="min-w-0 flex-1">
                <Select
                  label="Add item"
                  value={newItemId}
                  onChange={(event) => setNewItemId(event.target.value)}
                >
                  <option value="">Choose item…</option>
                  {activeItems.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                      {item.base_price_paise
                        ? ` · ₹${(item.base_price_paise / 100).toFixed(0)}`
                        : ""}
                    </option>
                  ))}
                </Select>
              </div>
              <Button
                variant="secondary"
                leading={<Plus className="h-4 w-4" />}
                disabled={!newItemId}
                onClick={addLine}
              >
                Add
              </Button>
            </div>
          )}
        </section>

        {canPrice ? (
          <section className="space-y-2">
            <p className="text-[13px] font-medium text-ink-secondary">Discount</p>
            <Select
              label="Type"
              value={discountType}
              onChange={(event) => setDiscountType(event.target.value)}
            >
              <option value="none">No discount</option>
              <option value="flat">Flat amount</option>
              <option value="percent">Percent</option>
            </Select>
            {discountType === "flat" ? (
              <MoneyInput
                label="Discount amount"
                placeholder="0"
                value={discountValue}
                onChange={(event) => setDiscountValue(event.target.value)}
              />
            ) : null}
            {discountType === "percent" ? (
              <TextInput
                label="Discount %"
                inputMode="decimal"
                value={discountValue}
                onChange={(event) => setDiscountValue(event.target.value)}
              />
            ) : null}
            {discountType !== "none" ? (
              <TextInput
                label="Discount label"
                hint="optional"
                placeholder="Festive offer"
                value={discountLabel}
                onChange={(event) => setDiscountLabel(event.target.value)}
              />
            ) : null}
          </section>
        ) : null}

        {canPrice ? (
          <section className="space-y-2">
            <p className="text-[13px] font-medium text-ink-secondary">Extra charges</p>
            {charges.map((charge) => (
              <div key={charge.key} className="flex items-end gap-2">
                <div className="min-w-0 flex-1 space-y-2">
                  <TextInput
                    label="Label"
                    placeholder="Delivery"
                    value={charge.label}
                    onChange={(event) => patchCharge(charge.key, { label: event.target.value })}
                  />
                  <div className="flex gap-2">
                    <div className="min-w-0 flex-1">
                      <Select
                        label="Type"
                        value={charge.chargeType}
                        onChange={(event) =>
                          patchCharge(charge.key, { chargeType: event.target.value })
                        }
                      >
                        {chargeTypes.map((type) => (
                          <option key={type} value={type}>
                            {type.replace(/_/g, " ")}
                          </option>
                        ))}
                      </Select>
                    </div>
                    <div className="w-28">
                      <MoneyInput
                        label="Amount"
                        placeholder="0"
                        value={charge.amount}
                        onChange={(event) =>
                          patchCharge(charge.key, { amount: event.target.value })
                        }
                      />
                    </div>
                  </div>
                </div>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="Remove charge"
                  onClick={() =>
                    setCharges((current) => current.filter((row) => row.key !== charge.key))
                  }
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            ))}
            <Button variant="secondary" className="w-full" onClick={addCharge}>
              <Plus className="h-4 w-4" /> Add charge
            </Button>
          </section>
        ) : null}

        <section className="space-y-2">
          <Select
            label="Fulfillment"
            value={fulfillment}
            onChange={(event) => setFulfillment(event.target.value)}
          >
            <option value="">Not set</option>
            <option value="at_my_place">Customer picks up</option>
            <option value="at_your_place">Deliver to customer</option>
            <option value="online_remote">Online / remote</option>
          </Select>
          <TextArea
            label="Order note (from customer)"
            placeholder="What the customer asked for this order"
            value={customerNote}
            onChange={(event) => setCustomerNote(event.target.value)}
          />
          <TextArea
            label="Internal note"
            hint="only your team"
            placeholder="Pack carefully"
            value={internalNote}
            onChange={(event) => setInternalNote(event.target.value)}
          />
        </section>

        {error ? (
          <p className="rounded-xl bg-danger-50 px-3 py-2 text-[13px] text-danger-700">{error}</p>
        ) : null}
      </div>
    </AdaptiveSheet>
  );
}
