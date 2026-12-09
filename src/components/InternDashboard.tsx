import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { sb } from "../supabase";
import type { AttendanceRecord, Holiday, Profile } from "../types";
import {
  CalendarIcon,
  CheckAnimatedIcon,
  CrosshairIcon,
  LocationBeaconIcon,
  MapPinIcon,
} from "./Icons";
import { Modal, SkeletonCard, StatusBadge } from "./MotionPrimitives";

type GpsPhase =
  | "idle"
  | "requesting"
  | "verifying"
  | "verified"
  | "recorded"
  | "failed";

const fmtTimeAmPm = (s: string) =>
  new Date(s).toLocaleTimeString("en-US", {
    timeZone: "Africa/Accra",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  }) + " GMT";

const fmtShortDate = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", {
    timeZone: "UTC",
    weekday: "short",
    day: "2-digit",
    month: "short",
  });

const fmtHolidayShortDate = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", {
    timeZone: "UTC",
    day: "numeric",
    month: "short",
  });

function getWindowState(now: Date): {
  phase: "upcoming" | "open" | "closed";
  prefix: string;
  clock: string;
  progressPct: number;
} {
  const secsToday =
    now.getUTCHours() * 3600 + now.getUTCMinutes() * 60 + now.getUTCSeconds();
  const openSec = 4 * 3600; // 04:00 GMT
  const closeSec = 8 * 3600 + 5 * 60; // 08:05 GMT
  const totalWindowSec = closeSec - openSec;

  let phase: "upcoming" | "open" | "closed" = "closed";
  let diff = 0;
  let prefix = "Opens in";
  let progressPct = 0;

  if (secsToday < openSec) {
    phase = "upcoming";
    diff = openSec - secsToday;
    prefix = "Opens in";
    progressPct = 0;
  } else if (secsToday < closeSec) {
    phase = "open";
    diff = closeSec - secsToday;
    prefix = "Closes in";
    progressPct = Math.min(
      100,
      Math.max(4, Math.round(((secsToday - openSec) / totalWindowSec) * 100))
    );
  } else {
    phase = "closed";
    diff = 24 * 3600 - secsToday + openSec;
    prefix = "Opens in";
    progressPct = 100;
  }

  const hrs = String(Math.floor(diff / 3600)).padStart(2, "0");
  const mins = String(Math.floor((diff % 3600) / 60)).padStart(2, "0");
  const secs = String(diff % 60).padStart(2, "0");
  return { phase, prefix, clock: `${hrs}:${mins}:${secs}`, progressPct };
}

