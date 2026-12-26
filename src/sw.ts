/// <reference lib="webworker" />

import { clientsClaim } from "workbox-core";
import { CacheableResponsePlugin } from "workbox-cacheable-response";
import { ExpirationPlugin } from "workbox-expiration";
import {
  cleanupOutdatedCaches,
  createHandlerBoundToURL,
  precacheAndRoute,
} from "workbox-precaching";
import { NavigationRoute, registerRoute } from "workbox-routing";
import { CacheFirst, StaleWhileRevalidate } from "workbox-strategies";

declare let self: ServiceWorkerGlobalScope & {
  __WB_MANIFEST: Array<{ url: string; revision: string | null }>;
};

const RUNNING_TAG_PREFIX = "cookbook-timer-run-";
const DONE_TAG_PREFIX = "cookbook-timer-done-";
const NOTIFICATION_ICON = "/pwa-192x192.png";
const NOTIFICATION_BADGE = "/notification-badge-96x96.png";

self.skipWaiting();
clientsClaim();
cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST);

// SPA navigation fallback (matches prior workbox generateSW config)
const navigationHandler = createHandlerBoundToURL("/index.html");
registerRoute(
  new NavigationRoute(navigationHandler, {
    denylist: [/^\/api\//],
  })
);

// Runtime caching for lazy-loaded JS/CSS chunks excluded from initial precache
registerRoute(
  ({ request, url }) =>
    url.origin === self.location.origin &&
    url.pathname.startsWith("/assets/") &&
    (request.destination === "script" || request.destination === "style"),
  new StaleWhileRevalidate({
    cacheName: "cookbook-lazy-assets",
    plugins: [
      new ExpirationPlugin({
        maxEntries: 40,
        maxAgeSeconds: 60 * 60 * 24 * 30,
        purgeOnQuotaError: true,
      }),
      new CacheableResponsePlugin({
        statuses: [200],
      }),
    ],
  })
);

// Bounded runtime caching for recipe photos (including cross-origin editorial photos)
registerRoute(
  ({ request, url }) =>
    request.destination === "image" && !url.pathname.startsWith("/api/"),
  new CacheFirst({
    cacheName: "cookbook-recipe-images",
    plugins: [
      new ExpirationPlugin({
        maxEntries: 80,
        maxAgeSeconds: 60 * 60 * 24 * 30,
        purgeOnQuotaError: true,
      }),
      new CacheableResponsePlugin({
        statuses: [0, 200],
      }),
    ],
  })
);

// Runtime caching for Google Fonts
registerRoute(
  /^https:\/\/fonts\.googleapis\.com\/.*/i,
  new CacheFirst({
    cacheName: "google-fonts-cache",
    plugins: [
      new ExpirationPlugin({
        maxEntries: 15,
        maxAgeSeconds: 60 * 60 * 24 * 365,
      }),
      new CacheableResponsePlugin({
        statuses: [0, 200],
      }),
    ],
  })
);

registerRoute(
  /^https:\/\/fonts\.gstatic\.com\/.*/i,
  new CacheFirst({
    cacheName: "gstatic-fonts-cache",
    plugins: [
      new ExpirationPlugin({
        maxEntries: 30,
        maxAgeSeconds: 60 * 60 * 24 * 365,
      }),
      new CacheableResponsePlugin({
        statuses: [0, 200],
      }),
    ],
  })
);

function sanitizeUrl(raw: unknown): string {
  if (typeof raw !== "string") return "/";
  const trimmed = raw.trim();
  if (trimmed.startsWith("/") && !trimmed.startsWith("//")) return trimmed;
  return "/";
}

function sanitizeText(raw: unknown, fallback: string, maxLen: number): string {
  if (typeof raw !== "string") return fallback;
  const cleaned = raw.trim().replace(/\s+/g, " ");
  if (!cleaned) return fallback;
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen - 1).trimEnd()}…` : cleaned;
}

interface IncomingPushPayload {
  title?: unknown;
  body?: unknown;
  timerId?: unknown;
  url?: unknown;
}

self.addEventListener("push", (event) => {
  let payload: IncomingPushPayload = {};
  if (event.data) {
    try {
      payload = event.data.json() as IncomingPushPayload;
    } catch {
      try {
        payload = { body: event.data.text() };
      } catch {
        payload = {};
      }
    }
  }

  const timerId = typeof payload.timerId === "string" ? payload.timerId : "";
  const title = sanitizeText(payload.title, "Timer Done · Cookbook", 110);
  const body = sanitizeText(payload.body, "Your cooking timer has finished.", 200);
  const url = sanitizeUrl(payload.url);

  const runTag = timerId ? `${RUNNING_TAG_PREFIX}${timerId}` : "";
  const doneTag = timerId ? `${DONE_TAG_PREFIX}${timerId}` : "cookbook-timer-done-default";

  // CRITICAL (iOS APNs rule): Every push event MUST unconditionally display a visible
  // notification — even if an app window is currently open/focused — otherwise Safari
  // revokes the push subscription after ~3 "silent" pushes.
  event.waitUntil(
    (async () => {
      if (runTag && typeof self.registration.getNotifications === "function") {
        try {
          const running = await self.registration.getNotifications({ tag: runTag });
          for (const n of running) n.close();
        } catch {
          // ignore cleanup failure
        }
      }

      await self.registration.showNotification(title, {
        body,
        tag: doneTag,
        icon: NOTIFICATION_ICON,
        badge: NOTIFICATION_BADGE,
        silent: false,
        renotify: true,
        requireInteraction: true,
        vibrate: [180, 90, 180, 90, 260],
        data: {
          url,
          timerId,
          kind: "done",
        },
      } as NotificationOptions);

      if (timerId) {
        const allClients = await self.clients.matchAll({
          type: "window",
          includeUncontrolled: true,
        });
        for (const client of allClients) {
          client.postMessage({ type: "TIMER_PUSH_DELIVERED", timerId });
        }
      }
    })()
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const data = (event.notification.data ?? {}) as { url?: unknown };
  const targetPath = sanitizeUrl(data.url);
  const absoluteTarget = new URL(targetPath, self.location.origin).href;

  event.waitUntil(
    (async () => {
      const windowClients = await self.clients.matchAll({
        type: "window",
        includeUncontrolled: true,
      });

      for (const client of windowClients) {
        if (!client.url.startsWith(self.location.origin)) continue;
        try {
          await client.focus();
          if (client.url !== absoluteTarget) {
            if ("navigate" in client && typeof client.navigate === "function") {
              try {
                await client.navigate(absoluteTarget);
              } catch {
                client.postMessage({ type: "COOKBOOK_NAVIGATE", url: targetPath });
              }
            } else {
              client.postMessage({ type: "COOKBOOK_NAVIGATE", url: targetPath });
            }
          }
          return;
        } catch {
          // Fall through to openWindow
        }
      }

      if (self.clients.openWindow) {
        await self.clients.openWindow(absoluteTarget);
      }
    })()
  );
});

self.addEventListener("pushsubscriptionchange", () => {
  // Notify any active windows to obtain a fresh subscription and reschedule timers.
  // Re-subscribing cleanly inside an open client also ensures VAPID key stays current.
  void self.clients
    .matchAll({ type: "window", includeUncontrolled: true })
    .then((clients) => {
      for (const client of clients) {
        client.postMessage({ type: "PUSH_SUBSCRIPTION_CHANGED" });
      }
    })
    .catch(() => {});
});
