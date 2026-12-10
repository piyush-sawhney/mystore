import { useEffect, useState } from "react";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

let deferred: BeforeInstallPromptEvent | null = null;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

/**
 * Call once from the entry module: `beforeinstallprompt` can fire before
 * React mounts, and Chrome only lets us keep the event we captured.
 */
export function captureInstallPrompt(): void {
  if (typeof window === "undefined") return;
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    deferred = event as BeforeInstallPromptEvent;
    emit();
  });
  window.addEventListener("appinstalled", () => {
    deferred = null;
    emit();
  });
}

export function isStandalone(): boolean {
  if (typeof window === "undefined") return false;
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

/** iOS Safari has no install event - it needs the Share -> Add to Home Screen card. */
export function isIosSafari(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent;
  const isIos = /iPad|iPhone|iPod/.test(ua) || (ua.includes("Macintosh") && "ontouchend" in document);
  // Chrome/Firefox/Edge on iOS cannot add to the home screen from their own UI.
  return isIos && !/CriOS|FxiOS|EdgiOS/.test(ua);
}

export function useInstallPrompt() {
  const [canInstall, setCanInstall] = useState(Boolean(deferred));

  useEffect(() => {
    const listener = () => setCanInstall(Boolean(deferred));
    listeners.add(listener);
    listener();
    return () => {
      listeners.delete(listener);
    };
  }, []);

  const install = async (): Promise<boolean> => {
    const event = deferred;
    if (!event) return false;
    await event.prompt();
    const choice = await event.userChoice;
    deferred = null;
    emit();
    return choice.outcome === "accepted";
  };

  return { canInstall, install };
}
