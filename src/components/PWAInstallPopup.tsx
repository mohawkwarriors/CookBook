import React, { useState, useEffect, useRef } from 'react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { X, Share, PlusSquare, Smartphone, Check } from 'lucide-react';
import { m, AnimatePresence } from 'motion/react';
import CookbookLogo from './CookbookLogo';
import { useBodyScrollLock } from '../hooks/useBodyScrollLock';
import { useDialogFocusTrap } from '../hooks/useDialogFocusTrap';

const STORAGE_KEY = 'cookbook_install_prompt_resolved';

interface PWAInstallPopupProps {
  suppressed?: boolean;
}

export const PWAInstallPopup: React.FC<PWAInstallPopupProps> = ({ suppressed = false }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [isOpen, setIsOpen] = useState(false);
  const [showIOSSteps, setShowIOSSteps] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);

  const visible = isOpen && !suppressed;

  useBodyScrollLock(visible);
  useDialogFocusTrap(visible, dialogRef);

  useEffect(() => {
    if (!visible) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        markResolvedAndClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [visible]);

  useEffect(() => {
    if (suppressed) return;
    // Check if the user already responded or if app is already running as installed PWA
    let hasResolved = false;
    try {
      hasResolved = localStorage.getItem(STORAGE_KEY) === 'true';
    } catch {
      hasResolved = false;
    }
    if (hasResolved || isInstalled) {
      return;
    }

    // Trigger popup on first visit when install capability is detected
    let timer: ReturnType<typeof setTimeout> | undefined;
    if (isInstallable || isIOS) {
      timer = setTimeout(() => {
        let resolvedNow = false;
        try {
          resolvedNow = localStorage.getItem(STORAGE_KEY) === 'true';
        } catch {
          resolvedNow = false;
        }
        if (!resolvedNow && !isInstalled) {
          setIsOpen(true);
        }
      }, 1000);
    }

    return () => {
      if (timer) clearTimeout(timer);
    };
  }, [isInstallable, isIOS, isInstalled, suppressed]);

  const markResolvedAndClose = () => {
    try {
      localStorage.setItem(STORAGE_KEY, 'true');
    } catch {
      // ignore storage errors
    }
    setIsOpen(false);
  };

  const handleInstallClick = async () => {
    if (isIOS) {
      setShowIOSSteps(true);
      return;
    }

    if (isInstallable) {
      try {
        await install();
      } catch (err) {
        console.warn('Install prompt error:', err);
      } finally {
        markResolvedAndClose();
      }
    } else {
      markResolvedAndClose();
    }
  };

  const handleDeclineClick = () => {
    markResolvedAndClose();
  };

  return (
    <AnimatePresence>
      {visible && (
        <div className="fixed inset-0 z-50 flex items-center justify-center py-3 sm:py-4 px-safe-3 sm:px-safe-4">
          {/* Backdrop */}
          <m.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={handleDeclineClick}
            className="absolute inset-0 bg-black/60 backdrop-blur-sm"
          />

          {/* Modal Container */}
          <m.div
            ref={dialogRef}
            tabIndex={-1}
            initial={{ opacity: 0, scale: 0.94, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.94, y: 12 }}
            transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
            className="relative w-full max-w-sm max-h-[calc(100dvh-1.5rem)] overflow-y-auto overscroll-contain rounded-2xl bg-card border border-border p-5 sm:p-6 [@media(max-height:460px)]:p-4 shadow-2xl z-10 outline-none"
            role="dialog"
            aria-modal="true"
            aria-labelledby="install-modal-title"
          >
            <button
              type="button"
              onClick={handleDeclineClick}
              className="absolute right-2 top-2 w-11 h-11 rounded-full flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors cursor-pointer"
              aria-label="Close"
            >
              <X className="w-4 h-4" />
            </button>

            {!showIOSSteps ? (
              <div className="flex flex-col items-center text-center">
                <div className="w-12 h-12 sm:w-14 sm:h-14 rounded-2xl bg-[#2A231E] text-[#F7F1E8] border border-white/10 shadow-sm mb-3 sm:mb-4 p-2.5 flex items-center justify-center">
                  <CookbookLogo className="w-full h-full" />
                </div>

                <h3 id="install-modal-title" className="text-lg font-semibold text-foreground tracking-tight">
                  Install Cookbook
                </h3>
                <p className="mt-1.5 text-sm text-muted-foreground leading-relaxed">
                  Add Cookbook to your home screen for instant offline access and a full-screen cooking experience.
                </p>

                <div className="mt-5 [@media(max-height:460px)]:mt-3.5 flex flex-col w-full gap-2">
                  <m.button
                    type="button"
                    whileTap={{ scale: 0.98 }}
                    onClick={handleInstallClick}
                    className="w-full h-11 px-4 rounded-full bg-foreground hover:opacity-85 text-background font-medium text-sm transition-opacity flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Smartphone className="w-4 h-4 text-primary" />
                    <span>Install App</span>
                  </m.button>

                  <button
                    type="button"
                    onClick={handleDeclineClick}
                    className="w-full h-11 px-4 rounded-full text-muted-foreground hover:text-foreground hover:bg-secondary text-sm font-medium transition-colors cursor-pointer"
                  >
                    Not now
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex flex-col items-center text-center">
                <div className="w-11 h-11 rounded-2xl bg-secondary flex items-center justify-center mb-2.5 [@media(max-height:460px)]:hidden">
                  <Smartphone className="w-5 h-5 text-foreground" />
                </div>

                <h3 id="install-modal-title" className="text-base font-semibold text-foreground pr-6">
                  Install on iPhone or iPad
                </h3>
                <p className="mt-1 text-xs text-muted-foreground">
                  Two quick steps in Safari:
                </p>

                <div className="mt-3.5 [@media(max-height:460px)]:mt-2.5 space-y-2.5 border-t border-border pt-3.5 [@media(max-height:460px)]:pt-2.5 text-left text-sm text-muted-foreground w-full">
                  <div className="flex items-start gap-3">
                    <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-foreground text-xs font-semibold text-background">
                      1
                    </div>
                    <div className="flex-1 leading-relaxed text-xs sm:text-sm">
                      Tap the <strong className="text-foreground inline-flex items-center gap-1 bg-secondary px-1.5 py-0.5 rounded font-medium"><Share className="w-3 h-3 inline" /> Share</strong> button in Safari&apos;s bottom bar.
                    </div>
                  </div>

                  <div className="flex items-start gap-3">
                    <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-foreground text-xs font-semibold text-background">
                      2
                    </div>
                    <div className="flex-1 leading-relaxed text-xs sm:text-sm">
                      Scroll down and tap <strong className="text-foreground inline-flex items-center gap-1 bg-secondary px-1.5 py-0.5 rounded font-medium"><PlusSquare className="w-3 h-3 inline" /> Add to Home Screen</strong>.
                    </div>
                  </div>
                </div>

                <m.button
                  type="button"
                  whileTap={{ scale: 0.98 }}
                  onClick={markResolvedAndClose}
                  className="mt-4 [@media(max-height:460px)]:mt-3 w-full h-11 px-4 rounded-full bg-foreground hover:opacity-85 text-background font-medium text-sm transition-opacity flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Check className="w-4 h-4 text-primary" />
                  <span>Got It</span>
                </m.button>
              </div>
            )}
          </m.div>
        </div>
      )}
    </AnimatePresence>
  );
};

export default PWAInstallPopup;
