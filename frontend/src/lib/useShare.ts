import { useCallback } from "react";

import { useCopy } from "./useCopy";

/**
 * Native share sheet where supported (phones), clipboard elsewhere.
 * `shared` is only true after the clipboard fallback so the button can
 * confirm the copy; the native share dialog is its own confirmation.
 */
export function useShare() {
  const { copied, copy } = useCopy();

  const share = useCallback(
    async (data: { title?: string; text?: string; url: string }) => {
      if (typeof navigator !== "undefined" && navigator.share) {
        try {
          await navigator.share(data);
          return true;
        } catch (err) {
          // The user dismissed the share sheet: don't copy behind their back.
          if (err instanceof DOMException && err.name === "AbortError") return false;
        }
      }
      // Clipboard fallback copies the full message, not just the URL, so
      // the recipient still gets the context the merchant composed.
      const full = data.text ? `${data.text}\n${data.url}` : data.url;
      return copy(full);
    },
    [copy],
  );

  return { shared: copied, share };
}
