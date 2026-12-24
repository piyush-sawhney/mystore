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

export interface InstallInstructions {
  title: string;
  steps: string[];
  note?: string;
}

export function getInstallInstructions(): InstallInstructions {
  if (typeof navigator === "undefined") {
    return {
      title: "Install from your browser",
      steps: ["Open your browser menu and look for Install app or Add to Home Screen."],
    };
  }

  const ua = navigator.userAgent;
  const isIos =
    /iPad|iPhone|iPod/.test(ua) ||
    (ua.includes("Macintosh") && typeof document !== "undefined" && "ontouchend" in document);
  const isAndroid = /Android/i.test(ua);
  const isEdge = /Edg(?:A|iOS|OS)?\//.test(ua);
  const isFirefox = /Firefox|FxiOS/.test(ua);
  const isOpera = /OPR\/|Opera/i.test(ua);
  const isChrome = /Chrome|CriOS/.test(ua);
  const isSafari = /Safari/i.test(ua) && !isEdge && !isFirefox && !isOpera && !isChrome;

  if (isIos) {
    return {
      title: "Add to Home Screen",
      steps: [
        "Tap Share in your browser toolbar.",
        "Choose Add to Home Screen, then tap Add.",
      ],
      note: "If you don't see that option, open this page in Safari and try again.",
    };
  }

  if (isSafari && /Macintosh|Mac OS X/.test(ua)) {
    return {
      title: "Add this app to your Mac",
      steps: ["In Safari, choose File > Add to Dock, then confirm."],
      note: "This requires macOS Sonoma 14 or later. On older macOS, use Chrome or Edge.",
    };
  }

  if (isAndroid) {
    return {
      title: "Install from your browser",
      steps: [
        "Open your browser menu.",
        "Choose Install app or Add to Home Screen. The wording varies by browser.",
        "Confirm to add the app to your device.",
      ],
    };
  }

  if (isFirefox) {
    return {
      title: "Install this app",
      steps: ["Firefox on desktop does not offer built-in PWA installation."],
      note: "Open this page in Chrome or Edge and use its Install option.",
    };
  }

  if (isEdge) {
    return {
      title: "Install from Microsoft Edge",
      steps: [
        "Open Settings and more (the three-dot menu), then Apps.",
        "Choose Install this site as an app and confirm.",
      ],
    };
  }

  if (isOpera) {
    return {
      title: "Install from Opera",
      steps: ["Open the Opera menu and look for Install app or Add to Home Screen."],
      note: "If no install option is available, open this page in Chrome or Edge.",
    };
  }

  if (isChrome) {
    return {
      title: "Install from Google Chrome",
      steps: [
        "Select the Install icon in the address bar, or open the three-dot menu.",
        "Choose Install page as app and confirm.",
      ],
    };
  }

  return {
    title: "Install from your browser",
    steps: ["Open your browser menu and look for Install app or Add to Home Screen."],
    note: "If that option is not available, open this page in Chrome or Edge.",
  };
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
