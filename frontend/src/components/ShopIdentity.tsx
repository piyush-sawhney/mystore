import type { ReactNode } from "react";

import { useShopBranding } from "../features/workspace/hooks";
import { cn, initials } from "../lib/utils";

/**
 * Shop name that always renders in full: the font shrinks with the name's
 * length and long words wrap instead of being clipped with an ellipsis.
 */
export function shopNameFontSize(name: string, base = 16, min = 11): number {
  const length = Array.from(name).length;
  return Math.max(min, base - Math.max(0, length - 20) * 0.25);
}

export function ShopName({
  name,
  baseSize = 16,
  minSize = 11,
  className,
}: {
  name: string;
  baseSize?: number;
  minSize?: number;
  className?: string;
}): ReactNode {
  return (
    <span
      className={cn(
        "min-w-0 whitespace-normal break-words font-semibold leading-tight",
        className,
      )}
      style={{ fontSize: `${shopNameFontSize(name, baseSize, minSize)}px` }}
    >
      {name}
    </span>
  );
}

/** Real shop logo when uploaded, initials fallback otherwise. */
export function ShopLogo({
  merchantId,
  name,
  className,
}: {
  merchantId: string;
  name: string;
  className?: string;
}) {
  const { logoUrl } = useShopBranding(merchantId);
  if (logoUrl) {
    return (
      <img
        src={logoUrl}
        alt=""
        className={cn("shrink-0 rounded-full object-cover", className)}
      />
    );
  }
  return (
    <span
      aria-hidden
      className={cn(
        "spatial-inset grid shrink-0 place-items-center rounded-full text-xs font-semibold text-brand-700",
        className,
      )}
    >
      {initials(name)}
    </span>
  );
}
