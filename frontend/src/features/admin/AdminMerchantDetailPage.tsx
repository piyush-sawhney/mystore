import { useState } from "react";
import { Link, useParams } from "react-router-dom";

import { errorMessage } from "../../api/client";
import { Button } from "../../components/ui/Button";
import { ConfirmButton } from "../../components/ui/ConfirmButton";
import {
  MoneyInput,
  Segmented,
  Select,
  TextArea,
  TextInput,
} from "../../components/ui/Field";
import { PageHeader } from "../../components/ui/PageHeader";
import { StatusBadge } from "../../components/ui/StatusBadge";
import { formatPaise, rupeesToPaise } from "../../lib/money";
import { formatDate, formatDateTime, timeAgo, titleCase } from "../../lib/utils";
import {
  AdminCard,
  AdminError,
  AdminSpinner,
  InfoRow,
  JsonBlock,
  fromDateTimeInput,
  toDateTimeInput,
} from "./adminUi";
import { AuditEntryCard } from "./AuditEntry";
import {
  useAdminMerchant,
  useExtendSubscription,
  usePlanCatalog,
  useRecordManualPayment,
  useSetExtraSeats,
  useSetMerchantStatus,
  useSetStoragePacks,
  useUpdateEntitlements,
} from "./queries";
import { FORCED_FEATURE_KEYS, LIVE_LIMIT_FIELDS } from "./types";

const asText = (value: unknown): string =>
  value === null || value === undefined || value === "" ? " - " : String(value);

const asNumber = (value: unknown): number => {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
};

/** plan_limits without the always-on feature keys (they cannot be changed). */
function appliedLimits(planLimits: unknown): Record<string, unknown> | null {
  if (!planLimits || typeof planLimits !== "object" || Array.isArray(planLimits)) {
    return null;
  }
  const entries = Object.entries(planLimits as Record<string, unknown>).filter(
    ([key]) => !(FORCED_FEATURE_KEYS as readonly string[]).includes(key),
  );
  return entries.length > 0 ? Object.fromEntries(entries) : null;
}

function Feedback({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p
      role="status"
      className="spatial-banner rounded-xl border border-positive-200 bg-positive-50 px-3 py-2 text-[13px] text-positive-700"
    >
      {message}
    </p>
  );
}

function FormError({ error }: { error: unknown }) {
  if (!error) return null;
  return (
    <p
      role="alert"
      className="spatial-banner rounded-xl border border-danger-200 bg-danger-50 px-3 py-2 text-[13px] text-danger-700"
    >
      {errorMessage(error)}
    </p>
  );
}

