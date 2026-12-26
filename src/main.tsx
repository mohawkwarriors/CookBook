import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';

const TIMER_STORAGE_KEY = 'cookbook_step_timers_v1';

interface CookbookWindow extends Window {
  __COOKBOOK_DEFER_RELOAD__?: boolean;
  __COOKBOOK_FORM_DIRTY__?: boolean;
}

function hasPersistedRunningTimer(): boolean {
  try {
    const raw = window.localStorage.getItem(TIMER_STORAGE_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw) as Record<string, { state?: string; endTimeMs?: number | null }> | null;
    if (!parsed || typeof parsed !== 'object') return false;
    const now = Date.now();
    for (const timer of Object.values(parsed)) {
      if (
        timer &&
        timer.state === 'running' &&
        (typeof timer.endTimeMs !== 'number' || timer.endTimeMs > now)
      ) {
        return true;
      }
    }
    return false;
  } catch {
    return false;
  }
}

if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  let hasActiveController = Boolean(navigator.serviceWorker.controller);
  let reloading = false;
  let pendingReload = false;
  let timerModuleSubscribed = false;
  let timerStoreHasRunning: (() => boolean) | null = null;

  const isReloadDeferred = (): boolean => {
    const win = window as CookbookWindow;
    if (Boolean(win.__COOKBOOK_DEFER_RELOAD__) || Boolean(win.__COOKBOOK_FORM_DIRTY__)) {
      return true;
    }
    if (timerStoreHasRunning) {
      return timerStoreHasRunning();
    }
    return hasPersistedRunningTimer();
  };

  const trySafeReload = () => {
    if (reloading) return;
    if (isReloadDeferred()) {
      pendingReload = true;
      if (!timerModuleSubscribed && hasPersistedRunningTimer()) {
        timerModuleSubscribed = true;
        void import('./lib/timerStore')
          .then((mod) => {
            timerStoreHasRunning = mod.hasRunningTimer;
            mod.subscribeRunningState(() => {
              if (pendingReload && !isReloadDeferred()) {
                trySafeReload();
              }
            });
          })
          .catch(() => {});
      }
      return;
    }
    reloading = true;
    window.location.reload();
  };

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hasActiveController) {
      // First-ever SW claim on initial install (null -> sw.js): avoid double-booting initial visit.
      hasActiveController = true;
      return;
    }
    trySafeReload();
  });

  window.addEventListener('cookbook:reload-safe', () => {
    if (pendingReload && !isReloadDeferred()) {
      trySafeReload();
    }
  });

  const checkForSwUpdate = () => {
    if (document.visibilityState !== 'visible') return;
    if (pendingReload && !isReloadDeferred()) {
      trySafeReload();
      return;
    }
    navigator.serviceWorker
      .getRegistration()
      .then((reg) => reg?.update())
      .catch(() => {});
  };
  document.addEventListener('visibilitychange', checkForSwUpdate);

  // Register Service Worker non-blockingly after window load (eliminates parser-blocking <head> script)
  const shouldRegisterSw =
    import.meta.env.PROD || import.meta.env.VITE_ENABLE_DEV_SW === 'true';

  const registerServiceWorker = () => {
    if (shouldRegisterSw) {
      navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {});
    }
    // Only wake the timer store on boot if the cook already has persisted running timers
    if (hasPersistedRunningTimer() && !timerModuleSubscribed) {
      timerModuleSubscribed = true;
      void import('./lib/timerStore')
        .then((mod) => {
          timerStoreHasRunning = mod.hasRunningTimer;
          mod.ensureTimerStoreInitialized();
          mod.subscribeRunningState(() => {
            if (pendingReload && !isReloadDeferred()) {
              trySafeReload();
            }
          });
        })
        .catch(() => {});
    }
  };

  if (document.readyState === 'complete') {
    registerServiceWorker();
  } else {
    window.addEventListener('load', registerServiceWorker, { once: true });
  }
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
