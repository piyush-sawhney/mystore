import { cn } from "../../lib/utils";

const toneFill: Record<string, string> = {
  brand: "fill-brand-100",
  positive: "fill-positive-50",
  attention: "fill-attention-50",
};

const toneStroke: Record<string, string> = {
  brand: "stroke-brand-600",
  positive: "stroke-positive-700",
  attention: "stroke-attention-700",
};

const toneBar: Record<string, string> = {
  brand: "bg-brand-600",
  positive: "bg-positive-600",
  attention: "bg-attention-600",
};

/**
 * Dependency-free chart: a normalised polyline with a soft area fill, or a
 * compact bar series. Desktop-first admin surface, so a 100x36 viewBox
 * stretched to the card is enough - no chart library for a few tiny trends.
 */
export function Sparkline({
  values,
  labels,
  tone = "brand",
  mode = "line",
  className,
  ariaLabel,
}: {
  values: number[];
  labels?: string[];
  tone?: "brand" | "positive" | "attention";
  mode?: "line" | "bars";
  className?: string;
  ariaLabel?: string;
}) {
  const height = 36;
  const width = 100;
  const safeValues = values.length > 0 ? values : [0];

  if (mode === "bars") {
    const max = Math.max(...safeValues, 1);
    return (
      <div
        className={cn("flex h-9 w-full items-end gap-[1px]", className)}
        role="img"
        aria-label={
          ariaLabel ??
          `Bar chart, ${safeValues.length} points, total ${safeValues.reduce((a, b) => a + b, 0)}`
        }
      >
        {safeValues.map((value, index) => {
          const pct = value <= 0 ? 0 : Math.max(2, (value / max) * 100);
          const label = labels?.[index];
          return (
            <div
              key={`${index}-${label ?? ""}`}
              className="flex h-full flex-1 items-end"
              title={label ? `${label}: ${value}` : String(value)}
            >
              <div
                className={cn("w-full rounded-t-[2px]", toneBar[tone])}
                style={{ height: `${pct}%` }}
              />
            </div>
          );
        })}
      </div>
    );
  }

  const max = Math.max(...safeValues, 1);
  const step = safeValues.length > 1 ? width / (safeValues.length - 1) : width;
  const points = safeValues
    .map((value, index) => {
      const x = index * step;
      const y = height - 2 - (value / max) * (height - 6);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
  const total = safeValues.reduce((a, b) => a + b, 0);

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      className={cn("h-9 w-full", className)}
      role="img"
      aria-label={ariaLabel ?? `Line chart, ${safeValues.length} points, total ${total}`}
    >
      <title>{`Trend over ${safeValues.length} days · total ${total}`}</title>
      <polygon
        points={`0,${height} ${points} ${width},${height}`}
        className={toneFill[tone]}
      />
      <polyline
        points={points}
        fill="none"
        strokeWidth={1.5}
        vectorEffect="non-scaling-stroke"
        className={toneStroke[tone]}
      />
    </svg>
  );
}
