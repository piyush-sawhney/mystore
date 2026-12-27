import { useEffect, useState } from "react";

import { Button } from "../../components/ui/Button";
import { ConfirmButton } from "../../components/ui/ConfirmButton";
import { Segmented, Select, TextArea, TextInput } from "../../components/ui/Field";
import { StatusBadge } from "../../components/ui/StatusBadge";
import { formatDate, formatDateTime, titleCase } from "../../lib/utils";
import {
  AdminCard,
  Feedback,
  FormError,
  fromDateTimeInput,
  toDateTimeInput,
} from "./adminUi";
import {
  useChangePlan,
  useExtendSubscription,
  useResetOverrides,
  useSetExtraSeats,
  useSetMerchantStatus,
  useSetStoragePacks,
  useUpdateEntitlements,
} from "./queries";
import {
  FORCED_FEATURE_KEYS,
  LIVE_LIMIT_FIELDS,
  PLAN_LABELS,
  type AdminEntitlements,
  type AdminMerchantDetail,
} from "./types";

type PlanCode = "trial_90_plus_90" | "micro_free" | "base_qtr_v1" | "base_yr_v1";

const PLAN_META: Record<
  PlanCode,
  { interval: "free" | "quarterly" | "yearly"; status: string; label: string }
> = {
  trial_90_plus_90: { interval: "free", status: "trialing", label: "Trial" },
  micro_free: { interval: "free", status: "downgraded", label: "Micro Free" },
  base_qtr_v1: { interval: "quarterly", status: "active", label: "Base · Quarterly" },
  base_yr_v1: { interval: "yearly", status: "active", label: "Base · Yearly" },
};

const FORCED_KEYS = FORCED_FEATURE_KEYS as readonly string[];

const asText = (value: unknown): string =>
  value === null || value === undefined || value === "" ? " - " : String(value);

const asNumber = (value: unknown): number => {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
};

function planLimitsWithoutForced(planLimits: unknown): Record<string, unknown> {
  if (!planLimits || typeof planLimits !== "object" || Array.isArray(planLimits)) {
    return {};
  }
  return Object.fromEntries(
    Object.entries(planLimits as Record<string, unknown>).filter(
      ([key]) => !FORCED_KEYS.includes(key),
    ),
  );
}

interface EntitlementFormState {
  compPlan: string;
  compUntil: string;
  notes: string;
  numbers: Record<string, string>;
  limitsJson: string;
}

function deriveEntitlementForm(
  subscription: Record<string, unknown> | null,
): EntitlementFormState {
  const storedLimits = (subscription?.plan_limits ?? {}) as Record<string, unknown>;
  const numbers: Record<string, string> = {};
  for (const field of LIVE_LIMIT_FIELDS) {
    const value = storedLimits[field.key];
    numbers[field.key] = value === null || value === undefined ? "" : String(value);
  }
  return {
    compPlan: String(subscription?.comp_plan_code ?? ""),
    compUntil: toDateTimeInput((subscription?.comp_until as string | null) ?? null),
    notes: String(subscription?.override_notes ?? ""),
    numbers,
    limitsJson: JSON.stringify(planLimitsWithoutForced(subscription?.plan_limits), null, 2),
  };
}

function effectiveValueLabel(
  key: string,
  entitlements: AdminEntitlements | null,
): string | null {
  if (!entitlements) return null;
  const value = entitlements.limits[key];
  if (value === null || value === undefined) return "unlimited";
  return String(value);
}

/** Plan change, overrides, support gestures and the danger zone for one shop. */
export function MerchantPlanTab({
  merchantId,
  detail,
}: {
  merchantId: string;
  detail: AdminMerchantDetail;
}) {
  return (
    <div className="space-y-3">
      <PlanChangeCard merchantId={merchantId} detail={detail} />
      <EntitlementsCard merchantId={merchantId} detail={detail} />
      <PlanActionsCard merchantId={merchantId} detail={detail} />
      <ResetOverridesCard merchantId={merchantId} detail={detail} />
    </div>
  );
}

/**
 * Direct plan override (audited, no invoice). Money received belongs in
 * the Billing tab's manual payment form.
 */
