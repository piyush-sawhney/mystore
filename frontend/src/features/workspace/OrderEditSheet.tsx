import { useQueryClient } from "@tanstack/react-query";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";

import { api, errorMessage } from "../../api/client";
import type { components } from "../../api/schema";
import { useAuth } from "../../auth/AuthProvider";
import { AccordionSection } from "../../components/ui/AccordionSection";
import { AdaptiveSheet } from "../../components/ui/AdaptiveSheet";
import { Button } from "../../components/ui/Button";
import { SectionTitle } from "../../components/ui/SectionTitle";
import {
  DateInput,
  MoneyInput,
  Segmented,
  Select,
  TextArea,
  TextInput,
} from "../../components/ui/Field";
import { LoadMore } from "../../components/ui/LoadMore";
import { SlotPicker } from "../../components/ui/SlotPicker";
import { paiseToRupees, rupeesToPaise } from "../../lib/money";
import { cn, formatDateTime } from "../../lib/utils";
import {
  useGstEnabled,
  useItemDetail,
  useItems,
  useWorkspace,
  type ModifierGroupRow,
  type OrderDetailRow,
} from "./hooks";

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
  preferredDate: string | null;
  preferredWindow: string | null;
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
  /** Suggested HSN/SAC + GST slab per charge type; the merchant can override. */
  hsnSacCode: string;
  /** Percent as typed ("18", "5"), converted to basis points on save. */
  taxRate: string;
  isTaxable: boolean;
  isTaxInclusive: boolean;
}

const chargeTypes = [
  { value: "delivery", label: "Delivery", hsn: "9968", rate: 18, taxable: true },
  { value: "packaging", label: "Packaging", hsn: "9985", rate: 18, taxable: true },
  { value: "service_fee", label: "Service fee", hsn: "9983", rate: 18, taxable: true },
  { value: "security_deposit", label: "Security deposit", hsn: "", rate: 0, taxable: false },
  { value: "custom", label: "Custom", hsn: "", rate: 18, taxable: true },
  { value: "other", label: "Other", hsn: "", rate: 18, taxable: true },
] as const;

