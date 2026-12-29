import { Plus, Trash2 } from "lucide-react";

import { AccordionSection } from "../ui/AccordionSection";
import { Button } from "../ui/Button";
import { MoneyInput, Segmented, Select, TextArea, TextInput } from "../ui/Field";
import { formatPaise, paiseToRupees } from "../../lib/money";
import { cn } from "../../lib/utils";
import {
  CHARGE_TYPES,
  chargeIsValid,
  chargeTypeDefaults,
  emptyDraftCharge,
  roundOffPaise,
} from "./draft";
import type {
  ChargeType,
  OrderComposerCapabilities,
  OrderComposerIssue,
  OrderDraft,
  OrderDraftCharge,
} from "./types";

export interface OrderExtrasSectionProps {
  draft: OrderDraft;
  capabilities: OrderComposerCapabilities;
  issues: OrderComposerIssue[];
  /** Current grand total (with round-off), used by the round chips. */
  grandTotalPaise: number;
  onChange: (patch: Partial<OrderDraft>) => void;
}

export function OrderExtrasSection({
  draft,
  capabilities,
  issues,
  grandTotalPaise,
  onChange,
}: OrderExtrasSectionProps) {
  const chargeIssues = issues.filter((issue) => issue.section === "charges");

  const updateCharge = (key: string, patch: Partial<OrderDraftCharge>) => {
    onChange({
      charges: draft.charges.map((charge) =>
        charge.key === key ? { ...charge, ...patch } : charge,
      ),
    });
  };

  const addCharge = () => {
    const defaults = chargeTypeDefaults("other");
    onChange({
      charges: [
        ...draft.charges,
        {
          ...emptyDraftCharge(),
          hsnSacCode: capabilities.gstEnabled ? defaults.hsn : "",
          taxRate: capabilities.gstEnabled ? String(defaults.rate) : "",
          isTaxable: capabilities.gstEnabled && defaults.taxable,
        },
      ],
    });
  };

  const removeCharge = (key: string) => {
    onChange({ charges: draft.charges.filter((charge) => charge.key !== key) });
  };

  const applyRound = (step: number) => {
    const base = grandTotalPaise - roundOffPaise(draft);
    const target = Math.round(base / step) * step;
    onChange({ roundOff: paiseToRupees(target - base) });
  };

  const discountHint =
    draft.discountType === "none"
      ? undefined
      : draft.discountType === "percent"
        ? `${draft.discountValue || 0}% off`
        : draft.discountValue
          ? `₹${draft.discountValue} off`
          : "Set amount";

  return (
    <section className="space-y-3" aria-label="Delivery, discount and charges">
      <div className="space-y-1.5">
        <p className="spatial-label">Delivery</p>
        <Segmented
          value={draft.fulfillmentMode}
          onChange={(value) =>
            onChange({
              fulfillmentMode: draft.fulfillmentMode === value ? "" : value,
            })
          }
          options={[
            { value: "at_my_place", label: "Pickup" },
            { value: "at_your_place", label: "Delivery" },
            { value: "online_remote", label: "Online" },
          ]}
        />
      </div>

      {capabilities.canPrice ? (
        <AccordionSection
          title="Discount, charges & round off"
          hint={[
            discountHint,
            draft.charges.length
              ? `${draft.charges.length} charge${draft.charges.length === 1 ? "" : "s"}`
              : null,
            draft.roundOff ? `Round ${draft.roundOff}` : null,
          ]
            .filter(Boolean)
            .join(" · ") || undefined}
          defaultOpen={draft.charges.length > 0}
        >
          <div className="space-y-3 pb-3">
            <div className="space-y-2">
              <Segmented
                label="Discount"
                value={draft.discountType}
                onChange={(value) => onChange({ discountType: value })}
                options={[
                  { value: "none", label: "None" },
                  { value: "flat", label: "Flat ₹" },
                  { value: "percent", label: "Percent %" },
                ]}
              />
              {draft.discountType !== "none" ? (
                <div className="grid grid-cols-2 gap-2">
                  {draft.discountType === "flat" ? (
                    <MoneyInput
                      label="Amount (₹)"
                      placeholder="0"
                      value={draft.discountValue}
                      onChange={(event) => onChange({ discountValue: event.target.value })}
                    />
                  ) : (
                    <TextInput
                      label="Percent %"
                      inputMode="decimal"
                      placeholder="0"
                      value={draft.discountValue}
                      onChange={(event) => onChange({ discountValue: event.target.value })}
                    />
                  )}
                  <TextInput
                    label="Label"
                    hint="optional"
                    placeholder="Discount label"
                    value={draft.discountLabel}
                    onChange={(event) => onChange({ discountLabel: event.target.value })}
                  />
                </div>
              ) : null}
            </div>

            <div className="space-y-2">
              <p className="spatial-label">
                Extra charges
                {capabilities.gstEnabled ? (
                  <span className="ml-1 font-normal text-ink-muted">· HSN &amp; GST are filled by type</span>
                ) : null}
              </p>
              {draft.charges.map((charge) => {
                const invalid = !chargeIsValid(charge);
                return (
                  <div
                    key={charge.key}
                    className="spatial-inset space-y-2 rounded-xl p-2.5"
                  >
                    <div className="flex items-start gap-2">
                      <div className="min-w-0 flex-1">
                        <TextInput
                          label="Label"
                          placeholder="Charge label"
                          required
                          aria-invalid={invalid || undefined}
                          className={cn(
                            invalid &&
                              "border-attention-200 focus:border-attention-700 focus:ring-attention-200",
                          )}
                          value={charge.label}
                          onChange={(event) =>
                            updateCharge(charge.key, { label: event.target.value })
                          }
                        />
                      </div>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label="Remove charge"
                        className="mt-5 h-9 w-9 min-h-9 min-w-9 shrink-0"
                        onClick={() => removeCharge(charge.key)}
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <Select
                          label="Type"
                          value={charge.chargeType}
                          onChange={(event) => {
                            const nextType = event.target.value as ChargeType;
                            const defaults = chargeTypeDefaults(nextType);
                            updateCharge(charge.key, {
                              chargeType: nextType,
                              hsnSacCode: capabilities.gstEnabled ? defaults.hsn : "",
                              taxRate: capabilities.gstEnabled ? String(defaults.rate) : "",
                              isTaxable: capabilities.gstEnabled && defaults.taxable,
                            });
                          }}
                        >
                          {CHARGE_TYPES.map((type) => (
                            <option key={type.value} value={type.value}>
                              {type.label}
                            </option>
                          ))}
                        </Select>
                      </div>
                      <MoneyInput
                        label="Amount (₹)"
                        placeholder="0"
                        required
                        aria-invalid={invalid || undefined}
                        value={charge.amount}
                        onChange={(event) =>
                          updateCharge(charge.key, { amount: event.target.value })
                        }
                      />
                    </div>
                    {capabilities.gstEnabled ? (
                      <div className="grid grid-cols-2 gap-2">
                        <TextInput
                          label="HSN / SAC"
                          placeholder="Enter HSN/SAC"
                          value={charge.hsnSacCode}
                          onChange={(event) =>
                            updateCharge(charge.key, { hsnSacCode: event.target.value })
                          }
                        />
                        <TextInput
                          label="GST %"
                          inputMode="decimal"
                          placeholder="GST %"
                          value={charge.taxRate}
                          onChange={(event) =>
                            updateCharge(charge.key, {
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
                      <p className="text-[11px] text-attention-700">
                        Label and an amount above zero are required.
                      </p>
                    ) : null}
                  </div>
                );
              })}
              <Button
                variant="secondary"
                className="w-full"
                leading={<Plus className="h-4 w-4" />}
                onClick={addCharge}
              >
                Add charge
              </Button>
            </div>

            <div className="space-y-2">
              <p className="spatial-label">Round off</p>
              <div className="flex flex-wrap gap-2">
                {(
                  [
                    ["Round to ₹10", 1000],
                    ["Round to ₹1", 100],
                  ] as const
                ).map(([label, step]) => (
                  <button
                    key={label}
                    type="button"
                    onClick={() => applyRound(step)}
                    className="spatial-chip min-h-9 rounded-full border border-border-subtle bg-surface px-3 text-[13px] font-medium text-ink-secondary"
                  >
                    {label}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => onChange({ roundOff: "" })}
                  className="min-h-9 rounded-full px-3 text-[13px] text-ink-muted underline"
                >
                  Clear
                </button>
              </div>
              <MoneyInput
                label="Adjustment (₹)"
                hint="negative gives change"
                placeholder="0"
                value={draft.roundOff}
                onChange={(event) => onChange({ roundOff: event.target.value })}
              />
              <p className="text-[11px] text-ink-muted">
                Leave empty for no adjustment. Current adjustment:{" "}
                {formatPaise(roundOffPaise(draft))}
              </p>
            </div>
          </div>
        </AccordionSection>
      ) : null}

      <div className="space-y-1.5">
        <TextArea
          label="Order note"
          hint="optional"
          rows={2}
          placeholder="Add a note for the order"
          value={draft.customerNote}
          onChange={(event) => onChange({ customerNote: event.target.value })}
        />
      </div>

      {chargeIssues.length > 0 ? (
        <ul className="space-y-1">
          {chargeIssues.map((issue, index) => (
            <li key={`${issue.code}-${index}`} className="text-[12px] text-attention-700">
              {issue.message}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
