import { useEffect, useSyncExternalStore } from "react";

interface WakeLockSentinelLike {
  released: boolean;
  release: () => Promise<void>;
  addEventListener: (type: "release", listener: () => void) => void;
  removeEventListener: (type: "release", listener: () => void) => void;
}

interface NavigatorWithWakeLock {
  wakeLock?: {
    request: (type: "screen") => Promise<WakeLockSentinelLike>;
  };
}

export type WakeLockStatus = "idle" | "active" | "denied" | "unsupported";

let activeConsumers = 0;
let currentSentinel: WakeLockSentinelLike | null = null;
let inFlightRequest: Promise<void> | null = null;
let listenersAttached = false;
let currentStatus: WakeLockStatus = "idle";
const statusListeners = new Set<() => void>();

function setWakeLockStatus(next: WakeLockStatus): void {
  if (currentStatus === next) return;
  currentStatus = next;
  for (const listener of statusListeners) listener();
}

export function isWakeLockSupported(): boolean {
  if (typeof navigator === "undefined") return false;
  const nav = navigator as unknown as NavigatorWithWakeLock;
  return Boolean(nav.wakeLock && typeof nav.wakeLock.request === "function");
}

function handleSentinelRelease(): void {
  currentSentinel = null;
  if (activeConsumers > 0) {
    setWakeLockStatus("idle");
  }
}

function requestLockIfNeeded(): void {
  if (typeof window === "undefined" || typeof document === "undefined") return;
  if (activeConsumers <= 0 || document.visibilityState !== "visible") return;
  if (!isWakeLockSupported()) {
    setWakeLockStatus("unsupported");
    return;
  }
  if (currentSentinel && !currentSentinel.released) {
    setWakeLockStatus("active");
    return;
  }
  if (inFlightRequest) return;

  const nav = navigator as unknown as NavigatorWithWakeLock;
  inFlightRequest = (async () => {
    try {
      const next = await nav.wakeLock!.request("screen");
      if (activeConsumers <= 0) {
        void next.release().catch(() => {});
        return;
      }
      if (currentSentinel && currentSentinel !== next) {
        currentSentinel.removeEventListener("release", handleSentinelRelease);
        void currentSentinel.release().catch(() => {});
      }
      currentSentinel = next;
      currentSentinel.addEventListener("release", handleSentinelRelease);
      setWakeLockStatus("active");
    } catch {
      // Expected under Battery Saver / Low Power Mode / unsupported standalone modes
      if (activeConsumers > 0) {
        setWakeLockStatus("denied");
      }
    }
  })().finally(() => {
    inFlightRequest = null;
  });
}

function handleVisibilityOrPageShow(): void {
  if (typeof document !== "undefined" && document.visibilityState === "visible") {
    requestLockIfNeeded();
  }
}

function attachGlobalListeners(): void {
  if (listenersAttached || typeof window === "undefined" || typeof document === "undefined") {
    return;
  }
  listenersAttached = true;
  document.addEventListener("visibilitychange", handleVisibilityOrPageShow);
  window.addEventListener("pageshow", handleVisibilityOrPageShow);
}

function detachGlobalListeners(): void {
  if (!listenersAttached || typeof window === "undefined" || typeof document === "undefined") {
    return;
  }
  listenersAttached = false;
  document.removeEventListener("visibilitychange", handleVisibilityOrPageShow);
  window.removeEventListener("pageshow", handleVisibilityOrPageShow);
}

function acquireWakeLock(): void {
  activeConsumers += 1;
  attachGlobalListeners();
  requestLockIfNeeded();
}

function releaseWakeLock(): void {
  activeConsumers = Math.max(0, activeConsumers - 1);
  if (activeConsumers > 0) return;

  detachGlobalListeners();
  if (currentSentinel) {
    currentSentinel.removeEventListener("release", handleSentinelRelease);
    void currentSentinel.release().catch(() => {});
    currentSentinel = null;
  }
  setWakeLockStatus("idle");
}

function subscribeWakeLockStatus(listener: () => void): () => void {
  statusListeners.add(listener);
  return () => {
    statusListeners.delete(listener);
  };
}

function getWakeLockStatusSnapshot(): WakeLockStatus {
  if (!isWakeLockSupported()) return "unsupported";
  return currentStatus;
}

export function useWakeLockStatus(): WakeLockStatus {
  return useSyncExternalStore(
    subscribeWakeLockStatus,
    getWakeLockStatusSnapshot,
    () => "unsupported"
  );
}

/**
 * Keeps the screen awake via the native Screen Wake Lock API while `enabled` is true.
 * Uses a shared ref-counted manager with an in-flight guard so concurrent callers
 * (e.g. RecipeModal + CookingMode) never double-request or leak sentinels.
 */
export function useWakeLock(enabled: boolean): void {
  useEffect(() => {
    if (!enabled || typeof window === "undefined" || typeof document === "undefined") {
      return;
    }
    acquireWakeLock();
    return () => {
      releaseWakeLock();
    };
  }, [enabled]);
}

