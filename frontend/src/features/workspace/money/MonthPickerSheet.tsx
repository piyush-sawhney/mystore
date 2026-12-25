import { ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useState } from "react";

import { AdaptiveSheet } from "../../../components/ui/AdaptiveSheet";
import { Button } from "../../../components/ui/Button";
import { cn } from "../../../lib/utils";
import { currentMonth } from "./month";

const MONTH_SHORT = Array.from({ length: 12 }, (_, index) =>
  new Intl.DateTimeFormat("en-IN", { month: "short" }).format(new Date(2020, index, 1)),
);

/** Jump straight to any past month instead of tapping the arrows repeatedly. */
export function MonthPickerSheet({
  open,
  onOpenChange,
  month,
  onChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  month: string;
  onChange: (month: string) => void;
}) {
  const today = currentMonth();
  const currentYear = Number(today.split("-")[0]);
  const [year, setYear] = useState(Number(month.split("-")[0]));

  useEffect(() => {
    if (open) setYear(Number(month.split("-")[0]));
  }, [open, month]);

  const choose = (monthIndex: number) => {
    const value = `${year}-${String(monthIndex + 1).padStart(2, "0")}`;
    if (value > today) return;
    onChange(value);
    onOpenChange(false);
  };

  return (
    <AdaptiveSheet
      open={open}
      onOpenChange={onOpenChange}
      title="Choose month"
      footer={
        <Button
          variant="secondary"
          className="w-full"
          onClick={() => {
            onChange(today);
            onOpenChange(false);
          }}
        >
          This month
        </Button>
      }
    >
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <button
            type="button"
            aria-label="Previous year"
            className="spatial-icon-key grid h-11 w-11 place-items-center rounded-lg text-ink-secondary"
            onClick={() => setYear((value) => value - 1)}
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <span className="text-[15px] font-semibold">{year}</span>
          <button
            type="button"
            aria-label="Next year"
            disabled={year >= currentYear}
            className="spatial-icon-key grid h-11 w-11 place-items-center rounded-lg text-ink-secondary disabled:opacity-40"
            onClick={() => setYear((value) => value + 1)}
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
        <div className="grid grid-cols-3 gap-2">
          {MONTH_SHORT.map((label, index) => {
            const value = `${year}-${String(index + 1).padStart(2, "0")}`;
            const disabled = value > today;
            const selected = value === month;
            return (
              <button
                key={label}
                type="button"
                disabled={disabled}
                aria-pressed={selected}
                onClick={() => choose(index)}
                data-active={selected || undefined}
                className={cn(
                  "spatial-chip min-h-11 rounded-xl border text-[14px] font-medium disabled:opacity-35",
                  selected
                    ? "border-brand-600 bg-brand-50 text-brand-700 ring-1 ring-brand-200"
                    : "border-border-subtle bg-surface text-ink-secondary",
                )}
              >
                {label}
              </button>
            );
          })}
        </div>
      </div>
    </AdaptiveSheet>
  );
}
