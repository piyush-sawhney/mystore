import { AlertCircle, Plus } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { AccordionSection } from "../ui/AccordionSection";
import { AdaptiveSheet } from "../ui/AdaptiveSheet";
import { Button } from "../ui/Button";
import { MoneyInput, Segmented, Select, TextInput } from "../ui/Field";
import { SwitchRow } from "../ui/Switches";
import { formatPaise, paiseToRupees, rupeesToPaise } from "../../lib/money";
import {
  activeVariants,
  buildOrderPayload,
  emptyDraftLine,
  emptyOrderDraft,
  estimateOrderTotals,
  itemHasOptions,
  lineFromCatalogItem,
  linkCustomerToDraft,
  paymentModes,
  reconcileLineWithItem,
  validateOrderDraft,
} from "./draft";
import { OrderCustomerPicker } from "./OrderCustomerPicker";
import { OrderExtrasSection } from "./OrderExtrasSection";
import { OrderItemPickerSheet } from "./OrderItemPicker";
import { OrderLineCard } from "./OrderLineCard";
import { OrderTotalsCard } from "./OrderTotalsCard";
import type {
  OrderCatalogItem,
  OrderComposerGateway,
  OrderComposerIssue,
  OrderCustomerOption,
  OrderDraft,
  OrderPaymentMode,
  OrderPreviewResult,
  OrderSubmitResult,
} from "./types";

export interface OrderComposerSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  gateway: OrderComposerGateway;
  onCreated?: (result?: OrderSubmitResult) => void;
  title?: string;
  description?: string;
}

function itemSignature(item: OrderCatalogItem): string {
  return [
    item.id,
    item.name,
    item.basePricePaise ?? "",
    item.imageUrl ?? "",
    item.unitLabel ?? "",
    item.categoryId ?? "",
    item.pricingMode,
    item.fulfillmentType,
    item.timingMode,
    item.minQty,
    item.maxQty ?? "",
    item.qtyStep,
    item.maxQtyPerOrder ?? "",
    item.trackInventory,
    item.stockQty ?? "",
    item.isOutOfStock,
    item.variantCount,
    item.modifierGroupCount,
    item.recurringInterval ?? "",
    item.visibility,
    item.variants?.map((variant) => `${variant.id}:${variant.label}:${variant.pricePaise ?? ""}`).join(",") ?? "-",
    item.modifierGroups
      ?.map((group) => `${group.id}:${group.options.map((option) => option.id).join("+")}`)
      .join(",") ?? "-",
  ].join("|");
}

function itemNeedsDetail(item: OrderCatalogItem | null | undefined): boolean {
  if (!item) return false;
  return (
    item.variants === undefined &&
    (item.variantCount > 0 || item.modifierGroupCount > 0)
  );
}

/**
 * The one New Order flow used by both the signed-in workspace and the
 * browser-only local counter. Everything a draft can carry is edited here;
 * the surrounding page only adapts catalog/customers and saves.
 */