/** One shop: identity, subscription, usage, the two audited writes and history. */
export function AdminMerchantDetailPage() {
  const { merchantId } = useParams<{ merchantId: string }>();
  const { data, error, isLoading, refetch } = useAdminMerchant(merchantId);

  if (isLoading) return <AdminSpinner />;
  if (error || !data) return <AdminError error={error} onRetry={() => void refetch()} />;

  const { merchant, subscription, usage, audit } = data;
  const planLimits = (subscription?.plan_limits ?? {}) as Record<string, unknown>;
  const limits = appliedLimits(subscription?.plan_limits);

  return (
    <div className="space-y-3">
      <PageHeader title={merchant.display_name} subtitle={`/${merchant.slug}`} back />

      <div className="grid gap-3 lg:grid-cols-2">
        <AdminCard title="Shop">
          <InfoRow label="Status" value={<StatusBadge status={merchant.status} />} />
          <InfoRow label="Currency" value={merchant.currency} />
          <InfoRow label="Timezone" value={merchant.timezone} />
          <InfoRow
            label="Merchant id"
            value={<code className="text-[11px]">{merchant.id}</code>}
          />
          <InfoRow label="Joined" value={formatDateTime(merchant.created_at)} />
          <InfoRow label="Updated" value={formatDateTime(merchant.updated_at)} />
        </AdminCard>

        <AdminCard title="Subscription">
          {subscription ? (
            <>
              <InfoRow label="Plan" value={titleCase(asText(subscription.plan_code))} />
              <InfoRow
                label="Interval"
                value={titleCase(asText(subscription.billing_interval))}
              />
              <InfoRow
                label="Status"
                value={<StatusBadge status={String(subscription.status ?? "unknown")} />}
              />
              <InfoRow label="Trial ends" value={formatDate(subscription.trial_ends_at as string) || " - "} />
              <InfoRow
                label="Period end"
                value={formatDate(subscription.current_period_end as string) || " - "}
              />
              <InfoRow
                label="Comp plan"
                value={titleCase(asText(subscription.comp_plan_code))}
              />
              <InfoRow label="Comp until" value={formatDate(subscription.comp_until as string) || " - "} />
              <InfoRow
                label="Extra seats"
                value={asNumber(subscription.extra_staff_seats)}
              />
              <InfoRow
                label="Storage packs"
                value={asNumber(subscription.extra_storage_packs)}
              />
              <InfoRow
                label="Order cap / month"
                value={asText(planLimits.max_quarterly_accepted_orders)}
              />
              {subscription.override_notes ? (
                <InfoRow label="Override notes" value={String(subscription.override_notes)} />
              ) : null}
              <div className="space-y-1 pt-2">
                {limits ? (
                  <JsonBlock summary="Applied plan limits" value={limits} />
                ) : null}
                <JsonBlock summary="All subscription columns" value={subscription} />
              </div>
            </>
          ) : (
            <p className="text-[13px] text-ink-muted">No subscription row for this shop.</p>
          )}
        </AdminCard>

        <AdminCard title="Usage" className="lg:col-span-2">
          {usage ? (
            <div className="grid grid-cols-2 gap-x-4 sm:grid-cols-3">
              <InfoRow label="Orders (total)" value={asNumber(usage.orders_accepted_total)} />
              <InfoRow label="Orders (30d)" value={asNumber(usage.orders_accepted_30d)} />
              <InfoRow label="GMV (total)" value={formatPaise(asNumber(usage.gmv_paise_total))} />
              <InfoRow label="Active items" value={asNumber(usage.active_items)} />
              <InfoRow
                label="Manual orders this month"
                value={asNumber(usage.manual_orders_this_month)}
              />
              <InfoRow
                label="Credit debits this month"
                value={asNumber(usage.khata_debits_this_month)}
              />
              <InfoRow label="Last order" value={timeAgo(usage.last_order_at as string) || " - "} />
              <InfoRow label="Snapshot updated" value={formatDateTime(usage.updated_at as string)} />
            </div>
          ) : (
            <p className="text-[13px] text-ink-muted">No usage snapshot yet.</p>
          )}
        </AdminCard>
      </div>

      <div className="grid gap-3 lg:grid-cols-2">
        <PlanActionsCard merchantId={merchant.id} status={merchant.status} />
        <EntitlementsForm merchantId={merchant.id} subscription={subscription} />
        <ManualPaymentForm merchantId={merchant.id} />
      </div>

      <AdminCard title="Recent admin actions" hint={`${audit.length} latest`}>
        {audit.length === 0 ? (
          <p className="text-[13px] text-ink-muted">Nothing has been changed by an admin yet.</p>
        ) : (
          <ul className="space-y-2">
            {audit.map((entry) => (
              <AuditEntryCard key={entry.id} entry={entry} showMerchant={false} />
            ))}
          </ul>
        )}
        <Link
          to={`/admin/audit?merchant_id=${merchant.id}`}
          className="mt-2 inline-block text-[12px] font-medium text-brand-700 underline-offset-2 hover:underline"
        >
          Open the full audit log
        </Link>
      </AdminCard>
    </div>
  );
}

/**
 * Comp plan / limits / notes. Every save lands in admin_audit_log; empty
 * fields are omitted so the backend's "nothing to update" check stays honest.
 */
