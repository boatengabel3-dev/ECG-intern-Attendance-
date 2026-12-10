import { useEffect, useRef, useState, type ReactNode } from "react";
import type { ToastMessage } from "../types";
import { CloseIcon, StatusIcon } from "./Icons";

export function AuraBackground({
  quiet = false,
  authenticated = false,
}: {
  quiet?: boolean;
  authenticated?: boolean;
}) {
  if (authenticated) {
    return (
      <div
        className={`aura-canvas is-signedin-surface ${quiet ? "is-quiet" : ""}`}
        aria-hidden="true"
      >
        <div className="ecg-bg-logo-stage">
          <img
            className="ecg-bg-logo-img"
            src="/ecg-logo.jpg"
            alt=""
            referrerPolicy="no-referrer"
          />
        </div>
      </div>
    );
  }

  return (
    <div
      className={`aura-canvas ${quiet ? "is-quiet" : ""}`}
      aria-hidden="true"
    >
      <div className="aura-layer aura-emerald" />
      <div className="aura-layer aura-forest" />
      <div className="aura-layer aura-ivory" />
    </div>
  );
}

export function StatusBadge({
  status,
  pulse = false,
}: {
  status: string;
  pulse?: boolean;
}) {
  const normalized = status || "not_recorded";
  const label = normalized.replace(/_/g, " ");
  const shouldPulse =
    pulse && (normalized === "present" || normalized === "absent");
  return (
    <span
      className={`status-badge ${normalized}${shouldPulse ? " is-verified-pulse" : ""}`}
    >
      <StatusIcon status={normalized} />
      <span>{label}</span>
    </span>
  );
}

export function Modal({
  open,
  title,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const [rendered, setRendered] = useState(open);
  const [closing, setClosing] = useState(false);

  useEffect(() => {
    if (open) {
      setRendered(true);
      setClosing(false);
      return;
    }
    if (rendered) {
      setClosing(true);
      const t = setTimeout(() => {
        setRendered(false);
        setClosing(false);
      }, 175);
      return () => clearTimeout(t);
    }
  }, [open, rendered]);

  useEffect(() => {
    if (!rendered) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [rendered, onClose]);

  if (!rendered) return null;

  return (
    <div
      className={`modal-backdrop ${closing ? "is-closing" : "is-open"}`}
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-panel">
        <div className="modal-header">
          <h2 style={{ margin: 0 }}>{title}</h2>
          <button
            type="button"
            className="modal-close"
            aria-label="Close dialog"
            onClick={onClose}
          >
            <CloseIcon />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function ToastViewport({
  toasts,
  onDismiss,
}: {
  toasts: ToastMessage[];
  onDismiss: (id: string) => void;
}) {
  if (!toasts.length) return null;
  return (
    <div className="toast-viewport" aria-live="polite" role="status">
      {toasts.map((t) => (
        <div
          key={t.id}
          className={`toast-item ${t.kind === "error" ? "is-error" : ""}`}
        >
          <span>{t.text}</span>
          <button
            type="button"
            onClick={() => onDismiss(t.id)}
            aria-label="Dismiss notification"
            style={{
              background: "transparent",
              border: 0,
              color: "inherit",
              cursor: "pointer",
              padding: 4,
              display: "inline-flex",
              opacity: 0.85,
            }}
          >
            <CloseIcon />
          </button>
        </div>
      ))}
    </div>
  );
}

export function PageTransition({
  routeKey,
  children,
}: {
  routeKey: string;
  children: ReactNode;
}) {
  const [displayedKey, setDisplayedKey] = useState(routeKey);
  const [displayedChildren, setDisplayedChildren] = useState(children);
  const [phase, setPhase] = useState<"entering" | "exiting">("entering");
  const latestChildrenRef = useRef(children);
  latestChildrenRef.current = children;

  useEffect(() => {
    if (routeKey === displayedKey) {
      setDisplayedChildren(children);
      return;
    }

    setPhase("exiting");
    const timer = setTimeout(() => {
      setDisplayedKey(routeKey);
      setDisplayedChildren(latestChildrenRef.current);
      setPhase("entering");
      window.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior });
    }, 165);

    return () => clearTimeout(timer);
  }, [routeKey, displayedKey, children]);

  return (
    <div
      key={displayedKey}
      className={`page-stage ${phase === "exiting" ? "is-exiting" : "is-entering"}`}
    >
      {displayedChildren}
    </div>
  );
}

export function SkeletonCard({ lines = 3 }: { lines?: number }) {
  return (
    <div className="card" aria-hidden="true">
      <div className="skeleton" style={{ width: "36%", height: 22, marginBottom: 14 }} />
      {Array.from({ length: lines }).map((_, idx) => (
        <div
          key={idx}
          className="skeleton"
          style={{
            width: idx === lines - 1 ? "64%" : "92%",
            height: 14,
            marginBottom: idx === lines - 1 ? 0 : 10,
          }}
        />
      ))}
    </div>
  );
}

export function SkeletonStatsRow({ count = 6 }: { count?: number }) {
  return (
    <div className="stats-grid" aria-hidden="true">
      {Array.from({ length: count }).map((_, idx) => (
        <div className="stat-card" key={idx}>
          <div className="skeleton" style={{ width: "62%", height: 12, marginBottom: 10 }} />
          <div className="skeleton" style={{ width: "44%", height: 26 }} />
        </div>
      ))}
    </div>
  );
}

export function SkeletonTable({ rows = 5 }: { rows?: number }) {
  return (
    <div className="table-scroll" aria-hidden="true">
      <table>
        <thead>
          <tr>
            <th>Date / ID</th>
            <th>Status</th>
            <th>Time</th>
            <th>Verification</th>
          </tr>
        </thead>
        <tbody>
          {Array.from({ length: rows }).map((_, idx) => (
            <tr key={idx}>
              <td>
                <div className="skeleton" style={{ width: 96, height: 14 }} />
              </td>
              <td>
                <div className="skeleton" style={{ width: 76, height: 22 }} />
              </td>
              <td>
                <div className="skeleton" style={{ width: 68, height: 14 }} />
              </td>
              <td>
                <div className="skeleton" style={{ width: 62, height: 14 }} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
