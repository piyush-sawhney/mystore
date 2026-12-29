import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";

import { App } from "./App";
import { installPageFocusScroll } from "./lib/focusScroll";
import { captureInstallPrompt } from "./lib/install";
import { initTheme } from "./lib/theme";
import "./styles/tokens.css";
import "./styles/spatial.css";
import "./styles/thermal.css";

// Apply the saved/system theme before React renders (the external
// public/theme-init.js already set data-theme before first paint).
initTheme();

// Keep an early `beforeinstallprompt` event for the Settings install card.
captureInstallPrompt();

// Keep focused fields visible above the mobile keyboard on ordinary pages.
installPageFocusScroll();

// Register the Workbox service worker without shipping workbox-window in the
// public storefront entry bundle.
if (import.meta.env.PROD && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    void navigator.serviceWorker.register("/sw.js");
  });
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </StrictMode>,
);
