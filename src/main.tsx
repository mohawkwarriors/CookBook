import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { hasRunningTimer, subscribeRunningState } from './lib/timerStore';

if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  let reloading = false;
  let pendingReload = false;

  const trySafeReload = () => {
    if (reloading) return;
    if (hasRunningTimer()) {
      pendingReload = true;
      return;
    }
    reloading = true;
    window.location.reload();
  };

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    trySafeReload();
  });

  subscribeRunningState(() => {
    if (pendingReload && !hasRunningTimer()) {
      trySafeReload();
    }
  });

  const checkForSwUpdate = () => {
    if (document.visibilityState !== 'visible') return;
    if (pendingReload && !hasRunningTimer()) {
      trySafeReload();
      return;
    }
    navigator.serviceWorker
      .getRegistration()
      .then((reg) => reg?.update())
      .catch(() => {});
  };
  document.addEventListener('visibilitychange', checkForSwUpdate);
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