function EntitlementsForm({
  merchantId,
  subscription,
}: {
  merchantId: string;
  subscription: Record<string, unknown> | null;
}) {
  const storedLimits = (subscription?.plan_limits ?? {}) as Record<string, unknown>;
  const ignoredStoredKeys = Object.keys(storedLimits).filter((key) =>
    (FORCED_FEATURE_KEYS as readonly string[]).includes(key),
  );
  const [compPlan, setCompPlan] = useState(String(subscription?.comp_plan_code ?? ""));
  const [compUntil, setCompUntil] = useState(
    toDateTimeInput(subscription?.comp_until as string | null),
  );
  const [notes, setNotes] = useState(String(subscription?.override_notes ?? ""));
  const [mode, setMode] = useState<"form" | "json">("form");
  const [numbers, setNumbers] = useState<Record<string, string>>(() => {
    const out: Record<string, string> = {};
    for (const field of LIVE_LIMIT_FIELDS) {
      const value = storedLimits[field.key];
      out[field.key] = value === null || value === undefined ? "" : String(value);
    }
    return out;
  });
  const [limitsJson, setLimitsJson] = useState(() =>
    JSON.stringify(
      Object.fromEntries(
        Object.entries(storedLimits).filter(
          ([key]) => !(FORCED_FEATURE_KEYS as readonly string[]).includes(key),
        ),
      ),
      null,
      2,
    ),
  );
  const [parseError, setParseError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const mutation = useUpdateEntitlements(merchantId);

  const buildFromForm = (): Record<string, unknown> => {
    const limits: Record<string, unknown> = {};
    for (const field of LIVE_LIMIT_FIELDS) {
      const raw = (numbers[field.key] ?? "").trim();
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
        const parsed: unknown = JSON.parse(limitsJson);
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
        comp_plan_code: compPlan
          ? (compPlan as "base_qtr_v1" | "base_yr_v1")
          : null,
        comp_until: fromDateTimeInput(compUntil),
        override_notes: notes.trim() || null,
        plan_limits: planLimits,
      });
      setFeedback("Saved. The change is in the audit log below.");
    } catch {
      /* shown through mutation.error */
    }
  };

  return (
    <AdminCard title="Plan overrides" hint="audited">
      <div className="space-y-3">
        <Select
          label="Free access plan (comp)"
          hint="what the shop gets without paying"
          value={compPlan}
          onChange={(event) => setCompPlan(event.target.value)}
        >
          <option value="">No comp plan</option>
          <option value="base_qtr_v1">Base · Quarterly</option>
          <option value="base_yr_v1">Base · Yearly</option>
        </Select>
        <TextInput
          label="Free access until"
          type="datetime-local"
          value={compUntil}
          onChange={(event) => setCompUntil(event.target.value)}
        />
        <TextInput
          label="Why (notes)"
          maxLength={2000}
          placeholder="Why this shop is comped or limited"
          value={notes}
          onChange={(event) => setNotes(event.target.value)}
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
              {LIVE_LIMIT_FIELDS.map((field) => (
                <TextInput
                  key={field.key}
                  label={field.label}
                  hint={field.hint || undefined}
                  type="number"
                  min={0}
                  placeholder="unlimited"
                  value={numbers[field.key] ?? ""}
                  onChange={(event) =>
                    setNumbers((current) => ({ ...current, [field.key]: event.target.value }))
                  }
                />
              ))}
            </div>
            <p className="text-[11px] text-ink-muted">
              Empty number = no limit for that knob. Every product feature is
              included on every plan - there is nothing to toggle.
            </p>
          </div>
        ) : (
          <div className="space-y-1">
            <TextArea
              label="Plan limits JSON"
              className="min-h-40 font-mono text-[12px]"
              value={limitsJson}
              onChange={(event) => setLimitsJson(event.target.value)}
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
        <Button className="w-full" loading={mutation.isPending} onClick={() => void submit()}>
          Save plan overrides
        </Button>
        <p className="text-[11px] text-ink-muted">
          The form loads once - reload the page to pull the latest values.
        </p>
      </div>
    </AdminCard>
  );
}