function PlanChangeCard({
  merchantId,
  detail,
}: {
  merchantId: string;
  detail: AdminMerchantDetail;
}) {
  const { subscription, entitlements, platform_defaults } = detail;
  const currentPlan = String(subscription?.plan_code ?? "trial_90_plus_90") as PlanCode;
  const [planCode, setPlanCode] = useState<PlanCode>(
    currentPlan in PLAN_META ? currentPlan : "trial_90_plus_90",
  );
  const [periodMode, setPeriodMode] = useState<"days" | "date">("days");
  const [days, setDays] = useState(
    String(platform_defaults?.trial_days ?? 90),
  );
  const [periodEnd, setPeriodEnd] = useState("");
  const [reason, setReason] = useState("");
  const [feedback, setFeedback] = useState<string | null>(null);
  const mutation = useChangePlan(merchantId);

  const meta = PLAN_META[planCode];
  const isMicro = planCode === "micro_free";
  const daysNumber = Number(days);
  const daysValid =
    days.trim() !== "" &&
    Number.isInteger(daysNumber) &&
    daysNumber >= 1 &&
    daysNumber <= 3650;
  const periodEndIso = fromDateTimeInput(periodEnd);
  const periodValid =
    isMicro ||
    (periodMode === "days" ? daysValid : Boolean(periodEndIso && new Date(periodEndIso) > new Date()));
  const reasonValid = reason.trim().length >= 3;
  const canSubmit = reasonValid && periodValid;
  const previewEnd = isMicro
    ? null
    : periodMode === "days"
      ? daysValid
        ? new Date(Date.now() + daysNumber * 86_400_000).toISOString()
        : null
      : periodEndIso;
  const compActive =
    subscription?.comp_until &&
    new Date(String(subscription.comp_until)).getTime() > Date.now();

  const currentEnd =
    subscription?.plan_code === "trial_90_plus_90"
      ? (subscription?.trial_ends_at as string | null)
      : (subscription?.current_period_end as string | null);

  const submit = async () => {
    setFeedback(null);
    try {
      await mutation.mutateAsync({
        plan_code: planCode,
        reason: reason.trim(),
        ...(isMicro || !previewEnd
          ? {}
          : periodMode === "days"
            ? { days: daysNumber }
            : { period_end: previewEnd }),
      });
      setFeedback(`Plan changed to ${meta.label}. Logged in the audit trail.`);
      setReason("");
    } catch {
      /* shown through mutation.error */
    }
  };

  return (
    <AdminCard
      title="Change plan"
      hint="override · no invoice"
      id="change-plan"
    >
      <div className="space-y-3">
        <div className="grid gap-2 sm:grid-cols-2">
          <div className="spatial-inset rounded-xl p-3 text-[12px]">
            <p className="spatial-label">Now</p>
            <p className="mt-1 text-[14px] font-semibold">
              {PLAN_LABELS[currentPlan] ?? titleCase(currentPlan)}
            </p>
            <p className="text-ink-secondary">
              Status {titleCase(asText(subscription?.status))}
            </p>
            <p className="text-ink-secondary">
              Ends {currentEnd ? formatDateTime(currentEnd) : " - "}
            </p>
            {entitlements ? (
              <p className="mt-0.5 text-ink-muted">
                Effective:{" "}
                {PLAN_LABELS[entitlements.effective_plan] ??
                  titleCase(entitlements.effective_plan)}{" "}
                · {entitlements.days_remaining} days left
              </p>
            ) : null}
          </div>
          <div className="spatial-inset rounded-xl p-3 text-[12px]">
            <p className="spatial-label">After saving</p>
            <p className="mt-1 text-[14px] font-semibold">{meta.label}</p>
            <p className="text-ink-secondary">Status {titleCase(meta.status)}</p>
            <p className="text-ink-secondary">
              {isMicro
                ? "No period (free plan)"
                : previewEnd
                  ? `Ends ${formatDateTime(previewEnd)}`
                  : "Pick a period"}
            </p>
            {compActive ? (
              <p className="mt-0.5 text-attention-700">
                Comp plan runs until {formatDate(String(subscription?.comp_until))} and
                takes priority until then.
              </p>
            ) : null}
          </div>
        </div>

        <Select
          label="New plan"
          value={planCode}
          onChange={(event) => {
            const next = event.target.value as PlanCode;
            setPlanCode(next);
            if (next === "base_qtr_v1") setDays("90");
            else if (next === "base_yr_v1") setDays("365");
            else if (next === "trial_90_plus_90") {
              setDays(String(platform_defaults?.trial_days ?? 90));
            }
          }}
        >
          <option value="trial_90_plus_90">Trial · also resets the trial clock</option>
          <option value="micro_free">Micro Free</option>
          <option value="base_qtr_v1">Base · Quarterly</option>
          <option value="base_yr_v1">Base · Yearly</option>
        </Select>

        {!isMicro ? (
          <>
            <Segmented
              label="Period end"
              options={[
                { value: "days", label: "Days from today" },
                { value: "date", label: "Exact end date" },
              ]}
              value={periodMode}
              onChange={setPeriodMode}
            />
            {periodMode === "days" ? (
              <div>
                <TextInput
                  label={planCode === "trial_90_plus_90" ? "Days of trial" : "Days of paid access"}
                  type="number"
                  min={1}
                  max={3650}
                  value={days}
                  onChange={(event) => setDays(event.target.value)}
                />
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {[30, 90, 180, 365].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setDays(String(preset))}
                      className="rounded-full border border-border-subtle px-2.5 py-1 text-[11px] text-ink-secondary hover:bg-surface-subtle"
                    >
                      {preset} days
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <TextInput
                label="Period end"
                type="datetime-local"
                value={periodEnd}
                onChange={(event) => setPeriodEnd(event.target.value)}
              />
            )}
          </>
        ) : null}

        <TextInput
          label="Reason (required)"
          placeholder="Why is the plan being changed?"
          maxLength={240}
          value={reason}
          onChange={(event) => setReason(event.target.value)}
        />
        <FormError error={mutation.error} />
        <Feedback message={feedback} />
        <ConfirmButton
          className="w-full"
          variant="attention"
          confirmLabel="Tap again to change the plan"
          disabled={!canSubmit}
          loading={mutation.isPending}
          onConfirm={() => void submit()}
        >
          Change plan to {meta.label}
        </ConfirmButton>
        <p className="text-[11px] text-ink-muted">
          This changes the subscription directly and records an audit entry. If
          money was received, use <strong>Record a manual payment</strong> in the
          Billing tab instead - that creates the invoice and grants the plan.
        </p>
      </div>
    </AdminCard>
  );
}

