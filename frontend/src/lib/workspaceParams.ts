import { useCallback } from "react";
import { useSearchParams } from "react-router-dom";

/**
 * Workspace URL state helper.
 *
 * Action sheets and filters live in the URL so links and PWA shortcuts can
 * open them directly, but updates use `replace: true` so browser/Android Back
 * returns to the previous screen instead of stepping through each tap.
 * Updates are functional and atomic: two changes in one event (for example
 * closing New Order while opening Order Detail) cannot clobber each other.
 */
export function useWorkspaceParams() {
  const [params, setParams] = useSearchParams();
  const update = useCallback(
    (mutate: (next: URLSearchParams) => void) => {
      setParams(
        (current) => {
          const next = new URLSearchParams(current);
          mutate(next);
          return next;
        },
        { replace: true },
      );
    },
    [setParams],
  );
  return { params, update };
}

export function setParam(next: URLSearchParams, key: string, value: string | null) {
  if (value === null) next.delete(key);
  else next.set(key, value);
}
