import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import heroBgUrl from "../assets/images/welcome_ecg_hero_bg_1796788397801.jpg";
import { sb } from "../supabase";
import type { AttendanceRecord, Facility, Holiday, Profile } from "../types";
import {
  BuildingIcon,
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

const PREVIEW_FACILITIES: Facility[] = [
  {
    id: "fac-evh",
    name: "Electro-Volta House (Head Office)",
    address: "28th February Road, Ministries, Accra",
    geofence_radius: 180,
    status: "active",
  },
  {
    id: "fac-east",
    name: "Accra East Regional Office",
    address: "Ring Road East, Osu, Accra",
    geofence_radius: 160,
    status: "active",
  },
  {
    id: "fac-west",
    name: "Accra West Regional Office",
    address: "Graphic Road, South Industrial Area, Accra",
    geofence_radius: 160,
    status: "active",
  },
  {
    id: "fac-tema",
    name: "Tema Regional Office",
    address: "Community 1, Meridian Road, Tema",
    geofence_radius: 180,
    status: "active",
  },
];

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
  const [facilities, setFacilities] = useState<Facility[]>(
    previewMode ? PREVIEW_FACILITIES : []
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
      setFacilities(PREVIEW_FACILITIES);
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

    const [todayRes, monthRes, recentRes, holidayRes, facRes] =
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
        sb
          .from("facilities")
          .select("id,name,address,geofence_radius,status")
          .eq("status", "active")
          .order("name"),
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

    setRecentRows((recentRes.data as AttendanceRecord[] | null) ?? []);
    setNextHoliday((holidayRes.data as Holiday | null) ?? null);
    setFacilities((facRes.data as Facility[] | null) ?? []);
    setLoading(false);
  }, []);

  useEffect(() => {
    void loadDashboardData();
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, [loadDashboardData]);

  const selectedFacility = useMemo(
    () => facilities.find((f) => f.id === profile.facility_id) ?? null,
    [facilities, profile.facility_id]
  );

  const handlePresent = async () => {
    if (gpsPhase === "requesting" || gpsPhase === "verifying") return;
    if (!selectedFacility) {
      setGpsPhase("failed");
      setGpsMessage(
        "No ECG verification building is assigned to your profile yet. Please ask your administrator to assign your station."
      );
      return;
    }

    setGpsPhase("requesting");
    setGpsMessage(`Requesting GPS location for ${selectedFacility.name}...`);

    if (previewMode || !sb) {
      setGpsPhase("failed");
      setGpsMessage(
        "Backend connection is not configured. Connect Supabase in .env to verify GPS against your selected ECG building."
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
    setGpsMessage(
      `Verifying coordinates within ${selectedFacility.geofence_radius}m of ${selectedFacility.name}...`
    );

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
    setGpsMessage("Building perimeter confirmed. Recording attendance...");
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
    <div className="dash-stagger formal-page-stack">
      {/* Formal Executive Station Banner */}
      <section className="formal-hero-banner" aria-label="Intern portal overview">
        <div className="formal-hero-copy">
          <p className="formal-kicker">
            Electricity Company of Ghana · Daily Duty Register
          </p>
          <h1 className="formal-hero-title">
            {greeting}, {firstName}
          </h1>
          <p className="formal-hero-sub">
            {now.toLocaleDateString("en-GB", {
              timeZone: "Africa/Accra",
              dateStyle: "full",
            })}{" "}
            · Accra, Ghana
          </p>
          <div className="formal-hero-id-row">
            <span>
              ID: <strong className="mono">{profile.intern_id ?? "Pending"}</strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>Window: <strong className="mono">04:00 – 08:05 GMT</strong></span>
          </div>
        </div>

        <div className="formal-hero-photo-wrap">
          <img
            className="formal-hero-photo"
            src={heroBgUrl}
            alt="Electricity Company of Ghana regional headquarters campus"
            referrerPolicy="no-referrer"
          />
          <div className="formal-hero-photo-scrim" aria-hidden="true" />
          <div className="formal-hero-photo-caption">
            <span className="formal-caption-label">Assigned Verification Building</span>
            <strong>
              {selectedFacility?.name ?? "Pending Admin Assignment"}
            </strong>
            <span>
              {selectedFacility?.address ??
                "Your administrator assigns your ECG verification station"}
            </span>
          </div>
        </div>
      </section>

      <div className="formal-home-grid">
        {/* Left: Primary Attendance Card with Building Verifier */}
        <section className="card home-attendance-card" aria-label="Attendance Card">
          <div className="home-card-head">
            <h2>Daily Attendance Check-In</h2>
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
              style={{ marginTop: 0, marginBottom: 18 }}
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
                <span>04:00 GMT</span>
                <span>08:05 GMT</span>
              </div>
            </div>
          )}

          {/* Admin-Assigned Verification Building Details (Read-Only for Interns) */}
          <div className="building-verifier-box">
            <div className="building-verifier-head">
              <span className="building-verifier-title">
                <BuildingIcon />
                <span>Verification Building</span>
              </span>
              {selectedFacility ? (
                <span className="building-radius-meta mono">
                  {selectedFacility.geofence_radius}m radius · Admin assigned
                </span>
              ) : (
                <span className="formal-status-tag is-warn">Not assigned</span>
              )}
            </div>

            <div className="formal-building-readonly">
              <div className="formal-building-name">
                {selectedFacility
                  ? selectedFacility.name
                  : "Awaiting administrator assignment"}
              </div>
              <div className="home-facility-row" style={{ marginBottom: 0, marginTop: 6 }}>
                <span className="home-facility-icon" aria-hidden="true">
                  <MapPinIcon />
                </span>
                <span>
                  {selectedFacility
                    ? selectedFacility.address || `${selectedFacility.name} perimeter`
                    : "Your coordinator selects the ECG building used for GPS attendance checks."}
                </span>
              </div>
            </div>
          </div>

          {!today && (
            <div className="home-action-group">
              <button
                type="button"
                className="btn-forest-primary home-gps-btn"
                disabled={
                  !canSubmitToday ||
                  !selectedFacility ||
                  gpsPhase === "requesting" ||
                  gpsPhase === "verifying"
                }
                onClick={() => void handlePresent()}
              >
                {gpsPhase === "requesting" || gpsPhase === "verifying" ? (
                  <>
                    <span className="spinner" aria-hidden="true" />
                    <span>Verifying building location...</span>
                  </>
                ) : (
                  <>
                    <CrosshairIcon />
                    <span>Mark Present (GPS)</span>
                  </>
                )}
              </button>

              <p className="home-helper-caption">
                {!selectedFacility
                  ? "Ask your administrator to assign your ECG verification building"
                  : windowState.phase === "open" || previewMode
                    ? `Verifies once against ${selectedFacility.name}`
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
                              ? "Verifying building geofence"
                              : "Building confirmed"}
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
                      2. Building check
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

        {/* Right: Monthly Summary, Holiday Notice & Recent Attendance */}
        <div className="formal-home-aside">
          <section className="home-stats-3" aria-label="Monthly attendance stats">
            <div className="stat-card home-stat-card">
              <div className="home-stat-num">{monthSummary.present}</div>
              <div className="home-stat-caption">Present</div>
            </div>
            <div className="stat-card home-stat-card">
              <div className="home-stat-num">{monthSummary.absent}</div>
              <div className="home-stat-caption">Absent</div>
            </div>
            <div className="stat-card home-stat-card">
              <div className="home-stat-num">{currentStreak}d</div>
              <div className="home-stat-caption">Streak</div>
            </div>
          </section>

          {nextHoliday && (
            <Link to="/holidays" className="home-holiday-banner">
              <div className="home-holiday-left">
                <span className="home-holiday-icon" aria-hidden="true">
                  <CalendarIcon />
                </span>
                <span className="home-holiday-text">
                  {nextHoliday.name} ·{" "}
                  {fmtHolidayShortDate(nextHoliday.holiday_date)} ·{" "}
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
                  <div key={row.attendance_date} className="home-recent-row">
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
        </div>
      </div>

      <Modal
        open={absentOpen}
        title="Confirm Absence"
        onClose={() => !absentBusy && setAbsentOpen(false)}
      >
        <p className="muted" style={{ marginBottom: 16 }}>
          Confirm that you will not be checking in at{" "}
          {selectedFacility?.name ?? "your assigned ECG facility"} today.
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
