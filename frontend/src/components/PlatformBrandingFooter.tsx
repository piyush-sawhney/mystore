import { APP_BASE_URL, APP_DOMAIN } from "../lib/brand";
import { cn } from "../lib/utils";

export type BrandingSurface = "storefront" | "tracking" | "bill";

/**
 * Static viral self-marketing footer. Shown by default on Free / Solo tiers
 * (`show_platform_branding`); merchants on plans that hide it pass
 * `hidden`.
 */
export function PlatformBrandingFooter({
  surface,
  merchantSlug,
  hidden = false,
  className,
}: {
  surface: BrandingSurface;
  merchantSlug?: string;
  hidden?: boolean;
  className?: string;
}) {
  if (hidden) return null;

  const ref = merchantSlug ? `?ref=${encodeURIComponent(merchantSlug)}&src=${surface}` : "";
  const href = `${APP_BASE_URL}/start${ref}`;

  if (surface === "storefront") {
    return (
      <div className={cn("flex justify-center py-6", className)}>
        <a
          href={href}
          className="rounded-full border border-sf-outline-variant bg-sf-surface-container-low px-4 py-2 text-xs font-medium text-sf-on-surface-variant transition hover:bg-sf-surface-container"
        >
          Create your free business page on {APP_DOMAIN} →
        </a>
      </div>
    );
  }

  if (surface === "tracking") {
    return (
      <p className={cn("py-3 text-center text-xs text-ink-muted", className)}>
        Powered by {APP_DOMAIN} • Free orders &amp; billing for small businesses
      </p>
    );
  }

  return (
    <p className={cn("mt-4 text-center text-[10px] text-ink-muted", className)}>
      Generated with {APP_DOMAIN}
    </p>
  );
}
