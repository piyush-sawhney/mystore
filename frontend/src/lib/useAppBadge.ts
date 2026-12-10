import { useEffect } from "react";

type BadgeNavigator = Navigator & {
  setAppBadge?: (count?: number) => Promise<void>;
  clearAppBadge?: () => Promise<void>;
};

/**
 * Badging API (Android Chrome / installed desktop PWAs): show pending work on
 * the app icon. Silently does nothing where the API is missing.
 */
export function useAppBadge(count: number): void {
  useEffect(() => {
    const navigatorWithBadge = navigator as BadgeNavigator;
    if (count > 0) {
      void navigatorWithBadge.setAppBadge?.(count).catch(() => {});
    } else {
      void navigatorWithBadge.clearAppBadge?.().catch(() => {});
    }
  }, [count]);
}