/** Comp plan / limits / notes. Every save lands in admin_audit_log. */
function EntitlementsCard({
  merchantId,
  detail,
}: {
  merchantId: string;
  detail: AdminMerchantDetail;
}) {
  const { subscription, entitlements } = detail;
  const serverSignature = JSON.stringify(subscription);
  const [form, setForm] = useState<EntitlementFormState>(() =>
    deriveEntitlementForm(subscription),
  );
  const [mode, setMode] = useState<"form" | "json">("form");
  const [parseError, setParseError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const mutation = useUpdateEntitlements(merchantId);

  // Re-sync with the server whenever the subscription row changes (our save
  // or another admin/owner action), so the form never goes stale.
  useEffect(() => {
    setForm(deriveEntitlementForm(subscription));
    setParseError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serverSignature]);

  const serverForm = deriveEntitlementForm(subscription);
  const dirty = JSON.stringify(form) !== JSON.stringify(serverForm);
  const storedLimits = (subscription?.plan_limits ?? {}) as Record<string, unknown>;
  const ignoredStoredKeys = Object.keys(storedLimits).filter((key) =>
    FORCED_KEYS.includes(key),
  );

  const buildFromForm = (): Record<string, unknown> => {
    const limits: Record<string, unknown> = {};
    for (const field of LIVE_LIMIT_FIELDS) {
      const raw = (form.numbers[field.key] ?? "").trim();
      if (!raw) continue;
      const parsed = Number(raw);
      if (!Number.isInteger(parsed) || parsed < 0) {
        throw new Error(`${field.label} must be a whole number, 0 or more.`);
      }
      limits[field.key] = parsed;
    }
    return limits;
  };

  const submit = async () => {
    setParseError(null);
    setFeedback(null);
    let planLimits: Record<string, unknown>;
    if (mode === "json") {
      try {
        const parsed: unknown = JSON.parse(form.limitsJson);
        if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
          throw new Error("Plan limits must be a JSON object");
        }
        planLimits = parsed as Record<string, unknown>;
      } catch (err) {
        setParseError(err instanceof Error ? err.message : "Invalid JSON");
        return;
      }
    } else {
      try {
        planLimits = buildFromForm();
      } catch (err) {
        setParseError(err instanceof Error ? err.message : "Invalid limits");
        return;
      }
    }
    try {
      await mutation.mutateAsync({
        comp_plan_code: form.compPlan
          ? (form.compPlan as "base_qtr_v1" | "base_yr_v1")
          : null,
        comp_until: fromDateTimeInput(form.compUntil),
        override_notes: form.notes.trim() || null,
        plan_limits: planLimits,
      });
      setFeedback("Saved. The change is in the audit trail below.");
    } catch {
      /* shown through mutation.error */
    }
  };

  return (
    <AdminCard title="Overrides" hint="comp plan & limits · audited" id="overrides">
      <div className="space-y-3">
        <Select
          label="Free access plan (comp)"
          hint="what the shop gets without paying"
          value={form.compPlan}
          onChange={(event) =>
            setForm((current) => ({ ...current, compPlan: event.target.value }))
          }
        >
          <option value="">No comp plan</option>
          <option value="base_qtr_v1">Base · Quarterly</option>
          <option value="base_yr_v1">Base · Yearly</option>
        </Select>
        <TextInput
          label="Free access until"
          type="datetime-local"
          value={form.compUntil}
          onChange={(event) =>
            setForm((current) => ({ ...current, compUntil: event.target.value }))
          }
        />
        <TextInput
          label="Why (notes)"
          maxLength={2000}
          placeholder="Why this shop is comped or limited"
          value={form.notes}
          onChange={(event) =>
            setForm((current) => ({ ...current, notes: event.target.value }))
          }
        />

        <Segmented
          label="Plan limits"
          options={[
            { value: "form", label: "Guided" },
            { value: "json", label: "JSON (advanced)" },
          ]}
          value={mode}
          onChange={setMode}
        />

        {mode === "form" ? (
          <div className="space-y-2">
            <div className="grid grid-cols-2 gap-2">
              {LIVE_LIMIT_FIELDS.map((field) => {
                const effective = effectiveValueLabel(field.key, entitlements);
                const hint = effective
                  ? `Effective: ${effective}${field.hint ? ` · ${field.hint}` : ""}`
                  : field.hint || undefined;
                return (
                  <TextInput
                    key={field.key}
                    label={field.label}
                    hint={hint}
                    type="number"
                    min={0}
                    placeholder="unlimited"
                    value={form.numbers[field.key] ?? ""}
                    onChange={(event) =>
                      setForm((current) => ({
                        ...current,
                        numbers: {
                          ...current.numbers,
                          [field.key]: event.target.value,
                        },
                      }))
                    }
                  />
                );
              })}
            </div>
            <p className="text-[11px] text-ink-muted">
              Empty number = no override for that knob. The effective value shown
              above is what the shop is getting right now. Every product feature is
              included on every plan - there is nothing to toggle.
            </p>
          </div>
        ) : (
          <div className="space-y-1">
            <TextArea
              label="Plan limits JSON"
              className="min-h-40 font-mono text-[12px]"
              value={form.limitsJson}
              onChange={(event) =>
                setForm((current) => ({
                  ...current,
                  limitsJson: event.target.value,
                }))
              }
            />
            <p className="text-[11px] text-ink-muted">
              Feature keys are always on and are rejected here.
            </p>
          </div>
        )}

        {ignoredStoredKeys.length > 0 ? (
          <p className="text-[11px] text-ink-muted">
            Ignored because every plan includes them: {ignoredStoredKeys.join(", ")}.
          </p>
        ) : null}

        {parseError ? (
          <p role="alert" className="text-[13px] text-danger-700">
            {parseError}
          </p>
        ) : null}
        <FormError error={mutation.error} />
        <Feedback message={feedback} />
        <div className="flex items-center gap-2">
          <Button
            className="flex-1"
            disabled={!dirty}
            loading={mutation.isPending}
            onClick={() => void submit()}
          >
            {dirty ? "Save overrides" : "No changes to save"}
          </Button>
          {dirty ? (
            <Button
              variant="ghost"
              onClick={() => {
                setForm(deriveEntitlementForm(subscription));
                setParseError(null);
              }}
            >
              Discard
            </Button>
          ) : null}
        </div>
      </div>
    </AdminCard>
  );
}

