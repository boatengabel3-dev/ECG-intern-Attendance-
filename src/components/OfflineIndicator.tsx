import { useOnlineStatus } from "../hooks/useOnlineStatus";
import { WifiOffIcon } from "./Icons";

export function OfflineIndicator() {
  const isOnline = useOnlineStatus();

  if (isOnline) return null;

  return (
    <div className="pwa-offline-banner" role="status" aria-live="polite">
      <WifiOffIcon />
      <span>Offline mode — cached portal resources are active</span>
    </div>
  );
}
