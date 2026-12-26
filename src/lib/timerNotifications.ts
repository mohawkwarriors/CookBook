import { formatTimerDurationWords, formatTimerFinishTime } from "./stepTimer";

export type NotificationSupportState =
  | "supported"
  | "ios-needs-install"
  | "denied"
  | "unsupported";

export interface TimerNotificationMeta {
  id: string;
  recipeTitle: string;
  recipePath: string;
  stepNumber: number;
  actionLabel: string;
  durationSeconds: number;
  endTimeMs: number;
  revision: string;
  allowPush: boolean;
}

const RUNNING_TAG_PREFIX = "cookbook-timer-run-";
const DONE_TAG_PREFIX = "cookbook-timer-done-";
const NOTIFICATION_ICON = "/pwa-192x192.png";
const NOTIFICATION_BADGE = "/notification-badge-96x96.png";
const MAX_TITLE_LEN = 80;
const MAX_ACTION_LEN = 24;

let dismissedInSession = false;
let vapidConfigCache: { enabled: boolean; publicKey: string | null } | null = null;
let vapidInFlightPromise: Promise<string | null> | null = null;
let lastKnownSubscription: PushSubscription | null = null;
let swListenersAttached = false;

const PUSH_API_TIMEOUT_MS = 5_000;

let cachedIOSNavRef: Navigator | undefined;
let cachedIOSUA = "";
let cachedIOSResult = false;

export function isIOSDevice(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent || "";
  if (cachedIOSNavRef === navigator && cachedIOSUA === ua) {
    return cachedIOSResult;
  }
  const result =
    /iPhone|iPad|iPod/i.test(ua) ||
    (navigator.platform === "MacIntel" && (navigator.maxTouchPoints || 0) > 1);
  cachedIOSNavRef = navigator;
  cachedIOSUA = ua;
  cachedIOSResult = result;
  return result;
}

let cachedStandaloneWinRef: Window | undefined;
let cachedStandaloneResult = false;

export function isStandalonePWA(): boolean {
  if (typeof window === "undefined") return false;
  if (cachedStandaloneWinRef === window) {
    return cachedStandaloneResult;
  }
  const matchesMedia =
    typeof window.matchMedia === "function" &&
    window.matchMedia("(display-mode: standalone)").matches;
  const iosStandalone =
    (window.navigator as unknown as { standalone?: boolean } | undefined)?.standalone === true;
  cachedStandaloneWinRef = window;
  cachedStandaloneResult = Boolean(matchesMedia || iosStandalone);
  return cachedStandaloneResult;
}

/**
 * Returns whether the current platform can post a truly silent running banner.
 * iOS/iPadOS WebKit ignores `silent: true` and plays an alert sound/banner on Start,
 * so running notifications are skipped on iOS by default.
 */
export function supportsSilentRunningNotification(): boolean {
  return !isIOSDevice();
}

export function getNotificationSupportState(): NotificationSupportState {
  if (typeof window === "undefined") return "unsupported";
  if (isIOSDevice() && !isStandalonePWA()) {
    return "ios-needs-install";
  }
  if (!("Notification" in window) || !("serviceWorker" in navigator)) {
    return "unsupported";
  }
  if (Notification.permission === "denied") return "denied";
  return "supported";
}

