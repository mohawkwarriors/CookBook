import React from 'react';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { WifiOff } from 'lucide-react';
import { m, AnimatePresence } from 'motion/react';

interface OfflineIndicatorProps {
  hasBottomNav?: boolean;
}

export const OfflineIndicator: React.FC<OfflineIndicatorProps> = ({ hasBottomNav = false }) => {
  const isOnline = useOnlineStatus();

  return (
    <AnimatePresence>
      {!isOnline && (
        <m.div
          role="status"
          aria-live="polite"
          initial={{ opacity: 0, y: 24, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 24, scale: 0.96 }}
          transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
          className={`fixed left-4 right-4 sm:right-auto max-w-[calc(100vw-2rem)] z-[65] flex items-center gap-2 rounded-full bg-foreground px-4 py-2 text-xs font-medium text-background shadow-lg border border-border print:hidden ${
            hasBottomNav
              ? 'bottom-[calc(4.75rem+env(safe-area-inset-bottom,0px))] md:bottom-4'
              : 'bottom-[max(1rem,env(safe-area-inset-bottom,0px))]'
          }`}
        >
          <WifiOff className="w-3.5 h-3.5 text-primary shrink-0" aria-hidden="true" />
          <span className="truncate">Offline — cached recipes available</span>
        </m.div>
      )}
    </AnimatePresence>
  );
};