function computeStreak(records: AttendanceRecord[]): number {
  let streak = 0;
  for (const row of records) {
    if (
      row.attendance_status === "present" ||
      row.attendance_status === "late" ||
      row.attendance_status === "excused"
    ) {
      streak += 1;
    } else if (row.attendance_status === "absent") {
      break;
    }
  }
  return streak;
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
  const [recentRows, setRecentRows] = useState<AttendanceRecord[]>([]);
  const [nextHoliday, setNextHoliday] = useState<Holiday | null>(null);
  const [facilityLabel, setFacilityLabel] = useState<string>(
    "Electro-Volta House, Accra"
  );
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

  const loadDashboardData = useCallback(async () => {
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

    const [todayRes, monthRes, recentRes, holidayRes, facilityRes] =
      await Promise.all([
        sb
          .from("attendance_records")
          .select(
            "attendance_date,attendance_status,recorded_at,gps_verified,absence_reason,administrative_notes"
          )
          .eq("attendance_date", todayIso)
          .maybeSingle(),
        sb
          .from("attendance_records")
          .select("attendance_status")
          .gte("attendance_date", monthStart)
          .lt("attendance_date", nextMonth),
        sb
          .from("attendance_records")
          .select(
            "attendance_date,attendance_status,recorded_at,gps_verified,absence_reason,administrative_notes"
          )
          .order("attendance_date", { ascending: false })
          .limit(30),
        sb
          .from("holidays")
          .select("id,holiday_date,name,attendance_required,is_confirmed")
          .gte("holiday_date", todayIso)
          .order("holiday_date")
          .limit(1)
          .maybeSingle(),
        profile.facility_id
          ? sb
              .from("facilities")
              .select("name,region")
              .eq("id", profile.facility_id)
              .maybeSingle()
          : Promise.resolve({ data: null }),
      ]);

    setToday((todayRes.data as AttendanceRecord | null) ?? null);

    const monthList =
      (monthRes.data as { attendance_status: string }[] | null) ?? [];
    setMonthSummary({
      present: monthList.filter((r) => r.attendance_status === "present").length,
      late: monthList.filter((r) => r.attendance_status === "late").length,
      absent: monthList.filter((r) => r.attendance_status === "absent").length,
      excused: monthList.filter((r) => r.attendance_status === "excused").length,
    });

    const recentList = (recentRes.data as AttendanceRecord[] | null) ?? [];
    setRecentRows(recentList);
    setNextHoliday((holidayRes.data as Holiday | null) ?? null);

    const fac = facilityRes.data as { name?: string; region?: string } | null;
    if (fac?.name) {
      setFacilityLabel(fac.region ? `${fac.name}, ${fac.region}` : fac.name);
    } else if (!previewMode) {
      setFacilityLabel("Assigned ECG Facility, Ghana");
    }

    setLoading(false);
  }, [profile.facility_id, previewMode]);

  useEffect(() => {
    void loadDashboardData();
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, [loadDashboardData]);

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
    await loadDashboardData();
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
    await loadDashboardData();
    onToast("success", "Absence recorded for today.");
  };

  const windowState = getWindowState(now);
  const firstName = (profile.full_name ?? "Intern").trim().split(/\s+/)[0];
  const hour = now.getUTCHours();
  const greeting =
    hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  const currentStreak = useMemo(() => computeStreak(recentRows), [recentRows]);
  const visibleRecent = useMemo(() => recentRows.slice(0, 5), [recentRows]);

  if (loading) {
    return (
      <div className="dash-stagger">
        <SkeletonCard lines={5} />
        <SkeletonCard lines={4} />
      </div>
    );
  }

  const cardBadgeLabel = today
    ? "Recorded"
    : windowState.phase === "open"
      ? "Open"
      : windowState.phase === "upcoming"
        ? "Upcoming"
        : "Closed";

  const canSubmitToday = !today && (windowState.phase === "open" || previewMode);

  return (
    <div className="dash-stagger home-screen-stack">
      {/* Greeting Header */}
      <div className="home-greeting">
        <h1 className="home-greeting-title">
          {greeting}, {firstName}
        </h1>
        <p className="home-greeting-sub">
          {now.toLocaleDateString("en-GB", {
            timeZone: "Africa/Accra",
            dateStyle: "full",
          })}{" "}
          · Accra, Ghana
        </p>
      </div>

      {/* Primary Attendance Card */}
      <section className="card home-attendance-card" aria-label="Attendance Card">
        <div className="home-card-head">
          <h2>Attendance Card</h2>
          <span
            className={`home-window-tag ${
              today || windowState.phase === "open" ? "is-open" : "is-closed"
            }`}
          >
            <span className="home-window-dot" aria-hidden="true" />
            <span>{cardBadgeLabel}</span>
          </span>
        </div>

        {today ? (
          <div
            key={today.attendance_status}
            className="status-transition-box inline-alert is-success"
            style={{ marginTop: 0, marginBottom: 16 }}
          >
            <CheckAnimatedIcon />
            <div>
              <div style={{ fontWeight: 700, marginBottom: 4 }}>
                Attendance recorded for today
              </div>
              <div
                style={{
                  display: "flex",
                  flexWrap: "wrap",
                  alignItems: "center",
                  gap: 8,
                  fontSize: 14,
                }}
              >
                <StatusBadge status={today.attendance_status} />
                <span>at</span>
                <span className="mono">{fmtTimeAmPm(today.recorded_at)}</span>
                {today.gps_verified && <span>· GPS verified</span>}
              </div>
            </div>
          </div>
        ) : (
          <div className="home-countdown-block">
            <div className="home-countdown-clock">
              <span className="home-countdown-prefix">{windowState.prefix}</span>{" "}
              <span className="mono tabular">{windowState.clock}</span>
            </div>
            <div
              className="window-progress-track"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={windowState.progressPct}
              aria-label="Daily attendance window progress"
            >
              <div
                className="window-progress-fill"
                style={{ width: `${windowState.progressPct}%` }}
              />
            </div>
            <div className="window-progress-labels mono">
              <span>04:00</span>
              <span>08:05 GMT</span>
            </div>
          </div>
        )}

        <div className="home-facility-row">
          <span className="home-facility-icon" aria-hidden="true">
            <MapPinIcon />
          </span>
          <span>Assigned: {facilityLabel}</span>
        </div>

        {!today && (
          <div className="home-action-group">
            <button
              type="button"
              className="btn-forest-primary home-gps-btn"
              disabled={
                !canSubmitToday ||
                gpsPhase === "requesting" ||
                gpsPhase === "verifying"
              }
              onClick={() => void handlePresent()}
            >
              {gpsPhase === "requesting" || gpsPhase === "verifying" ? (
                <>
                  <span className="spinner" aria-hidden="true" />
                  <span>Verifying location...</span>
                </>
              ) : (
                <>
                  <CrosshairIcon />
                  <span>Mark Present (GPS)</span>
                </>
              )}
            </button>

            <p className="home-helper-caption">
              {windowState.phase === "open" || previewMode
                ? "Location is used once, only to verify the facility"
                : windowState.phase === "upcoming"
                  ? "Check-in window opens daily at 04:00 GMT"
                  : "Today's 04:00 – 08:05 GMT check-in window has closed"}
            </p>

            <button
              type="button"
              className="btn btn-secondary home-absence-btn"
              disabled={
                !canSubmitToday ||
                gpsPhase === "requesting" ||
                gpsPhase === "verifying"
              }
              onClick={() => setAbsentOpen(true)}
            >
              Record Absence
            </button>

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

      {/* 3-Column Summary Metrics */}
      <section className="home-stats-3" aria-label="Monthly attendance stats">
        <div className="stat-card home-stat-card">
          <div className="home-stat-num">{monthSummary.present}</div>
          <div className="home-stat-caption">This month present</div>
        </div>
        <div className="stat-card home-stat-card">
          <div className="home-stat-num">{monthSummary.absent}</div>
          <div className="home-stat-caption">This month absent</div>
        </div>
        <div className="stat-card home-stat-card">
          <div className="home-stat-num">{currentStreak}d</div>
          <div className="home-stat-caption">Current streak</div>
        </div>
      </section>

      {/* Upcoming Holiday Strip */}
      {nextHoliday && (
        <Link to="/holidays" className="home-holiday-banner">
          <div className="home-holiday-left">
            <span className="home-holiday-icon" aria-hidden="true">
              <CalendarIcon />
            </span>
            <span className="home-holiday-text">
              {nextHoliday.name} · {fmtHolidayShortDate(nextHoliday.holiday_date)}{" "}
              ·{" "}
              {nextHoliday.attendance_required
                ? "Attendance required"
                : "Attendance not required"}
            </span>
          </div>
          <span className="home-exempt-tag">
            {nextHoliday.attendance_required ? "Required" : "Exempt"}
          </span>
        </Link>
      )}

      {/* Recent Attendance List */}
      <section className="card home-recent-card" aria-label="Recent Attendance">
        <div className="home-recent-head">
          <h2>Recent Attendance</h2>
          <Link to="/history" className="home-view-all">
            View all
          </Link>
        </div>

        {visibleRecent.length > 0 ? (
          <div className="home-recent-list">
            {visibleRecent.map((row) => (
              <div
                key={row.attendance_date}
                className="home-recent-row"
              >
                <span className="home-recent-date">
                  {fmtShortDate(row.attendance_date)}
                </span>
                <span className="home-recent-status">
                  <StatusBadge status={row.attendance_status} />
                </span>
                <span className="home-recent-meta mono">
                  {row.attendance_status === "excused" &&
                  (row.administrative_notes || row.absence_reason)
                    ? row.administrative_notes || row.absence_reason
                    : row.attendance_status === "absent" && row.absence_reason
                      ? row.absence_reason
                      : fmtTimeAmPm(row.recorded_at)}
                </span>
              </div>
            ))}
          </div>
        ) : (
          <p className="muted" style={{ margin: "6px 0 0" }}>
            No attendance records recorded yet.
          </p>
        )}
      </section>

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
