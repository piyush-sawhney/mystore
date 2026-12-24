import { Check, ChevronRight, Share2 } from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";

import { Button } from "../../components/ui/Button";
import { normalizeWeeklyHours } from "./settings/hours";
import { useItems, useShopSetupSummary } from "./hooks";
import { shopSetupGuideActiveKey, shopSetupGuideStepKey } from "../../lib/setupGuide";

type SetupStep = {
  id: string;
  title: string;
  description: string;
  done: boolean;
  href?: string;
  action?: string;
  optional?: boolean;
  skipKey?: "hours" | "payments";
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
  const shareFinished = shareChoice === "shared" || shareChoice === "skipped";
  const steps: SetupStep[] = [
    {
      id: "profile",
      title: "Review your shop details",
      description: "Check your shop name and WhatsApp number.",
      done: Boolean(
        data?.merchant?.display_name?.trim() && data?.storefront?.whatsapp_number?.trim(),
      ),
      href: "/app/settings?section=shop-profile",
      action: "Review",
    },
    {
      id: "logo",
      title: "Add a shop logo",
      description: "Help customers recognize your shop.",
      done: Boolean(data?.storefront?.logo_url),
      href: "/app/items?shopEdit=1",
      action: "Add logo",
    },
    {
      id: "cover",
      title: "Add a cover photo",
      description: "Give your storefront a welcoming banner.",
      done: Boolean(data?.storefront?.banner_url),
      href: "/app/items?shopEdit=1",
      action: "Add cover",
    },
    {
      id: "item",
      title: "Add your first item or service",
      description: "Customers need something to browse or book.",
      done: (items.data?.total ?? 0) > 0,
      href: "/app/items?new=1",
      action: "Add item",
    },
    {
      id: "hours",
      title: "Set your opening hours",
      description: "Show customers when you are available.",
      done: hoursConfigured || hoursSkipped,
      href: "/app/settings?section=opening-hours",
      action: "Set hours",
      optional: !hoursConfigured,
      skipKey: "hours",
    },
    {
      id: "payments",
      title: "Add your UPI details",
      description: "Make it easier for customers to pay you.",
      done: Boolean(data?.finance?.upi_id?.trim()) || paymentsSkipped,
      href: "/app/settings?section=payments-gst",
      action: "Set up payments",
      optional: !data?.finance?.upi_id?.trim(),
      skipKey: "payments",
    },
    {
      id: "share",
      title: "Share your shop link",
      description: "Invite at least 5 people to see your shop. This is optional.",
      done: shareFinished,
    },
  ];
  const completed = steps.filter((step) => step.done).length;
  const isReady = setup.isSuccess && items.isSuccess;

  useEffect(() => {
    if (!active || !isReady || completed !== steps.length) return;
    localStorage.removeItem(shopSetupGuideActiveKey(merchantId));
    setActive(false);
  }, [active, completed, isReady, merchantId, steps.length]);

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

  const progress = Math.round((completed / steps.length) * 100);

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
          <p className="mt-0.5 text-[13px] text-ink-secondary">
            A few quick steps to make your page ready for customers.
          </p>
        </div>
        <span className="shrink-0 rounded-full bg-brand-50 px-2.5 py-1 text-xs font-medium text-brand-700">
          {completed}/{steps.length}
        </span>
      </div>
      <div
        className="mt-3 h-1.5 overflow-hidden rounded-full bg-surface-subtle"
        role="progressbar"
        aria-label="Shop setup progress"
        aria-valuemin={0}
        aria-valuemax={steps.length}
        aria-valuenow={completed}
      >
        <div
          className="h-full rounded-full bg-brand-600 transition-all"
          style={{ width: `${progress}%` }}
        />
      </div>
      <ol className="mt-2 divide-y divide-border-subtle">
        {steps.map((step, index) => (
          <li key={step.id} className="flex items-start gap-3 py-3">
            <span
              className={
                step.done
                  ? "mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full bg-positive-50 text-positive-700"
                  : "mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full bg-surface-subtle text-xs font-medium text-ink-muted"
              }
            >
              {step.done ? <Check className="h-3.5 w-3.5" /> : index + 1}
            </span>
            <div className="min-w-0 flex-1">
              <p className={step.done ? "text-[13px] text-ink-muted line-through" : "text-[13px] font-medium"}>
                {step.title}
              </p>
              <p className="mt-0.5 text-xs text-ink-muted">{step.description}</p>
              {step.done ? (
                <p className="mt-1 text-xs font-medium text-positive-700">Done</p>
              ) : step.id === "share" ? (
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <Button
                    variant="secondary"
                    className="min-h-9 px-3 text-xs"
                    leading={<Share2 className="h-3.5 w-3.5" />}
                    onClick={onShare}
                  >
                    Share link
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
              ) : (
                <div className="mt-1 flex flex-wrap items-center gap-2">
                  <Link
                    to={step.href ?? "/app"}
                    className="inline-flex min-h-9 items-center gap-1 text-xs font-medium text-brand-700"
                  >
                    {step.action}
                    <ChevronRight className="h-3.5 w-3.5" />
                  </Link>
                  {step.optional ? (
                    <button
                      type="button"
                      className="min-h-9 px-2 text-xs text-ink-muted"
                      onClick={() => step.skipKey && skipStep(step.skipKey)}
                    >
                      {step.skipKey === "payments" ? "I use cash / other" : "Not needed"}
                    </button>
                  ) : null}
                </div>
              )}
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
