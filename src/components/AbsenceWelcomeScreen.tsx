import { useCallback, useEffect, useState } from "react";
import stationPhotoUrl from "../assets/images/ecg_substation_field_1797026150868.jpg";
import { HistoryIcon, HomeIcon, SparkleIcon } from "./Icons";

const ABSENCE_CONFETTI_PIECES = [
  { left: "10%", delay: "0ms", dur: "4200ms", color: "#F59E0B", w: 9, h: 14, drift: "12px", rot: "20deg" },
  { left: "18%", delay: "320ms", dur: "4600ms", color: "#FB923C", w: 8, h: 12, drift: "-14px", rot: "-28deg" },
  { left: "26%", delay: "140ms", dur: "4400ms", color: "#16A34A", w: 10, h: 7, drift: "10px", rot: "42deg" },
  { left: "35%", delay: "480ms", dur: "4800ms", color: "#EF4444", w: 8, h: 14, drift: "-10px", rot: "-22deg" },
  { left: "44%", delay: "100ms", dur: "4300ms", color: "#FACC15", w: 9, h: 8, drift: "14px", rot: "35deg" },
  { left: "54%", delay: "390ms", dur: "4500ms", color: "#F59E0B", w: 8, h: 13, drift: "-12px", rot: "-38deg" },
  { left: "63%", delay: "190ms", dur: "4700ms", color: "#FB923C", w: 10, h: 9, drift: "14px", rot: "26deg" },
  { left: "72%", delay: "520ms", dur: "4200ms", color: "#EF4444", w: 8, h: 13, drift: "-14px", rot: "-30deg" },
  { left: "81%", delay: "250ms", dur: "4600ms", color: "#FACC15", w: 9, h: 10, drift: "12px", rot: "46deg" },
  { left: "90%", delay: "80ms", dur: "4400ms", color: "#F59E0B", w: 8, h: 13, drift: "-10px", rot: "-24deg" },
];

function playCalmAbsenceChime() {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const notes = [440, 523.25];
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const start = ctx.currentTime + i * 0.11;
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.05, start + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.36);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.38);
    });
    setTimeout(() => {
      void ctx.close().catch(() => undefined);
    }, 900);
  } catch {
    // Audio feedback is strictly optional
  }
}

export function AbsenceWelcomeScreen({
  open,
  fullName,
  stationName,
  recordedTimeText,
  onGoToDashboard,
  onViewHistory,
}: {
  open: boolean;
  fullName: string;
  stationName: string;
  recordedTimeText: string;
  onGoToDashboard: () => void;
  onViewHistory: () => void;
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
      playCalmAbsenceChime();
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
      className={`ecg-welcome-overlay is-absence ${closing ? "is-exiting" : "is-entering"}`}
      role="dialog"
      aria-modal="true"
      aria-labelledby="ecg-absence-heading"
    >
      <div className="ecg-welcome-shell">
        {/* Top curved yellow-red-green ECG accent wave */}
        <div className="ecg-welcome-arc" aria-hidden="true" />

        {/* Subtle dark-mode architectural backdrop */}
        <img
          className="ecg-welcome-dark-photo"
          src={stationPhotoUrl}
          alt=""
          aria-hidden="true"
          referrerPolicy="no-referrer"
        />

        {/* Warm confetti ribbons */}
        <div className="ecg-confetti-layer" aria-hidden="true">
          {ABSENCE_CONFETTI_PIECES.map((c, idx) => (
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
          {/* Glowing Warm Amber Calendar Emblem */}
          <div className="ecg-welcome-check-stage" aria-hidden="true">
            <div className="ecg-absence-rays" />
            <div className="ecg-welcome-halo ecg-welcome-halo-outer is-absence" />
            <div className="ecg-welcome-halo ecg-welcome-halo-inner is-absence" />
            <div className="ecg-absence-badge-circle">
              <svg
                className="ecg-absence-cal-svg"
                viewBox="0 0 24 24"
                fill="none"
                aria-hidden="true"
              >
                <path
                  d="M8 2.8v2.7M16 2.8v2.7"
                  stroke="#FFFFFF"
                  strokeWidth="2.1"
                  strokeLinecap="round"
                />
                <rect
                  x="3.5"
                  y="4.8"
                  width="17"
                  height="15.7"
                  rx="3.4"
                  fill="#FFFFFF"
                />
                <path
                  d="M3.5 8.6h17"
                  stroke="#EA580C"
                  strokeWidth="1.5"
                  strokeOpacity="0.28"
                />
                <path
                  d="M8.5 13.8l2.4 2.4 4.8-4.8"
                  stroke="#EA580C"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </div>
          </div>

          <p className="ecg-absence-kicker">Absence Recorded!</p>

          <h1 id="ecg-absence-heading" className="ecg-welcome-title">
            Take care,
            <br />
            {firstName}!
          </h1>

          <p className="ecg-absence-wish">
            <SparkleIcon />
            <span>Have a restful day!</span>
            <SparkleIcon />
          </p>

          <div className="ecg-welcome-identity">
            <span className="ecg-welcome-fullname">{cleanFullName}</span>
            <span className="ecg-offduty-badge">OFF DUTY · EXCUSED</span>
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
              onClick={() => triggerExit(onViewHistory)}
            >
              <HistoryIcon />
              <span>View Absence History</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
