import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { errorMessage } from "../api/client";
import { AdaptiveSheet } from "../components/ui/AdaptiveSheet";
import { Button } from "../components/ui/Button";
import { localSummary } from "./db";
import { importLocalData, type ImportSummary } from "./import";
import type { LocalSummary } from "./types";

/**
 * One-time offer to move the browser-only shop into the signed-in account.
 * Nothing is uploaded until the merchant taps the button.
 */
export function ImportLocalData({ merchantId }: { merchantId: string }) {
  const queryClient = useQueryClient();
  const [summary, setSummary] = useState<LocalSummary | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ImportSummary | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let alive = true;
    void localSummary().then((counts) => {
      if (!alive) return;
      if (counts.items + counts.customers + counts.orders > 0) {
        setSummary(counts);
        setOpen(true);
      }
    });
    return () => {
      alive = false;
    };
  }, []);

  const run = async () => {
    setBusy(true);
    setError("");
    try {
      const outcome = await importLocalData(merchantId);
      setResult(outcome);
      await queryClient.invalidateQueries();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AdaptiveSheet
      open={open}
      onOpenChange={setOpen}
      title={result ? "Local shop imported" : "Bring your local shop?"}
      footer={
        result ? (
          <Button className="w-full" size="lg" onClick={() => setOpen(false)}>
            Done
          </Button>
        ) : (
          <div className="flex gap-2">
            <Button variant="secondary" className="flex-1" onClick={() => setOpen(false)}>
              Not now
            </Button>
            <Button className="flex-1" loading={busy} onClick={() => void run()}>
              Bring my data
            </Button>
          </div>
        )
      }
    >
      <div className="space-y-3 pb-2 text-[15px] text-ink-secondary">
        {result ? (
          <>
            <p className="text-ink-primary">
              Imported {result.items} items, {result.customers} customers and {result.orders}{" "}
              orders into this shop.
            </p>
            {result.skipped > 0 ? (
              <p className="rounded-xl bg-attention-50 px-3 py-2 text-[13px] text-attention-700">
                {result.skipped} entries could not be imported (for example a duplicate phone
                number). They are still saved in this browser - fix them and import again.
              </p>
            ) : (
              <p className="text-[13px]">
                The browser copy was removed - everything now lives in your shop.
              </p>
            )}
          </>
        ) : (
          <>
            <p className="text-ink-primary">
              You have {summary?.items ?? 0} items, {summary?.customers ?? 0} customers and{" "}
              {summary?.orders ?? 0} orders saved in this browser.
            </p>
            <p className="text-[13px]">
              Bring them into this shop? Nothing is uploaded until you tap the button, and the
              browser copy is removed only after a clean import.
            </p>
          </>
        )}
        {error ? (
          <p className="rounded-xl bg-danger-50 px-3 py-2 text-[13px] text-danger-700">{error}</p>
        ) : null}
      </div>
    </AdaptiveSheet>
  );
}
