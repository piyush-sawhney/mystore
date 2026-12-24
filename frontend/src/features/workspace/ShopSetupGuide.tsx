import { Check, ExternalLink, Share2 } from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";

import { Button } from "../../components/ui/Button";
import { normalizeWeeklyHours } from "./settings/hours";
import { useItems, useShopSetupSummary } from "./hooks";
import { shopSetupGuideActiveKey, shopSetupGuideStepKey } from "../../lib/setupGuide";

type SetupStep = {
  id: string;
  title: string;
  done: boolean;
  tracked: boolean;
};

export function ShopSetupGuide({
  merchantId,
  onShare,
}: {
  merchantId: string;
  onShare: () => void;
}) {
  const [active, setActive] = useState(
    () => localStorage.getItem(shopSetupGuideActiveKey(merchantId)) === "1",
  );
  const [hoursSkipped, setHoursSkipped] = useState(
    () => localStorage.getItem(shopSetupGuideStepKey(merchantId, "hours")) === "skipped",
  );
  const [paymentsSkipped, setPaymentsSkipped] = useState(
    () => localStorage.getItem(shopSetupGuideStepKey(merchantId, "payments")) === "skipped",
  );
  const [shareChoice, setShareChoice] = useState(
    () => localStorage.getItem(shopSetupGuideStepKey(merchantId, "share")),
  );
  const setup = useShopSetupSummary(merchantId, active);
  const items = useItems(merchantId, active, "", 1);
  const data = setup.data;
  const hoursConfigured =
    Object.keys(normalizeWeeklyHours(data?.storefront?.weekly_hours)).length > 0;
  const itemAdded = (items.data?.total ?? 0) > 0;
  const designDone = Boolean(data?.storefront?.logo_url && data?.storefront?.banner_url);
  const hasShopDetails = Boolean(
    data?.storefront?.tagline?.trim() ||
      data?.storefront?.description?.trim() ||
      data?.storefront?.shop_notice?.trim(),
  );
  const paymentsDone = Boolean(data?.finance?.upi_id?.trim()) || paymentsSkipped;
  const shareFinished = shareChoice === "shared" || shareChoice === "skipped";
  const steps: SetupStep[] = [
    {
      id: "item",
      title: "Add an item",
      done: itemAdded,
      tracked: true,
    },
    {
      id: "design",
      title: "Design your store",
      done: designDone,
      tracked: true,
    },
    {
      id: "payments",
      title: "Set up payment",
      done: paymentsDone,
      tracked: true,
    },
    {
      id: "preview",
      title: "See your store",
      done: false,
      tracked: false,
    },
    {
      id: "share",
      title: "Share your store",
      done: shareFinished,
      tracked: true,
    },
  ];
  const trackedSteps = steps.filter((step) => step.tracked);
  const completed = trackedSteps.filter((step) => step.done).length;
  const isReady = setup.isSuccess && items.isSuccess;
  const [continueToShare, setContinueToShare] = useState(false);

  useEffect(() => {
    if (!active || !isReady || completed !== trackedSteps.length) return;
    localStorage.removeItem(shopSetupGuideActiveKey(merchantId));
    setActive(false);
  }, [active, completed, isReady, merchantId, trackedSteps.length]);

  if (!active) return null;

  if (setup.isError || items.isError) {
    return (
      <section className="rounded-2xl border border-danger-200 bg-danger-50 p-4">
        <h2 className="text-[15px] font-semibold text-danger-800">Shop setup guide</h2>
        <p className="mt-1 text-[13px] text-danger-700">
          Could not load your setup progress. Please retry.
        </p>
        <Button
          variant="secondary"
          className="mt-3"
          disabled={setup.isFetching || items.isFetching}
          onClick={() => {
            void setup.refetch();
            void items.refetch();
          }}
        >
          Retry
        </Button>
      </section>
    );
  }

  if (!setup.isSuccess || !items.isSuccess) {
    return (
      <section className="rounded-2xl border border-border-subtle bg-surface p-4 shadow-card">
        <h2 className="text-[15px] font-semibold">Getting your setup guide…</h2>
      </section>
    );
  }

  const firstIncomplete = trackedSteps.find((step) => !step.done);
  const currentStepId =
    firstIncomplete?.id === "share" && !continueToShare
      ? "preview"
      : (firstIncomplete?.id ?? "share");
  const progress = Math.round((completed / trackedSteps.length) * 100);

  const skipStep = (step: "hours" | "payments") => {
    localStorage.setItem(shopSetupGuideStepKey(merchantId, step), "skipped");
    if (step === "hours") setHoursSkipped(true);
    else setPaymentsSkipped(true);
  };

  const finishSharing = (choice: "shared" | "skipped") => {
    localStorage.setItem(shopSetupGuideStepKey(merchantId, "share"), choice);
    setShareChoice(choice);
  };

  return (
    <section className="rounded-2xl border border-brand-200 bg-surface p-4 shadow-card">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold">Set up your shop</h2>
        </div>
        <span className="shrink-0 rounded-full bg-brand-50 px-2.5 py-1 text-xs font-medium text-brand-700">
          {completed}/{trackedSteps.length}
        </span>
      </div>
      <div
        className="mt-3 h-1 overflow-hidden rounded-full bg-surface-subtle"
        role="progressbar"
        aria-label="Shop setup progress"
        aria-valuemin={0}
        aria-valuemax={trackedSteps.length}
        aria-valuenow={completed}
      >
        <div
          className="h-full rounded-full bg-brand-600 transition-all"
          style={{ width: `${progress}%` }}
        />
      </div>
      <ol aria-label="Shop setup steps" className="mt-4 grid grid-cols-5 gap-1">
        {steps.map((step, index) => (
          <li
            key={step.id}
            aria-current={currentStepId === step.id ? "step" : undefined}
            className="relative flex min-w-0 flex-col items-center gap-1 text-center"
          >
            {index < steps.length - 1 ? (
              <span
                aria-hidden="true"
                className="absolute left-1/2 right-[-50%] top-3 h-px bg-border-subtle"
              />
            ) : null}
            <span
              className={
                step.done
                  ? "z-10 grid h-6 w-6 place-items-center rounded-full bg-positive-50 text-positive-700"
                  : currentStepId === step.id
                    ? "z-10 grid h-6 w-6 place-items-center rounded-full bg-brand-600 text-xs font-semibold text-white"
                    : "z-10 grid h-6 w-6 place-items-center rounded-full bg-surface-subtle text-xs font-medium text-ink-muted"
              }
            >
              {step.done ? (
                <Check className="h-3.5 w-3.5" />
              ) : step.id === "preview" ? (
                <ExternalLink className="h-3 w-3" />
              ) : (
                index + 1
              )}
            </span>
            <span
              className={
                currentStepId === step.id
                  ? "text-[10px] font-semibold leading-tight text-brand-700"
                  : "text-[10px] leading-tight text-ink-muted"
              }
            >
              {step.title}
            </span>
          </li>
        ))}
      </ol>
      <div className="mt-4 rounded-xl bg-surface-subtle p-3">
        {currentStepId === "item" ? (
          <>
            <h3 className="text-[13px] font-semibold">Add your first item or service</h3>
            <p className="mt-0.5 text-xs text-ink-secondary">
              Give customers something to browse or book.
            </p>
            <Link
              to="/app/items?new=1"
              className="mt-2 inline-flex min-h-9 items-center text-xs font-semibold text-brand-700"
            >
              Add an item <ExternalLink className="ml-1 h-3.5 w-3.5" />
            </Link>
          </>
        ) : currentStepId === "design" ? (
          <>
            <h3 className="text-[13px] font-semibold">Make the page feel like your shop</h3>
            <p className="mt-0.5 text-xs text-ink-secondary">
              Add a logo and cover, then personalize the details customers see.
            </p>
            <details className="mt-2 text-xs text-ink-secondary">
              <summary className="min-h-8 cursor-pointer font-medium text-brand-700">
                Tips for designing your store
              </summary>
              <ul className="space-y-1 pb-1 pl-4">
                <li>Tap the round logo area to add your shop logo.</li>
                <li>Tap the cover area to add a banner photo.</li>
                <li>Use Edit shop for your tagline, description, and shop notice.</li>
                <li>
                  Opening hours: {hoursConfigured ? "already set" : hoursSkipped ? "skipped" : "optional"}.
                </li>
              </ul>
            </details>
            <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
              <Link
                to="/app/items?shopEdit=1"
                className="inline-flex min-h-9 items-center text-xs font-semibold text-brand-700"
              >
                Design your store <ExternalLink className="ml-1 h-3.5 w-3.5" />
              </Link>
              {!hoursConfigured && !hoursSkipped ? (
                <>
                  <Link
                    to="/app/settings?section=opening-hours"
                    className="inline-flex min-h-9 items-center text-xs font-medium text-brand-700"
                  >
                    Set hours
                  </Link>
                  <button
                    type="button"
                    className="min-h-9 px-1 text-xs text-ink-muted"
                    onClick={() => skipStep("hours")}
                  >
                    Not needed
                  </button>
                </>
              ) : null}
            </div>
            <div className="mt-1 flex flex-wrap gap-x-2 gap-y-1 text-[11px] text-ink-muted">
              <span>Logo: {data?.storefront?.logo_url ? "added" : "needed"}</span>
              <span>Cover: {data?.storefront?.banner_url ? "added" : "needed"}</span>
              <span>Details: {hasShopDetails ? "added" : "optional"}</span>
            </div>
          </>
        ) : currentStepId === "payments" ? (
          <>
            <h3 className="text-[13px] font-semibold">Set up how customers can pay</h3>
            <p className="mt-0.5 text-xs text-ink-secondary">
              Add UPI details or skip if you use cash or another payment method.
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <Link
                to="/app/settings?section=payments-gst"
                className="inline-flex min-h-9 items-center text-xs font-semibold text-brand-700"
              >
                Set up payment <ExternalLink className="ml-1 h-3.5 w-3.5" />
              </Link>
              {!data?.finance?.upi_id?.trim() && !paymentsSkipped ? (
                <button
                  type="button"
                  className="min-h-9 px-1 text-xs text-ink-muted"
                  onClick={() => skipStep("payments")}
                >
                  I use cash / other
                </button>
              ) : null}
            </div>
          </>
        ) : currentStepId === "preview" ? (
          <>
            <h3 className="text-[13px] font-semibold">See your public storefront</h3>
            <p className="mt-0.5 text-xs text-ink-secondary">
              Your shop is live. Take a look at the page customers will see.
            </p>
            {data?.merchant?.slug ? (
              <a
                href={`${window.location.origin}/${data.merchant.slug}`}
                target="_blank"
                rel="noreferrer"
                className="mt-2 inline-flex min-h-9 items-center text-xs font-semibold text-brand-700"
              >
                View my storefront <ExternalLink className="ml-1 h-3.5 w-3.5" />
              </a>
            ) : null}
            <div>
              <button
                type="button"
                className="mt-1 min-h-9 text-xs font-medium text-ink-muted"
                onClick={() => setContinueToShare(true)}
              >
                Continue to sharing
              </button>
            </div>
          </>
        ) : (
          <>
            <h3 className="text-[13px] font-semibold">Share your shop and invite orders</h3>
            <p className="mt-0.5 text-xs text-ink-secondary">
              Send your public storefront link to people who might order from you.
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <Button
                variant="secondary"
                className="min-h-9 px-3 text-xs"
                leading={<Share2 className="h-3.5 w-3.5" />}
                onClick={onShare}
              >
                Share storefront
              </Button>
              <button
                type="button"
                className="min-h-9 px-2 text-xs font-medium text-brand-700"
                onClick={() => finishSharing("shared")}
              >
                I shared it
              </button>
              <button
                type="button"
                className="min-h-9 px-2 text-xs text-ink-muted"
                onClick={() => finishSharing("skipped")}
              >
                Skip
              </button>
            </div>
          </>
        )}
      </div>
    </section>
  );
}
