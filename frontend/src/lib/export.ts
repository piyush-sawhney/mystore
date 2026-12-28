import { tokenStore } from "../api/client";
import { configValue } from "./runtime-config";

export interface ExportRange {
  /** Inclusive start day, `YYYY-MM-DD` in the shop's timezone. */
  from?: string | null;
  /** Inclusive end day, `YYYY-MM-DD` in the shop's timezone. */
  to?: string | null;
}

function filenameFromDisposition(header: string | null): string | null {
  if (!header) return null;
  const match = /filename="?([^";]+)"?/i.exec(header);
  return match?.[1] ?? null;
}

/** Download the merchant data export (CSV files in a ZIP) for a period. */
export async function downloadMerchantExport(
  merchantId: string,
  slug?: string | null,
  range?: ExportRange,
): Promise<void> {
  const base = configValue(
    "apiBase",
    import.meta.env.VITE_API_BASE as string | undefined,
    "",
  );
  const query = new URLSearchParams();
  if (range?.from) query.set("date_from", range.from);
  if (range?.to) query.set("date_to", range.to);
  const qs = query.toString();
  const response = await fetch(
    `${base}/api/v1/m/${merchantId}/billing/export${qs ? `?${qs}` : ""}`,
    { headers: { Authorization: `Bearer ${tokenStore.access}` } },
  );
  if (!response.ok) {
    let message = "Export failed. Try again in a few minutes.";
    try {
      const problem = (await response.json()) as { detail?: string };
      if (problem?.detail) message = problem.detail;
    } catch {
      /* non-JSON error body: keep the generic message */
    }
    throw new Error(message);
  }
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  const filename =
    filenameFromDisposition(response.headers.get("Content-Disposition")) ??
    `${slug ?? "mystore"}-export.zip`;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}