export function chargeDefaults(type: string) {
  return chargeTypes.find((entry) => entry.value === type) ?? chargeTypes[5];
}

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
  const [itemSearch, setItemSearch] = useState("");
  const { data: itemsData, hasNext, loadingMore, loadMore } = useItems(
    merchantId,
    open,
    itemSearch,
  );
  const gstEnabled = useGstEnabled(merchantId);

  const canPrice = membership?.role === "owner" || membership?.role === "manager";
  const activeItems = (itemsData?.items ?? []).filter((item) => item.visibility !== "archived");

  const [lines, setLines] = useState<EditLine[]>([]);
  const [linesDirty, setLinesDirty] = useState(false);
  /** Which line's option panel is open; new lines open theirs automatically. */
  const [optionsLineKey, setOptionsLineKey] = useState<string | null>(null);
  const [discountType, setDiscountType] = useState("none");
  const [discountValue, setDiscountValue] = useState("");
  const [discountLabel, setDiscountLabel] = useState("");
  const [roundOff, setRoundOff] = useState("");
  const [charges, setCharges] = useState<ExtraChargeRow[]>([]);
  /** Red inline hints only after a save attempt, not while typing. */
  const [chargeErrors, setChargeErrors] = useState(false);
  const [fulfillment, setFulfillment] = useState("");
  const [fulfillmentDate, setFulfillmentDate] = useState("");
  const [customerNote, setCustomerNote] = useState("");
  const [customerInternalNote, setCustomerInternalNote] = useState("");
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
          schedulingMode: booking?.timing_mode ?? "none",
          startsAt: booking?.starts_at ?? null,
          endsAt: booking?.ends_at ?? null,
          preferredDate: item.preferred_date ?? null,
          preferredWindow: item.preferred_window ?? null,
          preferredLabel: booking?.preferred_label ?? null,
          scheduleLabel: booking?.schedule_label ?? null,
          taxRateBps: item.tax_rate_bps ?? null,
          hsnSacCode: item.hsn_sac_code ?? null,
        };
      }),
    );
    setLinesDirty(false);
    setOptionsLineKey(null);
    setDiscountType(order.discount_type ?? "none");
    setDiscountValue(
      order.discount_type === "percent"
        ? String(Number(order.discount_value ?? 0) / 100)
        : paiseToRupees(Number(order.discount_value ?? 0)),
    );
    setDiscountLabel(order.discount_label ?? "");
    setRoundOff(order.round_off_paise ? paiseToRupees(Number(order.round_off_paise)) : "");
    setCharges(
      (order.extra_charges ?? []).map((charge, index) => ({
        key: `charge-${index}`,
        label: String(charge.label ?? ""),
        chargeType: String(charge.charge_type ?? "other"),
        amount: paiseToRupees(Number(charge.amount_paise ?? 0)),
        hsnSacCode: String(charge.hsn_sac_code ?? ""),
        taxRate: charge.tax_rate_bps ? String(Number(charge.tax_rate_bps) / 100) : "",
        isTaxable: Boolean(charge.is_taxable ?? true),
        isTaxInclusive: Boolean(charge.is_tax_inclusive ?? true),
      })),
    );
    setFulfillment(order.fulfillment_mode ?? "");
    setFulfillmentDate(order.fulfillment_date ?? "");
    setCustomerNote(order.customer_note ?? "");
    setCustomerInternalNote(order.customer?.notes ?? "");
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

  const addLine = (itemId: string) => {
    const item = activeItems.find((entry) => entry.id === itemId);
    if (!item) return;
    const key = `new-${Date.now()}`;
    setLinesDirty(true);
    setOptionsLineKey(key);
    setLines((current) => [
      ...current,
      {
        key,
        itemId: item.id,
        variantId: null,
        name: item.name,
        itemType: item.item_type,
        qty: "1",
        unitPrice: "",
        lineDiscountPaise: 0,
        modifiers: [],
        customerNote: "",
        schedulingMode: item.timing_mode === "exact_slot" ? "exact_slot" : "none",
        startsAt: null,
        endsAt: null,
        preferredDate: null,
        preferredWindow: null,
        preferredLabel: null,
        scheduleLabel: null,
        taxRateBps: null,
        hsnSacCode: null,
      },
    ]);
  };

  const addCharge = () => {
    setChargeErrors(false);
    const defaults = chargeDefaults("other");
    setCharges((current) => [
      ...current,
      {
        key: `charge-${Date.now()}`,
        label: "",
        chargeType: "other",
        amount: "",
        hsnSacCode: gstEnabled ? defaults.hsn : "",
        taxRate: gstEnabled ? String(defaults.rate) : "",
        isTaxable: gstEnabled && defaults.taxable,
        isTaxInclusive: true,
      },
    ]);
  };

  const patchCharge = (key: string, patch: Partial<ExtraChargeRow>) => {
    setChargeErrors(false);
    setCharges((current) =>
      current.map((charge) => (charge.key === key ? { ...charge, ...patch } : charge)),
    );
  };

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
      const timingMode =
        line.schedulingMode === "exact_slot" || line.startsAt
          ? "exact_slot"
          : line.preferredDate
            ? "date_window"
            : "none";
      const payload: LineInput = {
        catalog_item_id: line.itemId,
        variant_id: line.variantId,
        name: line.itemId ? null : line.name.trim(),
        item_type: line.itemType as LineInput["item_type"],
        qty: Number(line.qty),
        line_discount_paise: line.lineDiscountPaise,
        selected_modifiers: modifiers as LineInput["selected_modifiers"],
        customer_note: line.customerNote.trim() || null,
        timing_mode: timingMode as LineInput["timing_mode"],
        preferred_label: line.preferredDate ?? line.preferredLabel,
        preferred_date: line.preferredDate,
        preferred_window:
          timingMode === "date_window"
            ? null
            : ((line.preferredWindow as LineInput["preferred_window"]) ?? null),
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

  const discountHint =
    discountType === "none"
      ? undefined
      : discountType === "percent"
        ? `${discountValue || 0}% off`
        : discountValue
          ? `₹${discountValue} off`
          : "Set amount";

  const save = async () => {
    if (!order) return;
    const invalidQty = lines.some((line) => !(Number(line.qty) > 0));
    if (linesDirty && invalidQty) {
      setError("Every item needs a quantity above zero.");
      return;
    }
    const missingSlot = lines.find(
      (line) => line.schedulingMode === "exact_slot" && !line.startsAt,
    );
    if (linesDirty && missingSlot) {
      setError(`Pick a time slot for ${missingSlot.name}.`);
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
    if (charges.some((charge) => !chargeIsValid(charge))) {
      setChargeErrors(true);
      setError("Every extra charge needs a label and an amount above zero.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const payload: OrderUpdate = {
        fulfillment_mode: (fulfillment || null) as OrderUpdate["fulfillment_mode"],
        fulfillment_date: fulfillmentDate || null,
        customer_note: customerNote.trim() || null,
      };
      if (canPrice) {
        payload.discount_type = discountType as OrderUpdate["discount_type"];
        payload.discount_value =
          discountType === "percent"
            ? Math.round(Number(discountValue || 0) * 100)
            : rupeesToPaise(discountValue);
        payload.discount_label = discountLabel.trim() || null;
        payload.round_off_paise =
          roundOff.trim() === "" ? null : rupeesToPaise(roundOff);
        payload.extra_charges = charges
          .filter((charge) => charge.label.trim())
          .map<ExtraChargeInput>((charge) => ({
            label: charge.label.trim(),
            charge_type: charge.chargeType as ExtraChargeInput["charge_type"],
            amount_paise: rupeesToPaise(charge.amount),
            is_taxable: charge.chargeType === "security_deposit" ? false : charge.isTaxable,
            tax_rate_bps: Math.round(Number(charge.taxRate || 0) * 100),
            is_tax_inclusive: charge.isTaxInclusive,
            hsn_sac_code: charge.hsnSacCode.trim() || null,
          }));
      }
      if (linesDirty) payload.lines = buildLines();

      const { error: apiError } = await api.PATCH("/api/v1/m/{merchant_id}/orders/{order_id}", {
        params: { path: { merchant_id: merchantId, order_id: order.id } },
        body: payload,
      });
      if (apiError) throw apiError;
      const customerId = order.customer?.id;
      const nextInternal = customerInternalNote.trim() || null;
      const previousInternal = order.customer?.notes?.trim() || null;
      if (customerId && nextInternal !== previousInternal) {
        const { error: customerError } = await api.PATCH(
          "/api/v1/m/{merchant_id}/customers/{customer_id}",
          {
            params: { path: { merchant_id: merchantId, customer_id: customerId } },
            body: { notes: nextInternal },
          },
        );
        if (customerError) throw customerError;
      }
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
      description="Change items, discount, delivery or notes."
      footer={
        <Button className="w-full" size="lg" loading={busy} onClick={() => void save()}>
          Save changes
        </Button>
      }
    >
      <div className="space-y-4 pb-2">
        <section className="space-y-2">
          <SectionTitle hint={`${lines.length} ${lines.length === 1 ? "item" : "items"}`}>
            Items
          </SectionTitle>
          <div className="spatial-card rounded-xl">
            {lines.map((line) => (
              <div
                key={line.key}
                className="border-b border-border-subtle p-1.5 last:border-0"
              >
                <div className="flex items-center gap-1.5">
                  {line.itemId ? (
                    <p className="min-w-0 flex-1 truncate pl-1 text-[14px]">{line.name}</p>
                  ) : (
                    <div className="min-w-0 flex-1">
                      <TextInput
                        aria-label="Custom item name"
                        placeholder="Enter item name"
                        className="h-9"
                        value={line.name}
                        disabled={!canPrice}
                        onChange={(event) =>
                          updateLine(line.key, { name: event.target.value })
                        }
                      />
                    </div>
                  )}
                  <div className="w-12 shrink-0">
                    <TextInput
                      aria-label={`Quantity for ${line.name}`}
                      inputMode="decimal"
                      className="h-9 px-2 text-center"
                      value={line.qty}
                      disabled={!canEditLines}
                      onChange={(event) => updateLine(line.key, { qty: event.target.value })}
                    />
                  </div>
                  <span className="shrink-0 text-[11px] text-ink-muted">×</span>
                  {canPrice ? (
                    <div className="w-20 shrink-0">
                      <MoneyInput
                        aria-label={`Unit price for ${line.name}`}
                        placeholder="0"
                        className="h-9 pl-7 text-sm font-normal"
                        value={line.unitPrice}
                        onChange={(event) =>
                          updateLine(line.key, { unitPrice: event.target.value })
                        }
                      />
                    </div>
                  ) : (
                    <p className="w-16 shrink-0 text-right text-[13px] text-ink-muted">
                      {line.unitPrice ? `₹${line.unitPrice}` : "Catalog"}
                    </p>
                  )}
                  {canEditLines ? (
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`Remove ${line.name}`}
                      className="h-9 w-9 min-h-9 min-w-9 shrink-0"
                      disabled={lines.length <= 1}
                      onClick={() => removeLine(line.key)}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  ) : null}
                </div>
                <LineOptions
                  merchantId={merchantId}
                  line={line}
                  open={optionsLineKey === line.key}
                  onToggle={() =>
                    setOptionsLineKey((current) => (current === line.key ? null : line.key))
                  }
                  onChange={(patch) => updateLine(line.key, patch)}
                />
              </div>
            ))}
          </div>
          {!canEditLines ? (
            <p className="spatial-banner rounded-xl bg-attention-50 border-attention-200 px-3 py-2 text-[13px] text-attention-700">
              This order has a custom-priced item. Ask a manager to edit the items.
            </p>
          ) : (
            <div className="space-y-1.5">
              <TextInput
                label="Find an item"
                placeholder="Search by name"
                value={itemSearch}
                onChange={(event) => setItemSearch(event.target.value)}
              />
              <Select
                aria-label="Add item"
                value=""
                onChange={(event) => {
                  if (event.target.value) addLine(event.target.value);
                }}
              >
                <option value="">＋ Add item…</option>
                {activeItems.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                    {item.base_price_paise
                      ? ` · ₹${(item.base_price_paise / 100).toFixed(0)}`
                      : ""}
                  </option>
                ))}
              </Select>
              <LoadMore
                shown={itemsData?.items.length ?? 0}
                total={itemsData?.total ?? 0}
                hasNext={Boolean(hasNext)}
                loading={loadingMore}
                onLoadMore={loadMore}
              />
            </div>
          )}
        </section>

        {canPrice ? (
          <section className="space-y-2">
            <SectionTitle hint={discountHint}>Discount</SectionTitle>
            <Segmented
              value={discountType}
              onChange={setDiscountType}
              options={[
                { value: "none", label: "None" },
                { value: "flat", label: "Flat" },
                { value: "percent", label: "Percent" },
              ]}
            />
            {discountType !== "none" ? (
              <div className="grid grid-cols-2 gap-2">
                {discountType === "flat" ? (
                  <MoneyInput
                    label="Amount"
                    placeholder="0"
                    value={discountValue}
                    onChange={(event) => setDiscountValue(event.target.value)}
                  />
                ) : (
                  <TextInput
                    label="Percent"
                    inputMode="decimal"
                    value={discountValue}
                    onChange={(event) => setDiscountValue(event.target.value)}
                  />
                )}
                <TextInput
                  label="Label"
                  hint="optional"
                  placeholder="Discount label"
                  value={discountLabel}
                  onChange={(event) => setDiscountLabel(event.target.value)}
                />
              </div>
            ) : null}
          </section>
        ) : null}

        {canPrice ? (
          <section className="space-y-2">
            <SectionTitle hint="cash adjustment">Round off</SectionTitle>
            <div className="flex flex-wrap gap-2">
              {(
                [
                  ["Round to ₹10", 1000],
                  ["Round to ₹1", 100],
                ] as const
              ).map(([label, step]) => (
                <button
                  key={label}
                  onClick={() => {
                    const base =
                      Number(order?.grand_total_paise ?? 0) -
                      Number(order?.round_off_paise ?? 0);
                    const target = Math.round(base / step) * step;
                    setRoundOff(paiseToRupees(target - base));
                  }}
                  className="spatial-chip min-h-11 rounded-full border border-border-subtle bg-surface px-3 text-[13px] font-medium text-ink-secondary hover:bg-surface-subtle"
                >
                  {label}
                </button>
              ))}
              <button
                onClick={() => setRoundOff("")}
                className="min-h-9 rounded-full px-3 text-[13px] text-ink-muted underline"
              >
                Clear
              </button>
            </div>
            <MoneyInput
              label="Adjustment"
              hint="negative gives change"
              placeholder="0"
              value={roundOff}
              onChange={(event) => setRoundOff(event.target.value)}
            />
          </section>
        ) : null}

        {canPrice ? (
          <AccordionSection
            title="Extra charges"
            hint={charges.length ? `${charges.length} added` : undefined}
            defaultOpen={charges.length > 0}
          >
            {gstEnabled ? (
              <p className="text-[11px] leading-snug text-ink-muted">
                GST applies to charges too. HSN/SAC and the slab are filled from the
                charge type - edit them if your accountant uses different codes.
              </p>
            ) : null}
            {charges.map((charge) => {
              const invalid = chargeErrors && !chargeIsValid(charge);
              return (
                <div key={charge.key} className="flex items-start gap-2">
                  <div className="min-w-0 flex-1 space-y-2">
                    <TextInput
                      label="Label"
                      placeholder="Charge label"
                      required
                      aria-invalid={invalid || undefined}
                      className={cn(
                        invalid &&
                          "border-danger-200 focus:border-danger-700 focus:ring-danger-200",
                      )}
                      value={charge.label}
                      onChange={(event) =>
                        patchCharge(charge.key, { label: event.target.value })
                      }
                    />
                    <div className="flex gap-2">
                      <div className="min-w-0 flex-1">
                        <Select
                          label="Type"
                          required
                          value={charge.chargeType}
                          onChange={(event) => {
                            const next = chargeDefaults(event.target.value);
                            patchCharge(charge.key, {
                              chargeType: event.target.value,
                              hsnSacCode: gstEnabled ? next.hsn : "",
                              taxRate: gstEnabled ? String(next.rate) : "",
                              isTaxable: gstEnabled && next.taxable,
                            });
                          }}
                        >
                          {chargeTypes.map((type) => (
                            <option key={type.value} value={type.value}>
                              {type.label}
                            </option>
                          ))}
                        </Select>
                      </div>
                      <div className="w-28">
                        <MoneyInput
                          label="Amount"
                          placeholder="0"
                          required
                          aria-invalid={invalid || undefined}
                          className={cn(
                            invalid &&
                              "border-danger-200 focus:border-danger-700 focus:ring-danger-200",
                          )}
                          value={charge.amount}
                          onChange={(event) =>
                            patchCharge(charge.key, { amount: event.target.value })
                          }
                        />
                      </div>
                    </div>
                    {gstEnabled ? (
                      <div className="grid grid-cols-2 gap-2">
                        <TextInput
                          label="HSN / SAC"
                          placeholder="Enter HSN/SAC"
                          value={charge.hsnSacCode}
                          onChange={(event) =>
                            patchCharge(charge.key, { hsnSacCode: event.target.value })
                          }
                        />
                        <TextInput
                          label="GST %"
                          inputMode="decimal"
                          placeholder="GST %"
                          value={charge.taxRate}
                          onChange={(event) =>
                            patchCharge(charge.key, {
                              taxRate: event.target.value,
                              isTaxable:
                                charge.chargeType !== "security_deposit" &&
                                Number(event.target.value) > 0,
                            })
                          }
                        />
                      </div>
                    ) : null}
                    {invalid ? (
                      <p className="text-[11px] text-danger-700">
                        Label and an amount above zero are required.
                      </p>
                    ) : null}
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
              );
            })}
            <Button variant="secondary" className="w-full" onClick={addCharge}>
              <Plus className="h-4 w-4" /> Add charge
            </Button>
          </AccordionSection>
        ) : null}

        <section className="space-y-2">
          <SectionTitle>Delivery</SectionTitle>
          <Segmented
            value={fulfillment}
            onChange={(value) =>
              // Tapping the active mode clears it - one click each way.
              setFulfillment((current) => (current === value ? "" : value))
            }
            options={[
              { value: "at_my_place", label: "Pickup" },
              { value: "at_your_place", label: "Delivery" },
              { value: "online_remote", label: "Online" },
            ]}
          />
          <DateInput
            label={
              fulfillment === "at_my_place"
                ? "Pickup date"
                : fulfillment === "at_your_place"
                  ? "Delivery date"
                  : "Date"
            }
            hint="optional"
            value={fulfillmentDate}
            onChange={(event) => setFulfillmentDate(event.target.value)}
          />
        </section>

        <section className="space-y-2">
          <SectionTitle>Notes</SectionTitle>
          <TextArea
            label="Order Note"
            hint="this order only"
            rows={2}
            placeholder="What the customer asked for this order"
            value={customerNote}
            onChange={(event) => setCustomerNote(event.target.value)}
          />
          <TextArea
            label="Customer Note (internal)"
            hint={order?.customer ? "all orders · team only" : "needs a customer"}
            rows={2}
            placeholder="Preferences, follow-up, anything the team should know"
            value={customerInternalNote}
            disabled={!order?.customer}
            onChange={(event) => setCustomerInternalNote(event.target.value)}
          />
        </section>

        {error ? (
          <p className="spatial-banner rounded-xl bg-danger-50 border-danger-200 px-3 py-2 text-[13px] text-danger-700">{error}</p>
        ) : null}
      </div>
    </AdaptiveSheet>
  );
}

