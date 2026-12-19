import { useEffect, useState } from "react";

import { Button, type ButtonProps } from "./Button";

/**
 * Two-tap destructive button - the app has no browser dialogs.
 * First tap arms it ("Tap again..."), second tap runs the action; it disarms
 * itself after a few seconds or when it loses focus.
 */
export function ConfirmButton({
  onConfirm,
  confirmLabel = "Tap again to confirm",
  children,
  ...props
}: ButtonProps & { onConfirm: () => void; confirmLabel?: string }) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const timer = window.setTimeout(() => setArmed(false), 4000);
    return () => window.clearTimeout(timer);
  }, [armed]);
  return (
    <Button
      {...props}
      variant={armed ? "danger" : props.variant}
      onBlur={() => setArmed(false)}
      onClick={() => {
        if (armed) {
          setArmed(false);
          onConfirm();
        } else {
          setArmed(true);
        }
      }}
    >
      {armed ? confirmLabel : children}
    </Button>
  );
}
