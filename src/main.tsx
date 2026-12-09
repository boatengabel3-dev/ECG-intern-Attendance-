import { createRoot } from "react-dom/client";
import { registerSW } from "virtual:pwa-register";
import App from "./App";
import "./styles.css";

if (typeof window !== "undefined" && "serviceWorker" in navigator) {
  try {
    registerSW({
      immediate: true,
      onRegisterError() {
        // Ignore service worker registration errors in restricted browser contexts
      },
    });
  } catch {
    // Keep app boot resilient if service worker registration is blocked
  }
}

createRoot(document.getElementById("root")!).render(<App />);
