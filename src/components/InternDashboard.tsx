import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { sb } from "../supabase";
import type { AttendanceRecord, Profile } from "../types";
import { CheckAnimatedIcon, LocationBeaconIcon } from "./Icons";
import { Modal, SkeletonCard, StatusBadge } from "./MotionPrimitives";

type GpsPhase =
  | "idle"
  | "requesting"
  | "verifying"
  | "verified"
  | "recorded"
  | "failed";

const fmtTime = (s: string) =>
  new Date(s).toLocaleTimeString("en-GB", {
    timeZone: "Africa/Accra",
    hour: "2-digit",
    minute: "2-digit",
  }) + " GMT";

function formatCountdown(now: Date): {
  phase: "upcoming" | "open" | "closed";
  label: string;
  clock: string;
} {
  const secsToday =
    now.getUTCHours() * 3600 + now.getUTCMinutes() * 60 + now.getUTCSeconds();
  const openSec = 4 * 3600; // 04:00 GMT
  const closeSec = 8 * 3600 + 5 * 60; // 08:05 GMT

  let phase: "upcoming" | "open" | "closed" = "closed";
  let diff = 0;
  let label = "Next window opens in";

  if (secsToday < openSec) {
    phase = "upcoming";
    diff = openSec - secsToday;
    label = "Window opens in";
  } else if (secsToday < closeSec) {
    phase = "open";
    diff = closeSec - secsToday;
    label = "Window closes in";
  } else {
    phase = "closed";
    diff = 24 * 3600 - secsToday + openSec;
    label = "Next window opens in";
  }

  const hrs = String(Math.floor(diff / 3600)).padStart(2, "0");
  const mins = String(Math.floor((diff % 3600) / 60)).padStart(2, "0");
  const secs = String(diff % 60).padStart(2, "0");
  return { phase, label, clock: `${hrs}:${mins}:${secs}` };
}

