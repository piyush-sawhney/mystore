import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig, loadEnv } from "vite";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, ".", "");
  const appName = env.VITE_APP_NAME?.trim() || "MyStore";

  return {
    server: {
      proxy: {
        "/api": { target: "http://localhost:8000", changeOrigin: true },
        "/media": { target: "http://localhost:8000", changeOrigin: true },
      },
    },
    plugins: [
      react(),
      tailwindcss(),
      {
        // index.html stays brand-free; the name comes from the environment.
        name: "app-name",
        transformIndexHtml: (html) => html.replaceAll("%APP_NAME%", appName),
      },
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
          name: appName,
          short_name: appName,
          description: "Your shop, your customers, your page - all in one place.",
          theme_color: "#ffffff",
          background_color: "#ffffff",
          display: "standalone",
          start_url: "/app",
          icons: [
            { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
            { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
            {
              src: "/icons/icon-maskable-512.png",
              sizes: "512x512",
              type: "image/png",
              purpose: "maskable",
            },
          ],
          shortcuts: [
            { name: "New Order", url: "/app/orders?new=1", icons: [{ src: "/icons/icon-192.png", sizes: "192x192" }] },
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
  };
});
