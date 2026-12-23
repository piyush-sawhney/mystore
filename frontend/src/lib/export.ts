import { tokenStore } from "../api/client";
import { configValue } from "./runtime-config";

/** Download the full merchant data export (zip) using the current session. */
export async function downloadMerchantExport(
  merchantId: string,
  slug?: string | null,
): Promise<void> {
  const base = configValue(
    "apiBase",
    import.meta.env.VITE_API_BASE as string | undefined,
    "",
  );
  const response = await fetch(`${base}/api/v1/m/${merchantId}/billing/export`, {
    headers: { Authorization: `Bearer ${tokenStore.access}` },
  });
  if (!response.ok) throw new Error("Export failed. Try again in a few minutes.");
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `mystore-${slug ?? "export"}.zip`;
  anchor.click();
  URL.revokeObjectURL(url);
}
