import { useEffect, useRef } from "react";

const HISTORY_MARKER = "__mystoreHistoryBack";

/**
 * Turns the browser/device back button into an in-app back action while
 * `active` is true. One history entry is pushed when the flow opens; when
 * `onBack` returns true the flow stays open and the entry is re-armed, when it
 * returns false the sheet closes. Closing through the UI removes the pushed
 * entry so history stays clean.
 */
export function useHistoryBack(active: boolean, onBack: () => boolean) {
  const onBackRef = useRef(onBack);
  onBackRef.current = onBack;
  const markerRef = useRef<string | null>(null);
  const closedByPopRef = useRef(false);
  const removeTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!active) return;
    if (removeTimerRef.current !== null) {
      window.clearTimeout(removeTimerRef.current);
      removeTimerRef.current = null;
    }

    const createMarker = () => {
      const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
      markerRef.current = id;
      return id;
    };
    const pushMarker = () => {
      const id = createMarker();
      window.history.pushState({ ...window.history.state, [HISTORY_MARKER]: id }, "");
    };

    // StrictMode runs effects twice in development: reuse a marker pushed by
    // the first pass instead of stacking two entries.
    if (markerRef.current === null) pushMarker();
    closedByPopRef.current = false;

    const onPopState = () => {
      const marker = markerRef.current;
      if (!marker) return;
      const current = (window.history.state as Record<string, unknown> | null) ?? {};
      if (current[HISTORY_MARKER] === marker) return;
      markerRef.current = null;
      const keepOpen = onBackRef.current();
      if (keepOpen) {
        pushMarker();
      } else {
        closedByPopRef.current = true;
      }
    };

    window.addEventListener("popstate", onPopState);
    return () => {
      window.removeEventListener("popstate", onPopState);
      const marker = markerRef.current;
      if (marker && !closedByPopRef.current) {
        // Defer so StrictMode's immediate remount cancels the removal.
        removeTimerRef.current = window.setTimeout(() => {
          removeTimerRef.current = null;
          if (markerRef.current !== marker) return;
          markerRef.current = null;
          window.history.back();
        }, 0);
      }
    };
  }, [active]);
}
