import { useCallback, useEffect, useState } from "react";
import stationPhotoUrl from "../assets/images/ecg_substation_field_1797026150868.jpg";
import { BookOpenIcon, HomeIcon, SparkleIcon } from "./Icons";

const CONFETTI_PIECES = [
  { left: "6%", delay: "0ms", dur: "3400ms", color: "#2563EB", w: 10, h: 16, drift: "14px", rot: "22deg" },
  { left: "12%", delay: "260ms", dur: "3900ms", color: "#F59E0B", w: 8, h: 14, drift: "-18px", rot: "-35deg" },
  { left: "19%", delay: "120ms", dur: "3600ms", color: "#22C55E", w: 11, h: 7, drift: "10px", rot: "48deg" },
  { left: "26%", delay: "420ms", dur: "4100ms", color: "#EF4444", w: 9, h: 15, drift: "-12px", rot: "-24deg" },
  { left: "33%", delay: "80ms", dur: "3500ms", color: "#38BDF8", w: 8, h: 12, drift: "16px", rot: "30deg" },
  { left: "40%", delay: "520ms", dur: "3800ms", color: "#FACC15", w: 10, h: 8, drift: "-14px", rot: "62deg" },
  { left: "48%", delay: "180ms", dur: "4200ms", color: "#1D4ED8", w: 9, h: 14, drift: "12px", rot: "-40deg" },
  { left: "56%", delay: "340ms", dur: "3650ms", color: "#22C55E", w: 10, h: 13, drift: "-16px", rot: "25deg" },
  { left: "63%", delay: "60ms", dur: "3950ms", color: "#F59E0B", w: 8, h: 14, drift: "18px", rot: "-50deg" },
  { left: "70%", delay: "480ms", dur: "3550ms", color: "#EF4444", w: 11, h: 7, drift: "-10px", rot: "38deg" },
  { left: "78%", delay: "210ms", dur: "4050ms", color: "#2563EB", w: 9, h: 15, drift: "14px", rot: "-28deg" },
  { left: "85%", delay: "390ms", dur: "3750ms", color: "#FACC15", w: 10, h: 10, drift: "-18px", rot: "54deg" },
  { left: "92%", delay: "140ms", dur: "3600ms", color: "#22C55E", w: 8, h: 14, drift: "10px", rot: "-32deg" },
  { left: "16%", delay: "920ms", dur: "3850ms", color: "#FACC15", w: 9, h: 11, drift: "12px", rot: "44deg" },
  { left: "44%", delay: "1100ms", dur: "4000ms", color: "#38BDF8", w: 10, h: 7, drift: "-14px", rot: "-45deg" },
  { left: "66%", delay: "850ms", dur: "3700ms", color: "#2563EB", w: 8, h: 13, drift: "16px", rot: "20deg" },
  { left: "82%", delay: "1020ms", dur: "3900ms", color: "#EF4444", w: 9, h: 12, drift: "-12px", rot: "-36deg" },
];

function playWelcomeChime() {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const notes = [523.25, 659.25, 783.99];
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const start = ctx.currentTime + i * 0.085;
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.06, start + 0.025);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.34);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.36);
    });
    setTimeout(() => {
      void ctx.close().catch(() => undefined);
    }, 900);
  } catch {
    // Audio feedback is strictly optional
  }
}

