import { useEffect, useState } from "react";
import { useOnlineStatus } from "../hooks/useOnlineStatus";
import {
  OFFLINE_QUEUE_EVENT,
  loadAttendanceQueue,
  syncAttendanceQueue,
} from "../offlineQueue";
import { sb } from "../supabase";
import { CloudSyncIcon, WifiOffIcon } from "./Icons";

export function OfflineIndicator() {
  const isOnline = useOnlineStatus();
  const [queueCount, setQueueCount] = useState(() => loadAttendanceQueue().length);
  const [syncing, setSyncing] = useState(false);

  useEffect(() => {
    const refresh = () => setQueueCount(loadAttendanceQueue().length);
    window.addEventListener(OFFLINE_QUEUE_EVENT, refresh);
    window.addEventListener("storage", refresh);
    return () => {
      window.removeEventListener(OFFLINE_QUEUE_EVENT, refresh);
      window.removeEventListener("storage", refresh);
    };
  }, []);

  if (isOnline && queueCount === 0) return null;

  const handleManualSync = async () => {
    if (syncing || !sb || !isOnline) return;
    setSyncing(true);
    await syncAttendanceQueue(sb);
    setQueueCount(loadAttendanceQueue().length);
    setSyncing(false);
  };

  return (
    <div
      className={`pwa-offline-banner ${isOnline ? "is-sync-pending" : ""}`}
      role="status"
      aria-live="polite"
    >
      {isOnline ? <CloudSyncIcon /> : <WifiOffIcon />}
      <span>
        {isOnline
          ? `${queueCount} offline ${queueCount === 1 ? "record" : "records"} ready to sync`
          : queueCount > 0
            ? `Offline mode — ${queueCount} queued for sync`
            : "Offline mode — check-ins save locally"}
      </span>
      {isOnline && queueCount > 0 && sb && (
        <button
          type="button"
          className="pwa-offline-sync-btn"
          disabled={syncing}
          onClick={() => void handleManualSync()}
        >
          {syncing ? "Syncing..." : "Sync now"}
        </button>
      )}
    </div>
  );
}