/** Bank/UPI transfer bridge while Razorpay KYC is pending. Grants a paid plan. */
function ManualPaymentForm({ merchantId }: { merchantId: string }) {
  const [amount, setAmount] = useState("");
  const [plan, setPlan] = useState<"base_qtr_v1" | "base_yr_v1">("base_qtr_v1");
  const [interval, setInterval] = useState<"quarterly" | "yearly">("quarterly");
  const [utr, setUtr] = useState("");
  const [note, setNote] = useState("");
  const [feedback, setFeedback] = useState<string | null>(null);
  const mutation = useRecordManualPayment(merchantId);
  const { data: plans } = usePlanCatalog();

  const amountPaise = rupeesToPaise(amount);
  const expected = plans?.find(
    (entry) => entry.plan_code === plan && entry.billing_interval === interval,
  );
  const amountMismatch =
    expected && amountPaise > 0 && amountPaise !== expected.base_price_paise;
  const valid =
    amountPaise > 0 &&
    amountPaise <= 50_000_000 &&
    utr.trim().length >= 4 &&
    Boolean(expected) &&
    !amountMismatch;

  const submit = async () => {
    setFeedback(null);
    try {
      await mutation.mutateAsync({
        amount_paise: amountPaise,
        plan_code: plan,
        billing_interval: interval,
        utr: utr.trim(),
        note: note.trim() || null,
      });
      setFeedback("Payment recorded and plan granted. It is in the audit log below.");
      setAmount("");
      setUtr("");
      setNote("");
    } catch {
      /* shown through mutation.error */
    }
  };

  return (
    <AdminCard title="Record a manual payment" hint="grants a paid plan">
      <div className="space-y-2">
        <MoneyInput
          label="Amount received"
          placeholder="1,999"
          value={amount}
          onChange={(event) => setAmount(event.target.value)}
        />
        <div className="grid grid-cols-2 gap-2">
          <Select
            label="Plan"
            value={plan}
            onChange={(event) => {
              const next = event.target.value as "base_qtr_v1" | "base_yr_v1";
              setPlan(next);
              setInterval(next === "base_qtr_v1" ? "quarterly" : "yearly");
            }}
          >
            <option value="base_qtr_v1">Base · Quarterly</option>
            <option value="base_yr_v1">Base · Yearly</option>
          </Select>
          <Select
            label="Interval"
            value={interval}
            onChange={(event) => setInterval(event.target.value as "quarterly" | "yearly")}
          >
            <option value="quarterly">Quarterly</option>
            <option value="yearly">Yearly</option>
          </Select>
        </div>
        {expected ? (
          <p
            className={
              amountMismatch
                ? "text-[12px] text-attention-700"
                : "text-[12px] text-ink-muted"
            }
          >
            Plan price {formatPaise(expected.base_price_paise)} ·{" "}
            {expected.included_seats} seats
            {expected.included_storage_mb
              ? ` · ${expected.included_storage_mb} MB storage`
              : ""}{" "}
            included
            {amountMismatch
              ? ` - you entered ${formatPaise(amountPaise)}, double-check it`
              : ""}
          </p>
        ) : null}
        <TextInput
          label="UTR / transfer reference"
          placeholder="e.g. 420819223301"
          minLength={4}
          maxLength={40}
          value={utr}
          onChange={(event) => setUtr(event.target.value)}
        />
        <TextInput
          label="Note"
          hint="optional"
          maxLength={240}
          placeholder="Bank transfer received on…"
          value={note}
          onChange={(event) => setNote(event.target.value)}
        />
        <FormError error={mutation.error} />
        <Feedback message={feedback} />
        <ConfirmButton
          className="w-full"
          variant="primary"
          confirmLabel="Tap again to grant the plan"
          disabled={!valid}
          loading={mutation.isPending}
          onConfirm={() => void submit()}
        >
          Record payment
        </ConfirmButton>
        <p className="text-[11px] text-ink-muted">
          Double-check the UTR: this grants the plan immediately and is hard to undo.
        </p>
      </div>
    </AdminCard>
  );
}

/** Support gestures on one shop: extend time, allocate seats, suspend. */
function PlanActionsCard({
  merchantId,
  status,
}: {
  merchantId: string;
  status: string;
}) {
  const [days, setDays] = useState("30");
  const [seats, setSeats] = useState("");
  const [storage, setStorage] = useState("");
  const [reason, setReason] = useState("");
  const [feedback, setFeedback] = useState<string | null>(null);

  const extend = useExtendSubscription(merchantId);
  const saveSeats = useSetExtraSeats(merchantId);
  const saveStorage = useSetStoragePacks(merchantId);
  const setStatus = useSetMerchantStatus(merchantId);

  const daysNumber = Number(days);
  const seatsNumber = Number(seats);
  const storageNumber = Number(storage);
  const daysValid = Number.isInteger(daysNumber) && daysNumber >= 1 && daysNumber <= 3650;
  const seatsValid = seats.trim() !== "" && Number.isInteger(seatsNumber) && seatsNumber >= 0 && seatsNumber <= 22;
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

  return (
    <AdminCard title="Plan actions" hint="audited">
      <div className="space-y-4">
        <div>
          <p className="text-[13px] font-medium">Extend trial / paid period</p>
          <p className="text-[11px] text-ink-muted">
            Adds days to the running trial, or to the paid period (and marks it
            active).
          </p>
          <div className="mt-1 flex items-end gap-2">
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
            Extra staff logins beyond the plan's included seats (0-22). Clears
            any change the owner had scheduled.
          </p>
          <div className="mt-1 flex items-end gap-2">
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
            Media storage beyond the plan's included amount (0-100 packs).
          </p>
          <div className="mt-1 flex items-end gap-2">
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

        <div>
          <p className="flex items-center gap-1.5 text-[13px] font-medium">
            Shop status <StatusBadge status={status} />
          </p>
          {status === "active" ? (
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
                    setStatus.mutateAsync({ status: "suspended", reason: reason || undefined }),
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

        <FormError error={extend.error ?? saveSeats.error ?? saveStorage.error ?? setStatus.error} />
        <Feedback message={feedback} />
      </div>
    </AdminCard>
  );
}
