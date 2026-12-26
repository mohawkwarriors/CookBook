import { useCallback, useSyncExternalStore } from 'react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

interface PWAInstallSnapshot {
  isInstallable: boolean;
  isInstalled: boolean;
  isIOS: boolean;
}

const SERVER_SNAPSHOT: PWAInstallSnapshot = {
  isInstallable: false,
  isInstalled: false,
  isIOS: false,
};

let initialized = false;
let deferredPrompt: BeforeInstallPromptEvent | null = null;
let snapshot: PWAInstallSnapshot = SERVER_SNAPSHOT;
const listeners = new Set<() => void>();

function detectIOSDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  if (/iPhone|iPad|iPod/i.test(ua)) return true;
  // iPadOS 13+ reports Macintosh in UA with multi-touch support
  return (
    (navigator.platform === 'MacIntel' || /Macintosh/i.test(ua)) &&
    (navigator.maxTouchPoints || 0) > 1
  );
}

function detectStandalonePWA(): boolean {
  if (typeof window === 'undefined') return false;
  const matchesMedia =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(display-mode: standalone)').matches;
  const iosStandalone =
    (window.navigator as unknown as { standalone?: boolean }).standalone === true;
  return Boolean(matchesMedia || iosStandalone);
}

function updateSnapshot(patch?: Partial<PWAInstallSnapshot>): void {
  const next: PWAInstallSnapshot = {
    isInstallable: patch?.isInstallable ?? Boolean(deferredPrompt),
    isInstalled: patch?.isInstalled ?? snapshot.isInstalled,
    isIOS: patch?.isIOS ?? snapshot.isIOS,
  };
  if (
    next.isInstallable === snapshot.isInstallable &&
    next.isInstalled === snapshot.isInstalled &&
    next.isIOS === snapshot.isIOS
  ) {
    return;
  }
  snapshot = next;
  for (const listener of listeners) listener();
}

function ensureInitialized(): void {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;

  snapshot = {
    isInstallable: Boolean(deferredPrompt),
    isInstalled: detectStandalonePWA(),
    isIOS: detectIOSDevice(),
  };

  window.addEventListener('beforeinstallprompt', (e: Event) => {
    e.preventDefault();
    deferredPrompt = e as BeforeInstallPromptEvent;
    updateSnapshot({ isInstallable: true });
  });

  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    updateSnapshot({ isInstallable: false, isInstalled: true });
  });
}

function subscribe(listener: () => void): () => void {
  ensureInitialized();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): PWAInstallSnapshot {
  ensureInitialized();
  return snapshot;
}

export function usePWAInstall() {
  const state = useSyncExternalStore(subscribe, getSnapshot, () => SERVER_SNAPSHOT);

  const install = useCallback(async () => {
    const promptEvent = deferredPrompt;
    if (!promptEvent) return false;
    // BeforeInstallPromptEvent.prompt() is single-use per spec; clear even if dismissed
    deferredPrompt = null;
    updateSnapshot({ isInstallable: false });
    try {
      await promptEvent.prompt();
      const { outcome } = await promptEvent.userChoice;
      if (outcome === 'accepted') {
        updateSnapshot({ isInstalled: true, isInstallable: false });
        return true;
      }
      return false;
    } catch {
      return false;
    }
  }, []);

  return {
    isInstallable: state.isInstallable,
    isInstalled: state.isInstalled,
    isIOS: state.isIOS,
    install,
  };
}

