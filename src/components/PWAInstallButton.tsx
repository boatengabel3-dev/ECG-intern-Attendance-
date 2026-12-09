import { useState } from "react";
import { usePWAInstall } from "../hooks/usePWAInstall";
import { DownloadIcon } from "./Icons";
import { Modal } from "./MotionPrimitives";

export function PWAInstallButton({
  variant = "topbar",
}: {
  variant?: "topbar" | "welcome";
}) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        className={
          variant === "welcome"
            ? "btn btn-secondary pwa-install-welcome"
            : "btn btn-secondary btn-compact pwa-install-btn"
        }
        onClick={() => void install()}
      >
        <DownloadIcon />
        <span>{variant === "welcome" ? "Install App" : "Install"}</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          className={
            variant === "welcome"
              ? "btn btn-secondary pwa-install-welcome"
              : "btn btn-secondary btn-compact pwa-install-btn"
          }
          onClick={() => setShowIOSGuide(true)}
        >
          <DownloadIcon />
          <span>{variant === "welcome" ? "Install on iOS" : "Install"}</span>
        </button>

        <Modal
          open={showIOSGuide}
          title="Install ECG Intern Attendance"
          onClose={() => setShowIOSGuide(false)}
        >
          <div className="pwa-ios-steps">
            <p className="muted" style={{ marginBottom: 14 }}>
              Add the ECG Intern Attendance portal to your iPhone or iPad Home Screen for instant app-like access.
            </p>
            <ol className="pwa-ios-list">
              <li>
                Tap the <strong>Share</strong> button in the Safari browser toolbar.
              </li>
              <li>
                Scroll down and select <strong>Add to Home Screen</strong>.
              </li>
              <li>
                Tap <strong>Add</strong> in the upper-right corner.
              </li>
            </ol>
            <div className="btn-row" style={{ marginTop: 18 }}>
              <button
                type="button"
                className="btn"
                onClick={() => setShowIOSGuide(false)}
              >
                Got it
              </button>
            </div>
          </div>
        </Modal>
      </>
    );
  }

  return null;
}