export function AttendanceWelcomeScreen({
  open,
  fullName,
  stationName,
  recordedTimeText,
  onGoToDashboard,
  onOpenLogbook,
}: {
  open: boolean;
  fullName: string;
  stationName: string;
  recordedTimeText: string;
  onGoToDashboard: () => void;
  onOpenLogbook: () => void;
}) {
  const [rendered, setRendered] = useState(open);
  const [closing, setClosing] = useState(false);

  const triggerExit = useCallback(
    (cb: () => void) => {
      if (closing) return;
      setClosing(true);
      window.setTimeout(() => {
        cb();
      }, 220);
    },
    [closing]
  );

  useEffect(() => {
    if (open) {
      setRendered(true);
      setClosing(false);
      playWelcomeChime();
      const prevOverflow = document.body.style.overflow;
      document.body.style.overflow = "hidden";
      const onKey = (e: KeyboardEvent) => {
        if (e.key === "Escape") triggerExit(onGoToDashboard);
      };
      window.addEventListener("keydown", onKey);
      return () => {
        document.body.style.overflow = prevOverflow;
        window.removeEventListener("keydown", onKey);
      };
    }
    if (rendered) {
      setClosing(true);
      const t = window.setTimeout(() => {
        setRendered(false);
        setClosing(false);
      }, 220);
      return () => window.clearTimeout(t);
    }
  }, [open, rendered, onGoToDashboard, triggerExit]);

  if (!rendered) return null;

  const cleanFullName = fullName.trim() || "Intern";
  const firstName = cleanFullName.split(/\s+/)[0] || "Intern";

  return (
    <div
      className={`ecg-welcome-overlay ${closing ? "is-exiting" : "is-entering"}`}
      role="dialog"
      aria-modal="true"
      aria-labelledby="ecg-welcome-heading"
    >
      <div className="ecg-welcome-shell">
        {/* Top curved ECG accent arc */}
        <div className="ecg-welcome-arc" aria-hidden="true" />

        {/* Subtle dark-mode architectural backdrop */}
        <img
          className="ecg-welcome-dark-photo"
          src={stationPhotoUrl}
          alt=""
          aria-hidden="true"
          referrerPolicy="no-referrer"
        />

        {/* Animated confetti particles */}
        <div className="ecg-confetti-layer" aria-hidden="true">
          {CONFETTI_PIECES.map((c, idx) => (
            <span
              key={idx}
              className="ecg-confetti-piece"
              style={
                {
                  left: c.left,
                  width: `${c.w}px`,
                  height: `${c.h}px`,
                  backgroundColor: c.color,
                  animationDelay: c.delay,
                  animationDuration: c.dur,
                  "--confetti-drift": c.drift,
                  "--confetti-rot": c.rot,
                } as React.CSSProperties
              }
            />
          ))}
        </div>

        <div className="ecg-welcome-center">
          {/* Glowing Emerald Checkmark Emblem with Golden Sunburst Rays & Sparkles */}
          <div className="ecg-welcome-check-stage" aria-hidden="true">
            <div className="ecg-welcome-rays" />
            <div className="ecg-welcome-halo ecg-welcome-halo-outer" />
            <div className="ecg-welcome-ring-gold" />
            <div className="ecg-welcome-halo ecg-welcome-halo-inner" />
            <span className="ecg-welcome-sparkle is-tl"><SparkleIcon /></span>
            <span className="ecg-welcome-sparkle is-tr"><SparkleIcon /></span>
            <span className="ecg-welcome-sparkle is-bl"><SparkleIcon /></span>
            <span className="ecg-welcome-sparkle is-br"><SparkleIcon /></span>
            <div className="ecg-welcome-check-circle">
              <span className="ecg-welcome-check-sheen" />
              <svg
                className="ecg-welcome-check-svg"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="3.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M5 12.5l4.5 4.5L19 7.5" />
              </svg>
            </div>
          </div>

          <p className="ecg-welcome-kicker">Attendance Marked!</p>

          <h1 id="ecg-welcome-heading" className="ecg-welcome-title">
            Welcome,
            <br />
            {firstName}!
          </h1>

          <p className="ecg-welcome-wish">
            <SparkleIcon />
            <span>Have a good day!</span>
            <SparkleIcon />
          </p>

          <div className="ecg-welcome-identity">
            <span className="ecg-welcome-fullname">{cleanFullName}</span>
            <span className="ecg-duty-badge">ON DUTY · ACTIVE</span>
          </div>

          <p className="ecg-welcome-station mono tabular">
            {stationName} · {recordedTimeText}
          </p>

          <div className="ecg-welcome-actions">
            <button
              type="button"
              className="ecg-welcome-btn-primary"
              onClick={() => triggerExit(onGoToDashboard)}
            >
              <HomeIcon />
              <span>Go to Dashboard</span>
            </button>

            <button
              type="button"
              className="ecg-welcome-btn-secondary"
              onClick={() => triggerExit(onOpenLogbook)}
            >
              <BookOpenIcon />
              <span>Open Daily Logbook</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
