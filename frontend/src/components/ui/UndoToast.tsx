import { useEffect } from "react";

import { Button } from "./Button";

export interface UndoToastState {
  message: string;
  onUndo?: () => void;
}

/** 5-second reversible action toast, docked above the bottom navigation. */
export function UndoToast({
  state,
  onDismiss,
  duration = 5000,
}: {
  state: UndoToastState | null;
  onDismiss: () => void;
  duration?: number;
}) {
  useEffect(() => {
    if (!state) return;
    const timer = window.setTimeout(onDismiss, duration);
    return () => window.clearTimeout(timer);
  }, [state, duration, onDismiss]);

  if (!state) return null;
  return (
    <div
      role="status"
      className="fixed inset-x-4 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-50 mx-auto flex max-w-md items-center justify-between gap-3 rounded-xl bg-ink-primary px-4 py-2.5 text-ink-inverse shadow-sheet md:bottom-6"
    >
      <span className="text-[15px]">{state.message}</span>
      {state.onUndo ? (
        <Button
          size="md"
          variant="ghost"
          className="h-9 shrink-0 px-2 text-brand-200 hover:bg-white/10"
          onClick={() => {
            state.onUndo?.();
            onDismiss();
          }}
        >
          Undo
        </Button>
      ) : null}
    </div>
  );
}
