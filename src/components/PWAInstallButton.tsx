import React, { useState, useEffect, useRef } from 'react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { Download, X, Share, PlusSquare, Smartphone } from 'lucide-react';
import { m, AnimatePresence } from 'motion/react';
import { useBodyScrollLock } from '../hooks/useBodyScrollLock';
import { useDialogFocusTrap } from '../hooks/useDialogFocusTrap';

interface PWAInstallButtonProps {
  variant?: 'sidebar' | 'pill';
  onAction?: () => void;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({
  variant = 'sidebar',
  onAction,
}) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);

  useBodyScrollLock(showIOSGuide);
  useDialogFocusTrap(showIOSGuide, dialogRef);

  useEffect(() => {
    if (!showIOSGuide) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setShowIOSGuide(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showIOSGuide]);

  if (isInstalled) {
    return null;
  }

  const sidebarClass =
    'w-full flex items-center justify-between min-h-11 md:min-h-0 md:h-9 px-2.5 rounded-lg text-xs font-medium text-muted-foreground hover:text-foreground hover:bg-sidebar-accent transition-colors cursor-pointer';

  // Chromium / Android / Desktop flow
  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => {
          onAction?.();
          void install();
        }}
        className={
          variant === 'sidebar'
            ? sidebarClass
            : 'inline-flex items-center gap-2 min-h-11 sm:min-h-0 sm:h-9 rounded-full bg-foreground hover:opacity-85 px-4 text-xs font-medium text-background transition-opacity shrink-0 cursor-pointer'
        }
        aria-label="Install App"
      >
        <span className="flex items-center gap-2">
          <Download className="w-3.5 h-3.5 text-primary-dark dark:text-primary shrink-0" />
          <span>Install App</span>
        </span>
      </button>
    );
  }

  // iOS / iPadOS Safari flow
  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => {
            onAction?.();
            setShowIOSGuide(true);
          }}
          className={
            variant === 'sidebar'
              ? sidebarClass
              : 'inline-flex items-center gap-2 min-h-11 sm:min-h-0 sm:h-9 rounded-full bg-secondary hover:bg-secondary/80 text-foreground px-4 text-xs font-medium transition-colors border border-border shrink-0 cursor-pointer'
          }
          aria-label="Install on iOS"
        >
          <span className="flex items-center gap-2">
            <Smartphone className="w-3.5 h-3.5 text-primary-dark dark:text-primary shrink-0" />
            <span>Install App</span>
          </span>
        </button>

        <AnimatePresence>
          {showIOSGuide && (
            <div className="fixed inset-0 z-50 flex items-center justify-center py-3 sm:py-4 px-safe-3 sm:px-safe-4">
              {/* Backdrop */}
              <m.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                onClick={() => setShowIOSGuide(false)}
                className="absolute inset-0 bg-black/60 backdrop-blur-sm"
              />

              {/* Modal Container */}
              <m.div
                ref={dialogRef}
                tabIndex={-1}
                role="dialog"
                aria-modal="true"
                aria-labelledby="ios-install-guide-title"
                initial={{ opacity: 0, scale: 0.94, y: 12 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.94, y: 12 }}
                transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
                className="relative w-full max-w-sm max-h-[calc(100dvh-1.5rem)] overflow-y-auto overscroll-contain rounded-2xl bg-card border border-border p-5 sm:p-6 [@media(max-height:460px)]:p-4 shadow-2xl z-10 outline-none"
              >
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  className="absolute right-2 top-2 w-11 h-11 rounded-full flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors cursor-pointer"
                  aria-label="Close guide"
                >
                  <X className="w-4 h-4" />
                </button>

                <div className="flex flex-col items-center text-center">
                  <div className="rounded-2xl bg-secondary p-3.5 mb-3 [@media(max-height:460px)]:hidden">
                    <Smartphone className="w-6 h-6 text-foreground" />
                  </div>
                  <h3 id="ios-install-guide-title" className="text-base font-semibold text-foreground pr-6">
                    Install on iPhone or iPad
                  </h3>
                  <p className="mt-1.5 text-sm text-muted-foreground leading-relaxed">
                    Add Cookbook to your home screen for quick offline access and full screen mode.
                  </p>
                </div>

                <div className="mt-5 [@media(max-height:460px)]:mt-3 space-y-3 border-t border-border pt-4 [@media(max-height:460px)]:pt-3 text-sm text-muted-foreground">
                  <div className="flex items-start gap-3">
                    <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-foreground text-xs font-semibold text-background">
                      1
                    </div>
                    <div className="flex-1 leading-relaxed text-xs sm:text-sm">
                      Tap the <strong className="text-foreground inline-flex items-center gap-1 bg-secondary px-1.5 py-0.5 rounded text-xs font-medium"><Share className="w-3.5 h-3.5 inline" /> Share</strong> button in Safari&apos;s bottom toolbar.
                    </div>
                  </div>

                  <div className="flex items-start gap-3">
                    <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-foreground text-xs font-semibold text-background">
                      2
                    </div>
                    <div className="flex-1 leading-relaxed text-xs sm:text-sm">
                      Scroll down the share sheet and select <strong className="text-foreground inline-flex items-center gap-1 bg-secondary px-1.5 py-0.5 rounded text-xs font-medium"><PlusSquare className="w-3.5 h-3.5 inline" /> Add to Home Screen</strong>.
                    </div>
                  </div>
                </div>

                <m.button
                  type="button"
                  whileTap={{ scale: 0.98 }}
                  onClick={() => setShowIOSGuide(false)}
                  className="mt-5 [@media(max-height:460px)]:mt-3 w-full h-11 rounded-full bg-foreground hover:opacity-85 text-sm font-medium text-background transition-opacity cursor-pointer"
                >
                  Got It
                </m.button>
              </m.div>
            </div>
          )}
        </AnimatePresence>
      </>
    );
  }

  return null;
};

export default PWAInstallButton;