function truncateText(text: string, maxLen: number): string {
  const cleaned = (text || "").trim().replace(/\s+/g, " ");
  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, Math.max(1, maxLen - 1)).trimEnd()}…`;
}

export function sanitizeNotificationUrl(path: string | undefined): string {
  if (!path || typeof path !== "string") return "/";
  const trimmed = path.trim();
  if (trimmed.startsWith("/") && !trimmed.startsWith("//")) return trimmed;
  return "/";
}

export function buildRunningNotificationTag(timerId: string): string {
  return `${RUNNING_TAG_PREFIX}${timerId}`;
}

export function buildDoneNotificationTag(timerId: string): string {
  return `${DONE_TAG_PREFIX}${timerId}`;
}

export function buildRunningNotificationContent(timer: TimerNotificationMeta): {
  title: string;
  body: string;
  tag: string;
  url: string;
} {
  const action = truncateText(timer.actionLabel || `Step ${timer.stepNumber}`, MAX_ACTION_LEN);
  const recipe = truncateText(timer.recipeTitle || "Cookbook", MAX_TITLE_LEN);
  const finishText = formatTimerFinishTime(timer.endTimeMs);
  return {
    title: `${action} · ${recipe}`,
    body: `Step ${timer.stepNumber} · Done ${finishText.includes("at ") ? finishText : `at ${finishText}`}`,
    tag: buildRunningNotificationTag(timer.id),
    url: sanitizeNotificationUrl(timer.recipePath),
  };
}

export function buildDoneNotificationContent(timer: TimerNotificationMeta): {
  title: string;
  body: string;
  tag: string;
  url: string;
  actionLabel: string;
} {
  const action = truncateText(timer.actionLabel || `Step ${timer.stepNumber}`, MAX_ACTION_LEN);
  const recipe = truncateText(timer.recipeTitle || "Cookbook", MAX_TITLE_LEN);
  const durationWords = formatTimerDurationWords(timer.durationSeconds);
  return {
    title: `${action} Done · ${recipe}`,
    body: `Step ${timer.stepNumber} (${durationWords}) is finished.`,
    tag: buildDoneNotificationTag(timer.id),
    url: sanitizeNotificationUrl(timer.recipePath),
    actionLabel: action,
  };
}

/**
 * Requests notification permission MUST be invoked synchronously inside a direct
 * user gesture handler (before any `await`) so iOS 16.4+ PWAs show the prompt.
 */
export function requestNotificationPermissionFromGesture(): Promise<NotificationPermission> {
  if (typeof window === "undefined" || !("Notification" in window)) {
    return Promise.resolve("denied");
  }
  const current = Notification.permission;
  if (current === "granted" || current === "denied") {
    return Promise.resolve(current);
  }
  if (dismissedInSession) {
    return Promise.resolve("default");
  }

  try {
    // Support both Promise-returning (modern) and callback-style (older Safari) signatures
    let result: Promise<NotificationPermission> | undefined;
    const maybePromise = Notification.requestPermission((perm) => {
      if (perm === "default") dismissedInSession = true;
    });
    if (maybePromise && typeof maybePromise.then === "function") {
      result = maybePromise.then((perm) => {
        if (perm === "default") dismissedInSession = true;
        return perm;
      });
    } else {
      result = Promise.resolve(Notification.permission);
    }
    return result.catch(() => "default");
  } catch {
    return Promise.resolve("default");
  }
}

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const normalized = base64String.replace(/-/g, "+").replace(/_/g, "/");
  const padding = "=".repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(normalized + padding);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = PUSH_API_TIMEOUT_MS
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function getReadyRegistration(timeoutMs = 2500): Promise<ServiceWorkerRegistration | null> {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    const existing = await navigator.serviceWorker.getRegistration();
    if (existing?.active) return existing;

    return await Promise.race([
      navigator.serviceWorker.ready,
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), timeoutMs);
      }),
    ]);
  } catch {
    return null;
  } finally {
    if (timer !== null) {
      clearTimeout(timer);
    }
  }
}

function hasGrantedPermission(): boolean {
  return (
    typeof window !== "undefined" &&
    "Notification" in window &&
    Notification.permission === "granted"
  );
}

/**
 * Displays a quiet running timer banner on platforms that honor `silent: true`
 * (Android / Desktop). Always goes through ServiceWorkerRegistration.showNotification
 * because `new Notification()` throws TypeError on Android Chrome.
 */
export async function showRunningTimerNotification(timer: TimerNotificationMeta): Promise<void> {
  if (!supportsSilentRunningNotification() || !hasGrantedPermission()) return;
  const reg = await getReadyRegistration();
  if (!reg) return;

  const content = buildRunningNotificationContent(timer);
  try {
    await reg.showNotification(content.title, {
      body: content.body,
      tag: content.tag,
      icon: NOTIFICATION_ICON,
      badge: NOTIFICATION_BADGE,
      silent: true,
      renotify: false,
      data: {
        url: content.url,
        timerId: timer.id,
        kind: "running",
      },
    } as NotificationOptions);
  } catch {
    // Notification blocked or unsupported option combination
  }
}

/**
 * Dismisses the running notification (if any) and posts the alerting completion
 * notification under a distinct tag so Android never reuses a silent channel.
 */
export async function showDoneTimerNotification(timer: TimerNotificationMeta): Promise<void> {
  if (!hasGrantedPermission()) return;
  const reg = await getReadyRegistration();
  if (!reg) return;

  const runTag = buildRunningNotificationTag(timer.id);
  try {
    const existing = await reg.getNotifications({ tag: runTag });
    for (const n of existing) n.close();
  } catch {
    // ignore cleanup failures
  }

  const content = buildDoneNotificationContent(timer);
  try {
    await reg.showNotification(content.title, {
      body: content.body,
      tag: content.tag,
      icon: NOTIFICATION_ICON,
      badge: NOTIFICATION_BADGE,
      silent: false,
      renotify: true,
      requireInteraction: true,
      vibrate: [180, 90, 180, 90, 260],
      data: {
        url: content.url,
        timerId: timer.id,
        kind: "done",
      },
    } as NotificationOptions);
  } catch {
    // ignore
  }
}

export async function dismissTimerNotifications(timerId: string): Promise<void> {
  const reg = await getReadyRegistration(1200);
  if (!reg || typeof reg.getNotifications !== "function") return;
  const tags = [buildRunningNotificationTag(timerId), buildDoneNotificationTag(timerId)];
  for (const tag of tags) {
    try {
      const list = await reg.getNotifications({ tag });
      for (const n of list) n.close();
    } catch {
      // ignore
    }
  }
}

async function fetchVapidPublicKey(): Promise<string | null> {
  if (vapidConfigCache) {
    return vapidConfigCache.enabled ? vapidConfigCache.publicKey : null;
  }
  if (vapidInFlightPromise) {
    return vapidInFlightPromise;
  }

  vapidInFlightPromise = (async () => {
    try {
      const res = await fetchWithTimeout("/api/timers/vapid-public-key", {
        method: "GET",
        headers: { Accept: "application/json" },
      });
      if (!res.ok) return null;
      const data = (await res.json()) as { enabled?: boolean; publicKey?: string | null };
      const enabled = Boolean(
        data?.enabled && typeof data.publicKey === "string" && data.publicKey.trim()
      );
      const publicKey = enabled ? data.publicKey!.trim() : null;
      vapidConfigCache = { enabled, publicKey };
      return publicKey;
    } catch {
      // Network/offline: don't cache permanently so next timer retries
      return null;
    } finally {
      vapidInFlightPromise = null;
    }
  })();

  return vapidInFlightPromise;
}

async function ensurePushSubscription(): Promise<PushSubscription | null> {
  if (!hasGrantedPermission()) return null;
  if (typeof window === "undefined" || !("PushManager" in window)) return null;

  const vapidPublicKey = await fetchVapidPublicKey();
  if (!vapidPublicKey) return null;

  const reg = await getReadyRegistration(4000);
  if (!reg?.pushManager) return null;

  try {
    const existing = await reg.pushManager.getSubscription();
    if (existing) {
      lastKnownSubscription = existing;
      return existing;
    }

    const appServerKey = urlBase64ToUint8Array(vapidPublicKey);
    const created = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: appServerKey as BufferSource,
    });
    lastKnownSubscription = created;
    return created;
  } catch {
    return null;
  }
}

/**
 * Schedules a server-side Web Push alarm so locked-phone alerts fire even when
 * the browser tab or PWA is suspended or closed. Sends `remainingMs` instead of
 * absolute `endTimeMs` to stay immune to client clock skew.
 */
export async function scheduleServerTimerPush(timer: TimerNotificationMeta): Promise<boolean> {
  if (!timer.allowPush || !hasGrantedPermission()) return false;
  const subscription = await ensurePushSubscription();
  if (!subscription) return false;

  const remainingMs = Math.max(0, timer.endTimeMs - Date.now());
  if (remainingMs < 1000) return false;

  const content = buildDoneNotificationContent(timer);
  try {
    const res = await fetchWithTimeout("/api/timers/schedule", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        timerId: timer.id,
        revision: timer.revision,
        remainingMs,
        subscription: subscription.toJSON(),
        payload: {
          title: content.title,
          body: content.body,
          timerId: timer.id,
          url: content.url,
          actionLabel: content.actionLabel,
        },
      }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function cancelServerTimerPush(timerId: string, revision: string): Promise<void> {
  let subscription = lastKnownSubscription;
  if (!subscription) {
    const reg = await getReadyRegistration(1200);
    if (reg?.pushManager) {
      try {
        subscription = await reg.pushManager.getSubscription();
        lastKnownSubscription = subscription;
      } catch {
        // ignore
      }
    }
  }
  if (!subscription) return;

  try {
    await fetchWithTimeout("/api/timers/cancel", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        timerId,
        revision,
        endpoint: subscription.endpoint,
      }),
    });
  } catch {
    // Non-blocking cleanup
  }
}

export function attachTimerServiceWorkerListeners(handlers: {
  onPushDelivered: (timerId: string) => void;
  onSubscriptionChanged: () => void;
  onNavigate?: (url: string) => void;
}): void {
  if (swListenersAttached || typeof navigator === "undefined" || !("serviceWorker" in navigator)) {
    return;
  }
  swListenersAttached = true;

  navigator.serviceWorker.addEventListener("message", (event) => {
    const data = event.data as { type?: string; timerId?: string; url?: string } | null;
    if (!data || typeof data !== "object") return;

    if (data.type === "TIMER_PUSH_DELIVERED" && typeof data.timerId === "string") {
      handlers.onPushDelivered(data.timerId);
    } else if (data.type === "PUSH_SUBSCRIPTION_CHANGED") {
      lastKnownSubscription = null;
      vapidConfigCache = null;
      vapidInFlightPromise = null;
      handlers.onSubscriptionChanged();
    } else if (data.type === "COOKBOOK_NAVIGATE" && typeof data.url === "string" && handlers.onNavigate) {
      const safe = sanitizeNotificationUrl(data.url);
      const currentFull = `${window.location.pathname}${window.location.search || ""}`;
      if (safe !== currentFull) {
        handlers.onNavigate(safe);
      }
    }
  });
}
