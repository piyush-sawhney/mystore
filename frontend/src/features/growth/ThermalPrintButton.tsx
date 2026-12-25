import { Printer } from "lucide-react";
import { useState } from "react";

import { cn } from "../../lib/utils";

/**
 * Prints the receipt currently on screen as a 58mm or 80mm thermal slip.
 * thermal.css takes over only while the body carries the print classes.
 */
export function ThermalPrintButton({ className }: { className?: string }) {
  const [width, setWidth] = useState<"58" | "80">("58");

  const print = () => {
    const classes = ["thermal-print", `thermal-${width}`];
    document.body.classList.add(...classes);
    const cleanup = () => {
      document.body.classList.remove(...classes);
      window.removeEventListener("afterprint", cleanup);
    };
    window.addEventListener("afterprint", cleanup);
    window.print();
    window.setTimeout(cleanup, 1500);
  };

  return (
    <div className={cn("no-print flex items-center gap-1.5", className)}>
      <label className="sr-only" htmlFor="thermal-width">
        Slip width
      </label>
      <select
        id="thermal-width"
        value={width}
        onChange={(event) => setWidth(event.target.value as "58" | "80")}
        className="spatial-field h-11 rounded-xl border border-border-subtle bg-surface px-2 text-[13px]"
      >
        <option value="58">58mm</option>
        <option value="80">80mm</option>
      </select>
      <button
        onClick={print}
        className="spatial-key spatial-key-secondary inline-flex h-11 items-center gap-1.5 rounded-xl border border-border-strong bg-surface px-3 text-[13px] font-medium hover:bg-surface-subtle"
      >
        <Printer className="h-4 w-4" /> Print Slip
      </button>
    </div>
  );
}
