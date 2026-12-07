import React, { useEffect, useState } from 'react';
import { CheckCircle2, RefreshCw } from 'lucide-react';

export type SyncState = 'idle' | 'syncing' | 'synced' | 'error';

interface SyncStatusBannerProps {
  isOnline: boolean;
  syncState: SyncState;
  isBlockedByInitialLoader?: boolean;
}

const SYNCED_TOAST_DURATION_MS = 1800;

/**
 * Non-blocking floating pill that informs the user while initial cached data
 * is being refreshed from Supabase in the background.
 */
export const SyncStatusBanner: React.FC<SyncStatusBannerProps> = ({
  isOnline,
  syncState,
  isBlockedByInitialLoader = false,
}) => {
  const [showSyncedToast, setShowSyncedToast] = useState(false);

  useEffect(() => {
    if (!isOnline || syncState !== 'synced') {
      setShowSyncedToast(false);
      return;
    }

    setShowSyncedToast(true);
    const timer = setTimeout(() => {
      setShowSyncedToast(false);
    }, SYNCED_TOAST_DURATION_MS);

    return () => clearTimeout(timer);
  }, [isOnline, syncState]);

  if (!isOnline || isBlockedByInitialLoader) {
    return null;
  }

  if (syncState === 'syncing') {
    return (
      <div
        role="status"
        aria-live="polite"
        className="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 z-30 flex items-center gap-2 rounded-full border border-blue-200/80 bg-white/95 px-3.5 py-1.5 text-xs font-semibold text-blue-700 shadow-md backdrop-blur-sm dark:border-blue-800/70 dark:bg-gray-900/95 dark:text-blue-300 animate-in fade-in slide-in-from-top-2 duration-200"
      >
        <RefreshCw className="h-3.5 w-3.5 shrink-0 animate-spin" />
        <span>Sincronizando últimos cambios...</span>
      </div>
    );
  }

  if (showSyncedToast) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 z-30 flex items-center gap-2 rounded-full border border-emerald-200/80 bg-white/95 px-3.5 py-1.5 text-xs font-semibold text-emerald-700 shadow-md backdrop-blur-sm dark:border-emerald-800/70 dark:bg-gray-900/95 dark:text-emerald-300 animate-in fade-in duration-200"
      >
        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
        <span>Datos actualizados</span>
      </div>
    );
  }

  return null;
};
