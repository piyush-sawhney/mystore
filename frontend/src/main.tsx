import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";

import { App } from "./App";
import { captureInstallPrompt } from "./lib/install";
import "./styles/tokens.css";
import "./styles/spatial.css";
import "./styles/thermal.css";

// Keep an early `beforeinstallprompt` event for the Settings install card.
captureInstallPrompt();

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