export function OrderComposerSheet({
  open,
  onOpenChange,
  gateway,
  onCreated,
  title = "New Order",
  description = "Add items, then save. Stock, slots and Khata update automatically.",
}: OrderComposerSheetProps) {
  const capabilities = gateway.capabilities;
  const [draft, setDraft] = useState<OrderDraft>(() => emptyOrderDraft());
  const draftRef = useRef(draft);
  const [catalogCache, setCatalogCache] = useState<Record<string, OrderCatalogItem>>({});
  const catalogSignatures = useRef(new Map<string, string>());
  const [detailsLoading, setDetailsLoading] = useState<Record<string, boolean>>({});
  const detailRequests = useRef(new Set<string>());
  const [pickerOpen, setPickerOpen] = useState(false);
  const [step, setStep] = useState<"customer" | "items" | "review">("customer");
  const [expandedLineKey, setExpandedLineKey] = useState<string | null>(null);
  const [previewState, setPreviewState] = useState<{
    key: string;
    result: OrderPreviewResult;
  } | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const previewRequest = useRef(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const applyDraft = useCallback((updater: (prev: OrderDraft) => OrderDraft) => {
    const next = updater(draftRef.current);
    draftRef.current = next;
    setDraft(next);
  }, []);

  useEffect(() => {
    if (open) setStep("customer");
  }, [open]);

  // Merge catalog rows (search pages, local items, loaded details) into a
  // cache so lines keep their item info even after the picker search changes.
  useEffect(() => {
    setCatalogCache((previous) => {
      const next = { ...previous };
      let changed = false;
      for (const incoming of gateway.items) {
        const signature = itemSignature(incoming);
        if (catalogSignatures.current.get(incoming.id) === signature) continue;
        const existing = previous[incoming.id];
        // Never let a lean list row erase variants/add-ons already loaded.
        if (existing?.variants !== undefined && incoming.variants === undefined) {
          continue;
        }
        catalogSignatures.current.set(incoming.id, signature);
        next[incoming.id] = incoming;
        changed = true;
      }
      return changed ? next : previous;
    });
  }, [gateway.items]);

  const itemsById = useMemo(
    () => new Map<string, OrderCatalogItem>(Object.entries(catalogCache)),
    [catalogCache],
  );

  const loadItemDetail = gateway.loadItemDetail;
  const loadDetail = useCallback(
    async (itemId: string) => {
      const loader = loadItemDetail;
      if (!loader || detailRequests.current.has(itemId)) return;
      detailRequests.current.add(itemId);
      setDetailsLoading((prev) => ({ ...prev, [itemId]: true }));
      try {
        const detail = await loader(itemId);
        if (detail) {
          catalogSignatures.current.set(detail.id, itemSignature(detail));
          setCatalogCache((prev) => ({
            ...prev,
            [itemId]: { ...(prev[itemId] ?? detail), ...detail },
          }));
          applyDraft((prev) => ({
            ...prev,
            lines: prev.lines.map((line) =>
              line.catalogItemId === itemId
                ? reconcileLineWithItem(line, detail)
                : line,
            ),
          }));
        }
      } catch {
        // Best effort: the server still validates on preview and save.
      } finally {
        detailRequests.current.delete(itemId);
        setDetailsLoading((prev) => ({ ...prev, [itemId]: false }));
      }
    },
    [loadItemDetail, applyDraft],
  );

  const payload = useMemo(
    () => buildOrderPayload(draft, capabilities),
    [draft, capabilities],
  );
  const payloadKey = useMemo(() => JSON.stringify(payload), [payload]);
  const payloadRef = useRef(payload);
  payloadRef.current = payload;
  const lineCount = draft.lines.length;

  useEffect(() => {
    const preview = gateway.preview;
    if (!open || !preview || lineCount === 0) {
      setPreviewState(null);
      setPreviewLoading(false);
      return;
    }
    const request = ++previewRequest.current;
    setPreviewLoading(true);
    const timer = setTimeout(() => {
      preview(payloadRef.current)
        .then((result) => {
          if (request !== previewRequest.current) return;
          if (result) setPreviewState({ key: payloadKey, result });
        })
        .catch(() => {
          // Preview is best-effort; submit shows the authoritative error.
        })
        .finally(() => {
          if (request === previewRequest.current) setPreviewLoading(false);
        });
    }, 300);
    return () => clearTimeout(timer);
  }, [open, payloadKey, lineCount, gateway.preview]);

  const previewLive =
    previewState !== null && previewState.key === payloadKey;

  const localIssues = useMemo(
    () => validateOrderDraft(draft, itemsById, capabilities),
    [draft, itemsById, capabilities],
  );

  const previewIssues = useMemo<OrderComposerIssue[]>(() => {
    if (!previewLive || !previewState) return [];
    return previewState.result.issues.map((issue) => ({
      code: issue.code,
      message: issue.message,
      lineKey:
        issue.line_index != null ? draft.lines[issue.line_index]?.key : undefined,
      section:
        issue.line_index != null
          ? "items"
          : issue.code === "CUSTOMER_BLOCKED"
            ? "customer"
            : "order",
    }));
  }, [previewLive, previewState, draft.lines]);

  const allIssues = useMemo(() => {
    const seen = new Set<string>();
    const list: OrderComposerIssue[] = [];
    for (const issue of [...localIssues, ...previewIssues]) {
      const key = `${issue.code}:${issue.lineKey ?? issue.section ?? "order"}`;
      if (seen.has(key)) continue;
      seen.add(key);
      list.push(issue);
    }
    return list;
  }, [localIssues, previewIssues]);

  const issuesByLine = useMemo(() => {
    const map = new Map<string, OrderComposerIssue[]>();
    for (const issue of allIssues) {
      if (!issue.lineKey) continue;
      const list = map.get(issue.lineKey) ?? [];
      list.push(issue);
      map.set(issue.lineKey, list);
    }
    return map;
  }, [allIssues]);

  const estimate = useMemo(() => estimateOrderTotals(draft, itemsById), [draft, itemsById]);
  const serverTotals = previewLive ? previewState?.result.totals : null;
  const totals = serverTotals ?? estimate;
  const hasServerPreview = Boolean(gateway.preview);
  const totalsLive = hasServerPreview ? Boolean(serverTotals) : true;
  const grandTotalPaise = Number(totals.grand_total_paise ?? 0);

  const addedCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const line of draft.lines) {
      if (!line.catalogItemId) continue;
      counts[line.catalogItemId] =
        (counts[line.catalogItemId] ?? 0) + (Number(line.qty) || 0);
    }
    return counts;
  }, [draft.lines]);

  const addCatalogItem = (item: OrderCatalogItem) => {
    const detail = catalogCache[item.id] ?? item;
    const mergeable =
      activeVariants(detail).length === 0 &&
      (detail.modifierGroups?.length ?? detail.modifierGroupCount) === 0 &&
      detail.timingMode === "none";
    const createdLine = lineFromCatalogItem(detail);
    let merged = false;
    applyDraft((prev) => {
      if (mergeable) {
        const existing = prev.lines.find(
          (line) =>
            line.catalogItemId === item.id &&
            line.modifiers.length === 0 &&
            line.timingMode === "none" &&
            !line.preferredDate &&
            !line.customerNote.trim() &&
            line.unitPricePaise === null,
        );
        if (existing) {
          merged = true;
          const step = detail.qtyStep > 0 ? detail.qtyStep : 1;
          let nextQty = (Number(existing.qty) || 0) + step;
          if (nextQty < detail.minQty) nextQty = detail.minQty;
          if (detail.maxQty !== null && nextQty > detail.maxQty) nextQty = detail.maxQty;
          return {
            ...prev,
            lines: prev.lines.map((line) =>
              line.key === existing.key ? { ...line, qty: String(nextQty) } : line,
            ),
          };
        }
      }
      return { ...prev, lines: [...prev.lines, createdLine] };
    });
    if (!merged) {
      if (itemHasOptions(detail)) setExpandedLineKey(createdLine.key);
      if (itemNeedsDetail(catalogCache[item.id] ?? item)) void loadDetail(item.id);
    }
  };

  const addCustomLine = () => {
    if (!capabilities.canPrice) return;
    const line = emptyDraftLine();
    applyDraft((prev) => ({ ...prev, lines: [...prev.lines, line] }));
    setExpandedLineKey(line.key);
  };

  const updateLine = (key: string, patch: Partial<OrderDraft["lines"][number]>) => {
    applyDraft((prev) => ({
      ...prev,
      lines: prev.lines.map((line) =>
        line.key === key ? { ...line, ...patch } : line,
      ),
    }));
  };

  const removeLine = (key: string) => {
    applyDraft((prev) => ({
      ...prev,
      lines: prev.lines.filter((line) => line.key !== key),
    }));
    if (expandedLineKey === key) setExpandedLineKey(null);
  };

  const toggleExpanded = (line: OrderDraft["lines"][number]) => {
    if (expandedLineKey === line.key) {
      setExpandedLineKey(null);
      return;
    }
    setExpandedLineKey(line.key);
    if (!line.catalogItemId) return;
    const item = itemsById.get(line.catalogItemId);
    if (itemNeedsDetail(item) || (item && item.variantCount > 0 && item.variants === undefined)) {
      void loadDetail(line.catalogItemId);
    }
  };

  const linkCustomer = (customer: OrderCustomerOption | null) => {
    applyDraft((prev) => linkCustomerToDraft(prev, customer));
  };

  const onItemsFilterChange = gateway.onItemsFilterChange;
  const handlePickerFilterChange = useCallback(
    (search: string, categoryId: string | null) => {
      onItemsFilterChange(search, categoryId);
    },
    [onItemsFilterChange],
  );

  const createItem = useCallback(
    async (input: { name: string; pricePaise: number }) => {
      if (!gateway.createItem) return;
      const created = await gateway.createItem(input);
      if (created) addCatalogItem(created);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [gateway, catalogCache, applyDraft],
  );

  const addItemFromFullFlow = async () => {
    const openNewItemFlow = gateway.openNewItemFlow;
    if (!openNewItemFlow) return;
    const created = await openNewItemFlow();
    if (!created) return;
    setCatalogCache((previous) =>
      previous[created.id] ? previous : { ...previous, [created.id]: created },
    );
    addCatalogItem(created);
    setPickerOpen(false);
  };

  const togglePayment = (enabled: boolean) => {
    applyDraft((prev) => ({
      ...prev,
      payment: {
        ...prev.payment,
        enabled,
        amount:
          enabled && !prev.payment.amount.trim()
            ? paiseToRupees(grandTotalPaise)
            : prev.payment.amount,
      },
    }));
  };

  const patchPayment = (patch: Partial<OrderDraft["payment"]>) => {
    applyDraft((prev) => ({ ...prev, payment: { ...prev.payment, ...patch } }));
  };

  const save = async () => {
    setError("");
    if (draft.lines.length === 0) {
      setError("Add at least one item.");
      return;
    }
    if (allIssues.length > 0) {
      setError(allIssues[0].message);
      return;
    }
    setBusy(true);
    try {
      const result = await gateway.submit(payload, draft);
      applyDraft(() => emptyOrderDraft());
      setPreviewState(null);
      setExpandedLineKey(null);
      setPickerOpen(false);
      setStep("customer");
      onOpenChange(false);
      onCreated?.(result ?? undefined);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save order.");
    } finally {
      setBusy(false);
    }
  };

  const handleOpenChange = (next: boolean) => {
    if (!next) setPickerOpen(false);
    onOpenChange(next);
  };

  const nonLineIssues = allIssues.filter(
    (issue) => !issue.lineKey && (issue.section === "order" || issue.section === "payment"),
  );
  const paymentIssues = allIssues.filter((issue) => issue.section === "payment");
  const paymentHint = draft.payment.enabled
    ? formatPaise(rupeesToPaise(draft.payment.amount))
    : "optional";

  return (
    <>
      <AdaptiveSheet
        open={open}
        onOpenChange={handleOpenChange}
        title={title}
        description={description}
        footer={
          <div className="space-y-2">
            {step === "review" && error ? (
              <p
                role="alert"
                className="spatial-banner rounded-xl border-danger-200 bg-danger-50 px-3 py-2 text-[13px] text-danger-700"
              >
                {error}
              </p>
            ) : null}
            {step === "customer" ? (
              <Button className="w-full" size="lg" onClick={() => setStep("items")}>
                Next: Add items
              </Button>
            ) : step === "items" ? (
              <div className="flex gap-2">
                <Button variant="secondary" size="lg" onClick={() => setStep("customer")}>
                  Back
                </Button>
                <Button
                  className="flex-1"
                  size="lg"
                  disabled={draft.lines.length === 0}
                  onClick={() => setStep("review")}
                >
                  Review &amp; save
                </Button>
              </div>
            ) : (
              <div className="flex gap-2">
                <Button variant="secondary" size="lg" onClick={() => setStep("items")}>
                  Back
                </Button>
                <Button
                  className="flex-1"
                  size="lg"
                  loading={busy}
                  disabled={draft.lines.length === 0}
                  onClick={() => void save()}
                >
                  {draft.accepted ? "Create order" : "Save as request"} ·{" "}
                  {formatPaise(grandTotalPaise)}
                </Button>
              </div>
            )}
          </div>
        }
      >
        <div className="space-y-4 pb-2">
          {step === "customer" ? (
            <>
              <div className="space-y-1">
                <p className="spatial-label">Step 1 of 3 · Customer</p>
                <p className="text-[12px] text-ink-muted">
                  Find an existing customer, create a new one, or continue as a walk-in.
                </p>
              </div>
              <OrderCustomerPicker
                draft={draft}
                capabilities={capabilities}
                grandTotalPaise={grandTotalPaise}
                searchCustomers={gateway.searchCustomers}
                createCustomer={gateway.createCustomer}
                onLink={linkCustomer}
                onPatch={(patch) => applyDraft((prev) => ({ ...prev, ...patch }))}
              />
            </>
          ) : null}

          {step === "items" ? (
            <section className="space-y-2" aria-label="Items">
            <div className="space-y-1">
              <p className="spatial-label">Step 2 of 3 · Items</p>
              <p className="text-[12px] text-ink-muted">
                Add from your catalog or create a new item. Tap an added item to choose
                its options.
              </p>
            </div>
            <div className="flex items-center justify-between gap-2">
              <h3 className="spatial-label">
                Items{draft.lines.length > 0 ? ` (${draft.lines.length})` : ""}
              </h3>
              <button
                type="button"
                onClick={() => setPickerOpen(true)}
                className="flex min-h-8 items-center gap-1 text-[13px] font-medium text-brand-700"
              >
                <Plus className="h-3.5 w-3.5" /> Add from catalog
              </button>
            </div>
            {draft.lines.length === 0 ? (
              <div className="spatial-inset rounded-xl border border-dashed border-border-strong px-3 py-4 text-center">
                <p className="text-[14px] text-ink-secondary">No items yet.</p>
                <p className="mt-0.5 text-[12px] text-ink-muted">
                  Tap “Add item” to pick from your catalog.
                </p>
              </div>
            ) : (
              <div className="space-y-2">
                {draft.lines.map((line) => (
                  <OrderLineCard
                    key={line.key}
                    line={line}
                    item={
                      line.catalogItemId
                        ? (itemsById.get(line.catalogItemId) ?? null)
                        : null
                    }
                    capabilities={capabilities}
                    issues={issuesByLine.get(line.key) ?? []}
                    expanded={expandedLineKey === line.key}
                    detailLoading={
                      line.catalogItemId
                        ? Boolean(detailsLoading[line.catalogItemId])
                        : false
                    }
                    onToggleExpanded={() => toggleExpanded(line)}
                    onChange={(patch) => updateLine(line.key, patch)}
                    onRemove={() => removeLine(line.key)}
                    canRemove
                  />
                ))}
              </div>
            )}
            <div className="flex gap-2">
              <Button
                variant="secondary"
                className="flex-1"
                leading={<Plus className="h-4 w-4" />}
                onClick={() => setPickerOpen(true)}
              >
                Add item
              </Button>
              {capabilities.canPrice ? (
                <Button
                  variant="secondary"
                  className="shrink-0"
                  leading={<Plus className="h-4 w-4" />}
                  onClick={addCustomLine}
                >
                  Custom item
                </Button>
              ) : null}
            </div>
            </section>
          ) : null}

          {step === "review" ? (
            <>
              <p className="spatial-label">Step 3 of 3 · Review &amp; save</p>
              <OrderExtrasSection
                draft={draft}
                capabilities={capabilities}
                issues={allIssues}
                grandTotalPaise={grandTotalPaise}
                onChange={(patch) => applyDraft((prev) => ({ ...prev, ...patch }))}
              />

          <div className="space-y-1.5">
            <p className="spatial-label">Save as</p>
            <Segmented
              value={draft.accepted ? "accepted" : "requested"}
              onChange={(value) =>
                applyDraft((prev) => ({ ...prev, accepted: value === "accepted" }))
              }
              options={[
                { value: "accepted", label: "Create order" },
                { value: "requested", label: "Save as request" },
              ]}
            />
            <p className="text-[12px] leading-snug text-ink-muted">
              {draft.accepted
                ? draft.customer
                  ? "Stock is deducted, the slot is confirmed and the total is added to the customer's Khata."
                  : "Stock is deducted and the slot is confirmed. Link a customer to track credit."
                : "Saved as a request: no stock, Khata or recurring plan changes until you accept it from Order Detail."}
            </p>
          </div>

          <OrderTotalsCard
            totals={totals}
            live={totalsLive}
            gstEnabled={capabilities.gstEnabled}
            accepted={draft.accepted}
            itemCount={draft.lines.length}
          />

          {previewLoading && hasServerPreview ? (
            <p className="text-[11px] text-ink-muted">Updating total…</p>
          ) : null}

          <AccordionSection title="Pay now" hint={paymentHint}>
            <div className="space-y-2 pb-3">
              <SwitchRow
                label="Payment received now"
                hint="Records a verified payment when you save the order"
                checked={draft.payment.enabled}
                tone="positive"
                onChange={togglePayment}
              />
              {draft.payment.enabled ? (
                <>
                  <div className="grid grid-cols-2 gap-2">
                    <MoneyInput
                      label="Amount received (₹)"
                      placeholder="0"
                      value={draft.payment.amount}
                      onChange={(event) =>
                        patchPayment({ amount: event.target.value })
                      }
                    />
                    <div>
                      <Select
                        label="Mode"
                        value={draft.payment.mode}
                        onChange={(event) =>
                          patchPayment({
                            mode: event.target.value as OrderPaymentMode,
                          })
                        }
                      >
                        {paymentModes().map((mode) => (
                          <option key={mode.value} value={mode.value}>
                            {mode.label}
                          </option>
                        ))}
                      </Select>
                    </div>
                  </div>
                  {draft.payment.mode === "upi" ||
                  draft.payment.mode === "bank_transfer" ? (
                    <TextInput
                      label="Reference / UTR"
                      hint="optional"
                      value={draft.payment.reference}
                      onChange={(event) =>
                        patchPayment({ reference: event.target.value })
                      }
                    />
                  ) : null}
                  <TextInput
                    label="Payment note"
                    hint="optional"
                    value={draft.payment.note}
                    onChange={(event) => patchPayment({ note: event.target.value })}
                  />
                  <button
                    type="button"
                    className="text-[12px] font-medium text-brand-700 underline"
                    onClick={() =>
                      patchPayment({ amount: paiseToRupees(grandTotalPaise) })
                    }
                  >
                    Use order total ({formatPaise(grandTotalPaise)})
                  </button>
                  {paymentIssues.length > 0 ? (
                    <p className="text-[12px] text-attention-700">
                      {paymentIssues[0].message}
                    </p>
                  ) : null}
                </>
              ) : null}
            </div>
          </AccordionSection>

              {nonLineIssues.length > 0 ? (
                <ul className="space-y-1">
                  {nonLineIssues.map((issue, index) => (
                    <li
                      key={`${issue.code}-${index}`}
                      className="flex items-start gap-1.5 text-[12px] text-attention-700"
                    >
                      <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      <span>{issue.message}</span>
                    </li>
                  ))}
                </ul>
              ) : null}
            </>
          ) : null}
        </div>
      </AdaptiveSheet>

      <OrderItemPickerSheet
        open={pickerOpen && open}
        onOpenChange={setPickerOpen}
        items={gateway.items}
        loading={gateway.itemsLoading}
        error={gateway.itemsError}
        categories={gateway.categories}
        onFilterChange={handlePickerFilterChange}
        total={gateway.itemsTotal}
        hasNext={gateway.itemsHasNext}
        loadingMore={gateway.itemsLoadingMore}
        onLoadMore={gateway.onLoadMoreItems}
        addedCounts={addedCounts}
        onAdd={addCatalogItem}
        onCreateItem={
          gateway.openNewItemFlow ? undefined : gateway.createItem ? createItem : undefined
        }
        onNewItem={gateway.openNewItemFlow ? addItemFromFullFlow : undefined}
      />
    </>
  );
}
