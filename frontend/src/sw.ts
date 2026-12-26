/// <reference lib="webworker" />
import { clientsClaim } from "workbox-core";
import {
  cleanupOutdatedCaches,
  createHandlerBoundToURL,
  precacheAndRoute,
} from "workbox-precaching";
import { NavigationRoute, registerRoute } from "workbox-routing";

import { APP_NAME } from "./lib/brand";

declare const self: ServiceWorkerGlobalScope & {
  __WB_MANIFEST: Array<{ url: string; revision: string | null }>;
};

self.skipWaiting();
clientsClaim();
cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST);

// SPA shell fallback: a refresh or deep-link at any client route (e.g.
// /admin/merchants/<id>, /app/orders) must boot the precached index.html
// offline instead of failing as a network navigation. API/media/manifest
// requests are not navigations we own and stay denylisted.
registerRoute(
  new NavigationRoute(createHandlerBoundToURL("/index.html"), {
    denylist: [/^\/api\//, /^\/media\//, /^\/manifest/, /^\/sw\.js$/, /^\/icons\//],
  }),
);

interface PushPayload {
  title?: string;
  body?: string;
  url?: string;
  tag?: string;
  data?: Record<string, unknown>;
}

self.addEventListener("push", (event) => {
  let payload: PushPayload = {};
  try {
    payload = event.data ? (event.data.json() as PushPayload) : {};
  } catch {
    payload = { body: event.data?.text() };
  }
  event.waitUntil(
    self.registration.showNotification(payload.title ?? APP_NAME, {
      body: payload.body ?? "",
      tag: payload.tag,
      data: { url: payload.url ?? "/app", ...(payload.data ?? {}) },
      icon: "/icons/icon-192.png",
      badge: "/icons/icon-192.png",
      // @ts-expect-error vibrate is Android-only but widely supported
      vibrate: [80, 40, 80],
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = String((event.notification.data as { url?: string })?.url ?? "/app");
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const client of windows) {
        if ("focus" in client) {
          await (client as WindowClient).focus();
          await (client as WindowClient).navigate(target);
          return;
        }
      }
      await self.clients.openWindow(target);
    })(),
  );
});