export function InternDashboard({
  profile,
  previewMode = false,
  onToast,
}: {
  profile: Profile;
  previewMode?: boolean;
  onToast: (kind: "success" | "error" | "info", text: string) => void;
}) {
  const [today, setToday] = useState<AttendanceRecord | null>(null);
  const [monthSummary, setMonthSummary] = useState<{
    present: number;
    late: number;
    absent: number;
    excused: number;
  }>({ present: 0, late: 0, absent: 0, excused: 0 });
  const [loading, setLoading] = useState(!previewMode);
  const [now, setNow] = useState(() => new Date());

  const [gpsPhase, setGpsPhase] = useState<GpsPhase>("idle");
  const [gpsMessage, setGpsMessage] = useState("");
  const [absentOpen, setAbsentOpen] = useState(false);
  const [absentReason, setAbsentReason] = useState("Sick leave");
  const [absentBusy, setAbsentBusy] = useState(false);

  const loadTodayAndSummary = useCallback(async () => {
    if (!sb) {
      setLoading(false);
      return;
    }
    const nowUtc = new Date();
    const todayIso = nowUtc.toISOString().slice(0, 10);
    const monthStart = `${todayIso.slice(0, 7)}-01`;
    const nextMonth = new Date(
      Date.UTC(nowUtc.getUTCFullYear(), nowUtc.getUTCMonth() + 1, 1)
    )
      .toISOString()
      .slice(0, 10);

    const [todayRes, monthRes] = await Promise.all([
      sb
        .from("attendance_records")
        .select(
          "attendance_date,attendance_status,recorded_at,gps_verified,absence_reason"
        )
        .eq("attendance_date", todayIso)
        .maybeSingle(),
      sb
        .from("attendance_records")
        .select("attendance_status")
        .gte("attendance_date", monthStart)
        .lt("attendance_date", nextMonth),
    ]);

    setToday((todayRes.data as AttendanceRecord | null) ?? null);
    const records = (monthRes.data as { attendance_status: string }[] | null) ?? [];
    setMonthSummary({
      present: records.filter((r) => r.attendance_status === "present").length,
      late: records.filter((r) => r.attendance_status === "late").length,
      absent: records.filter((r) => r.attendance_status === "absent").length,
      excused: records.filter((r) => r.attendance_status === "excused").length,
    });
    setLoading(false);
  }, []);

  useEffect(() => {
    void loadTodayAndSummary();
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, [loadTodayAndSummary]);

  const handlePresent = async () => {
    if (gpsPhase === "requesting" || gpsPhase === "verifying") return;
    setGpsPhase("requesting");
    setGpsMessage("Requesting location access from your device...");

    if (previewMode || !sb) {
      setGpsPhase("failed");
      setGpsMessage(
        "Backend connection is not configured. Connect Supabase in .env to verify GPS against your assigned ECG facility."
      );
      return;
    }

    const pos = await new Promise<GeolocationPosition>((res, rej) =>
      navigator.geolocation.getCurrentPosition(res, rej, {
        enableHighAccuracy: true,
        timeout: 20000,
        maximumAge: 0,
      })
    ).catch(() => null);

    if (!pos) {
      setGpsPhase("failed");
      setGpsMessage(
        "Location access is required to mark attendance. Please enable GPS permissions and retry."
      );
      return;
    }

    setGpsPhase("verifying");
    setGpsMessage("Verifying location against your assigned ECG facility...");

    const { data, error } = await sb.functions.invoke("submit-attendance", {
      body: {
        status: "present",
        latitude: pos.coords.latitude,
        longitude: pos.coords.longitude,
        accuracy: pos.coords.accuracy,
        timestamp: pos.timestamp,
      },
    });

    if (error) {
      const ctx = (
        error as { context?: { json?: () => Promise<{ error?: string }> } }
      ).context;
      const errBody = await ctx?.json?.().catch(() => null);
      setGpsPhase("failed");
      setGpsMessage(
        errBody?.error ?? "Location verification failed. Please try again."
      );
      return;
    }

    setGpsPhase("verified");
    setGpsMessage("Location verified. Recording attendance...");
    await loadTodayAndSummary();
    setGpsPhase("recorded");
    setGpsMessage((data as { message?: string })?.message ?? "Attendance recorded.");
    onToast("success", "Attendance recorded for today.");
  };

  const handleAbsentSubmit = async () => {
    if (absentBusy) return;
    if (previewMode || !sb) {
      setAbsentOpen(false);
      onToast(
        "info",
        "Absence confirmation requires an active Supabase backend connection."
      );
      return;
    }

    setAbsentBusy(true);
    const { error } = await sb.functions.invoke("submit-attendance", {
      body: { status: "absent", reason: absentReason },
    });
    setAbsentBusy(false);

    if (error) {
      const ctx = (
        error as { context?: { json?: () => Promise<{ error?: string }> } }
      ).context;
      const errBody = await ctx?.json?.().catch(() => null);
      onToast("error", errBody?.error ?? "Unable to record absence.");
      return;
    }

    setAbsentOpen(false);
    await loadTodayAndSummary();
    onToast("success", "Absence recorded for today.");
  };

  const countdown = formatCountdown(now);
  const firstName = (profile.full_name ?? "Intern").trim().split(/\s+/)[0];
  const greeting = now.getUTCHours() < 12 ? "Good morning" : "Good day";

  if (loading) {
    return (
      <div className="dash-stagger">
        <SkeletonCard lines={4} />
        <SkeletonCard lines={3} />
      </div>
    );
  }

  return (
    <div className="dash-stagger">
      <div className="page-header">
        <div>
          <h1>
            {greeting}, {firstName}
          </h1>
          <div className="page-meta-line">
            <span>
              {now.toLocaleDateString("en-GB", {
                timeZone: "Africa/Accra",
                dateStyle: "full",
              })}
            </span>
            <span aria-hidden="true">·</span>
            <span>Window 04:00 – 08:05 GMT</span>
          </div>
        </div>
        <StatusBadge
          status={today?.attendance_status ?? "not_recorded"}
        />
      </div>

      <div className="grid-2">
        <section className="card" aria-label="Today's attendance">
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 12,
              marginBottom: 14,
            }}
          >
            <h2 style={{ margin: 0 }}>Daily Check-In</h2>
            <span className="muted" style={{ textTransform: "capitalize" }}>
              Window {countdown.phase}
            </span>
          </div>

          <div className="countdown-strip">
            <div>
              <div className="muted" style={{ fontSize: 12 }}>
                {countdown.label}
              </div>
              <div className="countdown-clock">{countdown.clock}</div>
            </div>
            <div style={{ textAlign: "right" }}>
              <div className="muted" style={{ fontSize: 12 }}>
                Station ID
              </div>
              <div className="mono" style={{ fontWeight: 600, fontSize: 13.5 }}>
                {profile.intern_id ?? "Pending assignment"}
              </div>
            </div>
          </div>

          {today ? (
            <div
              key={today.attendance_status}
              className="status-transition-box inline-alert is-success"
              style={{ marginTop: 0 }}
            >
              <CheckAnimatedIcon />
              <div>
                <div style={{ fontWeight: 600, marginBottom: 4 }}>
                  Attendance recorded
                </div>
                <div
                  style={{
                    display: "flex",
                    flexWrap: "wrap",
                    alignItems: "center",
                    gap: 8,
                    fontSize: 13.5,
                  }}
                >
                  <StatusBadge status={today.attendance_status} />
                  <span>at</span>
                  <span className="mono">{fmtTime(today.recorded_at)}</span>
                  {today.gps_verified && <span>· GPS verified</span>}
                </div>
              </div>
            </div>
          ) : (
            <div className="status-transition-box">
              {countdown.phase === "open" ? (
                <>
                  <div className="btn-row">
                    <button
                      type="button"
                      className="btn"
                      disabled={
                        gpsPhase === "requesting" || gpsPhase === "verifying"
                      }
                      onClick={() => void handlePresent()}
                    >
                      {gpsPhase === "requesting" || gpsPhase === "verifying" ? (
                        <>
                          <span className="spinner" aria-hidden="true" />
                          <span>Verifying location...</span>
                        </>
                      ) : (
                        <span>Present</span>
                      )}
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      disabled={
                        gpsPhase === "requesting" || gpsPhase === "verifying"
                      }
                      onClick={() => setAbsentOpen(true)}
                    >
                      Absent
                    </button>
                  </div>
                  <p className="muted" style={{ marginTop: 12 }}>
                    Selecting Present requests your GPS position once to confirm
                    you are within your assigned ECG facility perimeter.
                  </p>
                </>
              ) : (
                <div className="inline-alert is-info" style={{ marginTop: 0 }}>
                  <span>
                    {countdown.phase === "upcoming"
                      ? "Attendance check-in opens at 04:00 GMT. Your location will only be checked when you submit Present."
                      : "Today's 04:00 – 08:05 GMT attendance window has closed. Contact your coordinator if you need a correction."}
                  </span>
                </div>
              )}

              {gpsPhase !== "idle" && (
                <div className="gps-panel" role="status" aria-live="polite">
                  <div className="gps-header">
                    {gpsPhase === "failed" ? (
                      <span style={{ color: "var(--err-text)" }}>
                        Location verification failed
                      </span>
                    ) : gpsPhase === "recorded" ? (
                      <>
                        <CheckAnimatedIcon />
                        <span>Attendance recorded</span>
                      </>
                    ) : (
                      <>
                        <LocationBeaconIcon />
                        <span>
                          {gpsPhase === "requesting"
                            ? "Requesting location"
                            : gpsPhase === "verifying"
                              ? "Verifying location"
                              : "Location verified"}
                        </span>
                      </>
                    )}
                  </div>
                  <p className="muted" style={{ marginTop: 6, marginBottom: 0 }}>
                    {gpsMessage}
                  </p>
                  <div className="gps-steps" aria-hidden="true">
                    <div
                      className={`gps-step ${
                        gpsPhase === "requesting"
                          ? "is-active"
                          : gpsPhase !== "failed"
                            ? "is-done"
                            : ""
                      }`}
                    >
                      1. GPS signal
                    </div>
                    <div
                      className={`gps-step ${
                        gpsPhase === "verifying"
                          ? "is-active"
                          : gpsPhase === "verified" || gpsPhase === "recorded"
                            ? "is-done"
                            : ""
                      }`}
                    >
                      2. Geofence check
                    </div>
                    <div
                      className={`gps-step ${
                        gpsPhase === "verified"
                          ? "is-active"
                          : gpsPhase === "recorded"
                            ? "is-done"
                            : ""
                      }`}
                    >
                      3. Confirmed
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}
        </section>

        <section
          className="card card-interactive"
          aria-label="Monthly attendance overview"
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 12,
              marginBottom: 14,
            }}
          >
            <h2 style={{ margin: 0 }}>This Month</h2>
            <Link
              to="/history"
              className="auth-link"
              style={{ textDecoration: "none" }}
            >
              View history
            </Link>
          </div>

          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(2, 1fr)",
              gap: 12,
            }}
          >
            <div className="stat-card">
              <div className="stat-label">Present</div>
              <div className="stat-value">{monthSummary.present}</div>
            </div>
            <div className="stat-card">
              <div className="stat-label">Late</div>
              <div className="stat-value">{monthSummary.late}</div>
            </div>
            <div className="stat-card">
              <div className="stat-label">Absent</div>
              <div className="stat-value">{monthSummary.absent}</div>
            </div>
            <div className="stat-card">
              <div className="stat-label">Excused</div>
              <div className="stat-value">{monthSummary.excused}</div>
            </div>
          </div>

          <p className="muted" style={{ marginTop: 14 }}>
            Only verified submissions from the current calendar month appear
            here.
          </p>
        </section>
      </div>

      <Modal
        open={absentOpen}
        title="Confirm Absence"
        onClose={() => !absentBusy && setAbsentOpen(false)}
      >
        <p className="muted" style={{ marginBottom: 16 }}>
          Confirm that you will not be checking in at your assigned ECG facility
          today.
        </p>
        <div className="field-group">
          <label className="field-label" htmlFor="absence-reason">
            Reason (optional)
          </label>
          <select
            id="absence-reason"
            className="select-control"
            value={absentReason}
            onChange={(e) => setAbsentReason(e.target.value)}
          >
            {[
              "Sick leave",
              "Official assignment",
              "Personal emergency",
              "Other",
            ].map((opt) => (
              <option key={opt} value={opt}>
                {opt}
              </option>
            ))}
          </select>
        </div>
        <div className="btn-row" style={{ marginTop: 20 }}>
          <button
            type="button"
            className="btn"
            disabled={absentBusy}
            onClick={() => void handleAbsentSubmit()}
          >
            {absentBusy && <span className="spinner" aria-hidden="true" />}
            <span>{absentBusy ? "Recording..." : "Confirm absent"}</span>
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={absentBusy}
            onClick={() => setAbsentOpen(false)}
          >
            Cancel
          </button>
        </div>
      </Modal>
    </div>
  );
}