/**
 * Variant + add-on editor for one order line. The catalog detail is fetched
 * lazily per item and cached, so the order list endpoint stays lean.
 */
function LineOptions({
  merchantId,
  line,
  open,
  onToggle,
  onChange,
}: {
  merchantId: string;
  line: EditLine;
  open: boolean;
  onToggle: () => void;
  onChange: (patch: Partial<EditLine>) => void;
}) {
  const { data: detail } = useItemDetail(merchantId, line.itemId);
  const variants = (detail?.variants ?? []).filter((variant) => variant.is_active !== false);
  const groups = (detail?.modifier_groups ?? [])
    .filter((group) => group.is_active !== false)
    .map((group) => ({
      ...group,
      options: group.options.filter((option) => option.is_active !== false),
    }))
    .filter((group) => group.options.length > 0);
  const itemScheduling = detail?.timing_mode ?? "none";
  const selected = optionIdsFor(groups, line.modifiers);
  const chosen = groups.flatMap((group) =>
    group.options.filter((option) => selected.has(option.id)),
  );
  const variant = variants.find((entry) => entry.id === line.variantId) ?? null;
  const summary = [variant?.label, ...chosen.map((option) => option.label)]
    .filter(Boolean)
    .join(" · ");
  const summaryText =
    summary ||
    (variants.length
      ? "Choose option"
      : groups.length
        ? "Choose extras"
        : itemScheduling === "exact_slot"
          ? line.startsAt
            ? formatDateTime(line.startsAt)
            : "Pick a time"
          : line.preferredDate
            ? `Delivery: ${line.preferredDate}`
            : "");
  const missingVariant = variants.length > 0 && !variant;
  const missingGroup = groups.some((group) => {
    const count = group.options.filter((option) => selected.has(option.id)).length;
    return group.is_required && count < Math.max(group.min_select, 1);
  });

  const apply = (nextIds: Set<string>, variantId: string | null) => {
    const nextModifiers = groups.flatMap((group) =>
      group.options
        .filter((option) => nextIds.has(option.id))
        .map((option) => ({
          option_id: option.id,
          group_name: group.name,
          option_label: option.label,
          price_delta_paise: Number(option.price_delta_paise ?? 0),
        })),
    );
    const nextVariant = variants.find((entry) => entry.id === variantId) ?? null;
    const base = nextVariant?.price_paise ?? detail?.base_price_paise ?? null;
    const delta = nextModifiers.reduce(
      (sum, modifier) => sum + Number(modifier.price_delta_paise),
      0,
    );
    onChange({
      modifiers: nextModifiers,
      variantId,
      ...(base != null ? { unitPrice: paiseToRupees(base + delta) } : {}),
    });
  };

  const toggleOption = (group: ModifierGroupRow, optionId: string) => {
    const next = new Set(selected);
    if (next.has(optionId)) {
      next.delete(optionId);
    } else {
      if (group.selection_type === "single") {
        for (const option of group.options) next.delete(option.id);
      } else if (
        group.max_select &&
        group.options.filter((option) => next.has(option.id)).length >= group.max_select
      ) {
        return;
      }
      next.add(optionId);
    }
    apply(next, line.variantId);
  };

  return (
    <div className="border-t border-border-subtle">
      {variants.length || groups.length ? (
        <button
          type="button"
          onClick={onToggle}
          className="flex w-full items-center gap-1 px-2 py-1 text-left text-[11px] text-ink-muted hover:text-ink-secondary"
        >
          <span
            className={cn(
              "min-w-0 flex-1 truncate",
              !summary && "italic",
              (missingVariant || missingGroup) && "font-medium text-attention-700",
            )}
          >
            {summaryText}
          </span>
          <Pencil className="h-3 w-3 shrink-0" />
        </button>
      ) : null}
      {open && (variants.length || groups.length) ? (
        <div className="space-y-2 px-2 pb-2">
          {variants.length ? (
            <div>
              <p className="mb-1 text-[11px] font-medium text-ink-secondary">Option</p>
              <div className="flex flex-wrap gap-1">
                {variants.map((entry) => {
                  const active = entry.id === line.variantId;
                  return (
                    <button
                      key={entry.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => apply(selected, entry.id)}
                      className={cn(
                        "rounded-full border px-2 py-0.5 text-[11px] font-medium transition-colors",
                        active
                          ? "border-brand-600 bg-brand-50 text-brand-700"
                          : "border-border-strong bg-surface text-ink-secondary hover:bg-surface-subtle",
                      )}
                    >
                      {entry.label}
                      {entry.price_paise != null ? ` · ₹${entry.price_paise / 100}` : ""}
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}
          {groups.map((group) => {
            const chosenInGroup = group.options.filter((option) =>
              selected.has(option.id),
            ).length;
            const short =
              group.is_required && chosenInGroup < Math.max(group.min_select, 1);
            return (
              <div key={group.id}>
                <p className="mb-1 flex items-baseline justify-between gap-2 text-[11px] font-medium text-ink-secondary">
                  <span className="truncate">{group.name}</span>
                  <span
                    className={cn(
                      "shrink-0 font-normal",
                      short ? "text-attention-700" : "text-ink-muted",
                    )}
                  >
                    {short
                      ? `choose ${Math.max(group.min_select, 1)}`
                      : group.selection_type === "single"
                        ? "choose 1"
                        : group.max_select
                          ? `up to ${group.max_select}`
                          : "optional"}
                  </span>
                </p>
                <div className="flex flex-wrap gap-1">
                  {group.options.map((option) => {
                    const active = selected.has(option.id);
                    const delta = Number(option.price_delta_paise ?? 0);
                    return (
                      <button
                        key={option.id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => toggleOption(group, option.id)}
                        className={cn(
                          "rounded-full border px-2 py-0.5 text-[11px] font-medium transition-colors",
                          active
                            ? "border-brand-600 bg-brand-50 text-brand-700"
                            : "border-border-strong bg-surface text-ink-secondary hover:bg-surface-subtle",
                        )}
                      >
                        {option.label}
                        {delta ? ` +₹${delta / 100}` : ""}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      ) : null}
      {itemScheduling === "exact_slot" && line.itemId ? (
        <div className="px-2 pb-2">
          <p className="mb-1 text-[11px] font-medium text-ink-secondary">Time slot</p>
          <SlotPicker
            merchantId={merchantId}
            itemId={line.itemId}
            variantId={line.variantId}
            modifierIds={line.modifiers
              .map((modifier) =>
                modifier && typeof modifier === "object"
                  ? String((modifier as Record<string, unknown>).option_id ?? "")
                  : "",
              )
              .filter(Boolean)}
            qty={Math.max(1, Math.round(Number(line.qty) || 1))}
            value={
              line.startsAt && line.endsAt
                ? { startsAt: line.startsAt, endsAt: line.endsAt }
                : null
            }
            onChange={(slot) =>
              onChange({
                schedulingMode: "exact_slot",
                startsAt: slot?.startsAt ?? null,
                endsAt: slot?.endsAt ?? null,
              })
            }
          />
        </div>
      ) : null}
      <div className="px-2 pb-2">
        <TextInput
          label="Delivery date"
          hint="optional"
          type="date"
          className="h-9"
          value={line.preferredDate ?? ""}
          onChange={(event) =>
            onChange({
              schedulingMode:
                line.startsAt || itemScheduling === "exact_slot"
                  ? "exact_slot"
                  : event.target.value
                    ? "date_window"
                    : "none",
              preferredDate: event.target.value || null,
              preferredLabel: event.target.value || null,
              preferredWindow: null,
            })
          }
        />
      </div>
    </div>
  );
}

/** A charge is only saved with a label and a positive amount. */
function chargeIsValid(charge: ExtraChargeRow): boolean {
  return charge.label.trim() !== "" && rupeesToPaise(charge.amount) > 0;
}

/** Rebuild the chosen option-id set from stored snapshots (ids or labels). */
function optionIdsFor(groups: ModifierGroupRow[], modifiers: unknown[]): Set<string> {
  const ids = new Set<string>();
  const snapshots = modifiers.filter(
    (entry): entry is Record<string, unknown> =>
      Boolean(entry) && typeof entry === "object",
  );
  for (const group of groups) {
    for (const option of group.options) {
      const match = snapshots.some(
        (snapshot) =>
          snapshot.option_id === option.id ||
          (snapshot.group_name === group.name && snapshot.option_label === option.label),
      );
      if (match) ids.add(option.id);
    }
  }
  return ids;
}
