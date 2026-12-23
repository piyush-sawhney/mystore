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

/**
 * Dependency-free sparkline: a normalised polyline with a soft area fill.
 * Desktop-only admin surface, so a 100x36 viewBox stretched to the card is
 * enough - no chart library for three tiny trends.
 */
export function Sparkline({
  values,
  tone = "brand",
  className,
}: {
  values: number[];
  tone?: "brand" | "positive" | "attention";
  className?: string;
}) {
  const height = 36;
  const width = 100;
  const max = Math.max(...values, 1);
  const step = values.length > 1 ? width / (values.length - 1) : width;
  const points = values
    .map((value, index) => {
      const x = index * step;
      const y = height - 2 - (value / max) * (height - 6);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      className={cn("h-9 w-full", className)}
      aria-hidden
    >
      <polygon points={`0,${height} ${points} ${width},${height}`} className={toneFill[tone]} />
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