/** Support gestures on one shop: extend time, allocate seats/storage, suspend. */
function PlanActionsCard({
  merchantId,
  detail,
}: {
  merchantId: string;
  detail: AdminMerchantDetail;
}) {
  const { merchant, subscription, entitlements } = detail;
  const currentSeats = asNumber(subscription?.extra_staff_seats);
  const currentStorage = asNumber(subscription?.extra_storage_packs);
  const [days, setDays] = useState("30");
  const [seats, setSeats] = useState(String(currentSeats));
  const [storage, setStorage] = useState(String(currentStorage));
  const [reason, setReason] = useState("");
  const [feedback, setFeedback] = useState<string | null>(null);

  useEffect(() => {
    setSeats(String(currentSeats));
  }, [currentSeats]);
  useEffect(() => {
    setStorage(String(currentStorage));
  }, [currentStorage]);

  const extend = useExtendSubscription(merchantId);
  const saveSeats = useSetExtraSeats(merchantId);
  const saveStorage = useSetStoragePacks(merchantId);
  const setStatus = useSetMerchantStatus(merchantId);

  const daysNumber = Number(days);
  const seatsNumber = Number(seats);
  const storageNumber = Number(storage);
  const daysValid = Number.isInteger(daysNumber) && daysNumber >= 1 && daysNumber <= 3650;
  const seatsValid =
    seats.trim() !== "" &&
    Number.isInteger(seatsNumber) &&
    seatsNumber >= 0 &&
    seatsNumber <= 22;
  const storageValid =
    storage.trim() !== "" &&
    Number.isInteger(storageNumber) &&
    storageNumber >= 0 &&
    storageNumber <= 100;

  const run = async (action: Promise<unknown>, message: string) => {
    setFeedback(null);
    try {
      await action;
      setFeedback(message);
    } catch {
      /* shown through the mutation errors below */
    }
  };

  const trialEnd = subscription?.trial_ends_at as string | null;
  const periodEnd = subscription?.current_period_end as string | null;
  const runningEnd =
    subscription?.status === "trialing" ? trialEnd : periodEnd;

  return (
    <AdminCard title="Plan actions" hint="support gestures · audited" id="actions">
      <div className="space-y-4">
        <div>
          <p className="text-[13px] font-medium">Extend trial / paid period</p>
          <p className="text-[11px] text-ink-muted">
            Currently ends {runningEnd ? formatDateTime(runningEnd) : " - "}. Adds
            days to the running trial, or to the paid period (and marks it active).
          </p>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {[7, 15, 30, 90].map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => setDays(String(preset))}
                className="rounded-full border border-border-subtle px-2.5 py-1 text-[11px] text-ink-secondary hover:bg-surface-subtle"
              >
                +{preset}d
              </button>
            ))}
          </div>
          <div className="mt-2 flex items-end gap-2">
            <TextInput
              label="Days"
              type="number"
              min={1}
              max={3650}
              value={days}
              onChange={(event) => setDays(event.target.value)}
              className="w-28"
            />
            <ConfirmButton
              variant="attention"
              confirmLabel="Tap again to extend"
              disabled={!daysValid}
              loading={extend.isPending}
              onConfirm={() =>
                void run(extend.mutateAsync(daysNumber), `Extended by ${daysNumber} days.`)
              }
            >
              Extend
            </ConfirmButton>
          </div>
        </div>

        <div>
          <p className="text-[13px] font-medium">Extra staff seats</p>
          <p className="text-[11px] text-ink-muted">
            Currently {currentSeats} extra seat{currentSeats === 1 ? "" : "s"}; effective
            seat limit{" "}
            {entitlements ? entitlements.max_active_seats : 1}. Extra staff logins
            beyond the plan&apos;s included seats (0-22). Clears any change the owner
            had scheduled.
          </p>
          <div className="mt-2 flex items-end gap-2">
            <TextInput
              label="Seats"
              type="number"
              min={0}
              max={22}
              placeholder="0-22"
              value={seats}
              onChange={(event) => setSeats(event.target.value)}
              className="w-28"
            />
            <ConfirmButton
              variant="attention"
              confirmLabel="Tap again to set"
              disabled={!seatsValid}
              loading={saveSeats.isPending}
              onConfirm={() =>
                void run(saveSeats.mutateAsync(seatsNumber), `Seats set to ${seatsNumber}.`)
              }
            >
              Set seats
            </ConfirmButton>
          </div>
        </div>

        <div>
          <p className="text-[13px] font-medium">Extra storage packs</p>
          <p className="text-[11px] text-ink-muted">
            Currently {currentStorage} pack{currentStorage === 1 ? "" : "s"} (2 GB each).
            Media storage beyond the plan&apos;s included amount (0-100 packs).
          </p>
          <div className="mt-2 flex items-end gap-2">
            <TextInput
              label="Packs"
              type="number"
              min={0}
              max={100}
              placeholder="0-100"
              value={storage}
              onChange={(event) => setStorage(event.target.value)}
              className="w-28"
            />
            <ConfirmButton
              variant="attention"
              confirmLabel="Tap again to set"
              disabled={!storageValid}
              loading={saveStorage.isPending}
              onConfirm={() =>
                void run(
                  saveStorage.mutateAsync(storageNumber),
                  `Storage set to ${storageNumber} packs.`,
                )
              }
            >
              Set storage
            </ConfirmButton>
          </div>
        </div>

        <div className="border-t border-border-subtle pt-3">
          <p className="flex items-center gap-1.5 text-[13px] font-medium">
            Shop status <StatusBadge status={merchant.status} />
          </p>
          {merchant.status === "active" ? (
            <div className="mt-1 space-y-2">
              <TextInput
                label="Reason (optional)"
                maxLength={240}
                placeholder="Why is this shop being suspended?"
                value={reason}
                onChange={(event) => setReason(event.target.value)}
              />
              <ConfirmButton
                variant="danger"
                className="w-full"
                confirmLabel="Tap again to suspend the shop"
                loading={setStatus.isPending}
                onConfirm={() =>
                  void run(
                    setStatus.mutateAsync({
                      status: "suspended",
                      reason: reason || undefined,
                    }),
                    "Shop suspended.",
                  )
                }
              >
                Suspend shop
              </ConfirmButton>
            </div>
          ) : (
            <ConfirmButton
              className="mt-1 w-full"
              variant="secondary"
              confirmLabel="Tap again to reactivate"
              loading={setStatus.isPending}
              onConfirm={() =>
                void run(setStatus.mutateAsync({ status: "active" }), "Shop reactivated.")
              }
            >
              Reactivate shop
            </ConfirmButton>
          )}
        </div>

        <FormError
          error={
            extend.error ?? saveSeats.error ?? saveStorage.error ?? setStatus.error
          }
        />
        <Feedback message={feedback} />
      </div>
    </AdminCard>
  );
}

