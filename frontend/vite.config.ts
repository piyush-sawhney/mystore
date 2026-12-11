import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig({
  server: {
    proxy: {
      "/api": { target: "http://localhost:8000", changeOrigin: true },
      "/media": { target: "http://localhost:8000", changeOrigin: true },
    },
  },
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      strategies: "injectManifest",
      srcDir: "src",
      filename: "sw.ts",
      registerType: "autoUpdate",
      injectRegister: null,
      injectManifest: {
        globPatterns: ["**/*.{js,css,html,woff2,svg,png,webp}"],
      },
      manifest: {
        id: "/",
        scope: "/",
        name: "MyStore",
        short_name: "MyStore",
        description: "Your shop, your customers, your page - all in one place.",
        theme_color: "#FAF8F5",
        background_color: "#FAF8F5",
        display: "standalone",
        start_url: "/app",
        icons: [
          { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
        ],
        shortcuts: [
          { name: "New Bill", url: "/app/orders?new=1", icons: [{ src: "/icons/icon-192.png", sizes: "192x192" }] },
          { name: "Add Expense", url: "/app/money?new=1", icons: [{ src: "/icons/icon-192.png", sizes: "192x192" }] },
          { name: "Customers", url: "/app/customers", icons: [{ src: "/icons/icon-192.png", sizes: "192x192" }] },
        ],
      },
    }),
  ],
  build: {
    // Route-level dynamic imports isolate the 4 bundles; Rollup then keeps
    // workspace-only deps (Radix, Query) out of the public storefront path.
    target: "es2022",
    // Consumed by scripts/check-bundle-budget.mjs in CI.
    manifest: true,
  },
});