/** Clears comp plan, limit overrides, extra seats/storage and notes in one go. */
function ResetOverridesCard({
  merchantId,
  detail,
}: {
  merchantId: string;
  detail: AdminMerchantDetail;
}) {
  const { subscription } = detail;
  const [reason, setReason] = useState("");
  const [feedback, setFeedback] = useState<string | null>(null);
  const mutation = useResetOverrides(merchantId);

  const storedLimits = (subscription?.plan_limits ?? {}) as Record<string, unknown>;
  const hasOverrides = Boolean(
    subscription?.comp_until ||
      subscription?.comp_plan_code ||
      subscription?.override_notes ||
      asNumber(subscription?.extra_staff_seats) > 0 ||
      asNumber(subscription?.extra_storage_packs) > 0 ||
      planLimitsWithoutForced(storedLimits) &&
        Object.keys(planLimitsWithoutForced(storedLimits)).length > 0,
  );
  const reasonValid = reason.trim().length >= 3;

  const submit = async () => {
    setFeedback(null);
    try {
      await mutation.mutateAsync(reason.trim());
      setFeedback("All overrides cleared. Logged in the audit trail.");
      setReason("");
    } catch {
      /* shown through mutation.error */
    }
  };

  return (
    <AdminCard title="Clear overrides" hint="danger zone" id="clear-overrides">
      <p className="text-[13px] text-ink-secondary">
        Removes the comp plan, free-access date, plan-limit overrides, override notes
        and extra seats/storage. The paid plan and its period are left untouched.
      </p>
      <p className="mt-1 text-[12px] text-ink-muted">
        Current overrides:{" "}
        {hasOverrides
          ? "comp plan / limits / extra allocations are set"
          : "none"}
      </p>
      <div className="mt-2 space-y-2">
        <TextInput
          label="Reason (required)"
          placeholder="Why are the overrides being cleared?"
          maxLength={240}
          value={reason}
          onChange={(event) => setReason(event.target.value)}
        />
        <FormError error={mutation.error} />
        <Feedback message={feedback} />
        <ConfirmButton
          className="w-full"
          variant="danger"
          confirmLabel="Tap again to clear all overrides"
          disabled={!hasOverrides || !reasonValid}
          loading={mutation.isPending}
          onConfirm={() => void submit()}
        >
          Clear all overrides
        </ConfirmButton>
      </div>
    </AdminCard>
  );
}
