import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import internsPhotoUrl from "../assets/images/ecg_interns_facility_1796788398394.jpg";
import stationPhotoUrl from "../assets/images/ecg_station_spotlight_1796850961305.jpg";
import heroBgUrl from "../assets/images/welcome_ecg_hero_bg_1796788397801.jpg";
import { sb } from "../supabase";
import type { ThemeMode } from "../theme";
import type { AttendanceRecord, Facility, Holiday, Profile } from "../types";
import {
  ArrowRightIcon,
  BuildingIcon,
  CalendarIcon,
  CheckAnimatedIcon,
  CloseIcon,
  CrosshairIcon,
  InfoCircleIcon,
  LocationBeaconIcon,
  MapPinIcon,
  MenuIcon,
  MoonIcon,
  ShieldCheckIcon,
  SunIcon,
} from "./Icons";
import { PWAInstallButton } from "./PWAInstallButton";
import { Modal, SkeletonCard, StatusBadge } from "./MotionPrimitives";

type GpsPhase =
  | "idle"
  | "requesting"
  | "verifying"
  | "verified"
  | "recorded"
  | "failed";

type HeroTab = "checkin" | "station" | "window";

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

const fmtLiveAccraClock = (d: Date) =>
  d.toLocaleTimeString("en-GB", {
    timeZone: "Africa/Accra",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }) + " GMT";

const fmtShortDate = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", {
    timeZone: "UTC",
    weekday: "short",
    day: "2-digit",
    month: "short",
  });

const getHolidayBadgeParts = (iso: string) => {
  const d = new Date(`${iso}T00:00:00Z`);
  return {
    day: d.toLocaleDateString("en-GB", { timeZone: "UTC", day: "2-digit" }),
    month: d.toLocaleDateString("en-GB", { timeZone: "UTC", month: "short" }),
  };
};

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
  theme = "light",
  onToggleTheme,
  onSignOut,
  onToast,
}: {
  profile: Profile;
  previewMode?: boolean;
  theme?: ThemeMode;
  onToggleTheme?: () => void;
  onSignOut?: () => void;
  onToast: (kind: "success" | "error" | "info", text: string) => void;
}) {
  const navigate = useNavigate();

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

  const [activeTab, setActiveTab] = useState<HeroTab>("checkin");
  const [menuOpen, setMenuOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);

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

  useEffect(() => {
    if (!menuOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const handleEsc = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenuOpen(false);
    };
    document.addEventListener("keydown", handleEsc);
    return () => {
      document.body.style.overflow = prevOverflow;
      document.removeEventListener("keydown", handleEsc);
    };
  }, [menuOpen]);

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
        "Backend connection is not configured. Connect Supabase in .env to verify GPS against your assigned ECG building."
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
    setGpsMessage(
      (data as { message?: string })?.message ?? "Attendance recorded."
    );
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
  const canSubmitToday = !today && (windowState.phase === "open" || previewMode);
  const holidayParts = nextHoliday
    ? getHolidayBadgeParts(nextHoliday.holiday_date)
    : null;
  const isAdmin = profile.role !== "intern";

  if (loading) {
    return (
      <div className="dash-stagger">
        <SkeletonCard lines={5} />
        <SkeletonCard lines={4} />
      </div>
    );
  }

  const spotlightImg =
    activeTab === "checkin"
      ? stationPhotoUrl
      : activeTab === "station"
        ? internsPhotoUrl
        : heroBgUrl;

  const spotlightAlt =
    activeTab === "checkin"
      ? "Electricity Company of Ghana substation and operations center"
      : activeTab === "station"
        ? "ECG interns and engineers reviewing station plans"
        : "Electricity Company of Ghana headquarters campus";

  return (
    <div className="ecg-sample-home">
      {/* Transparent Hero Stage flowing over the continuous top-to-down ECG blue gradient & big crest background */}
      <section className="ecg-hero-stage" aria-label="ECG daily attendance overview">
        <div className="ecg-hero-content">
          {/* Top Frosted Glass Brand & 3-Bar Navigation Bar */}
          <div className="ecg-glass-bar">
            <div className="ecg-glass-brand">
              <span className="ecg-glass-logo-badge">
                <img
                  src="/ecg-logo.jpg"
                  alt="Electricity Company of Ghana crest"
                  referrerPolicy="no-referrer"
                />
              </span>
              <span className="ecg-glass-brand-copy">
                <span className="ecg-glass-brand-title">ECG Intern Attendance</span>
                <span className="ecg-glass-brand-sub">
                  {profile.full_name ?? "Intern"} · {profile.intern_id ?? "Official Portal"}
                </span>
              </span>
            </div>

            <nav className="ecg-glass-desktop-nav" aria-label="Home quick links">
              <button type="button" onClick={() => navigate("/history")}>
                History
              </button>
              <button type="button" onClick={() => navigate("/holidays")}>
                Holidays
              </button>
              <button type="button" onClick={() => navigate("/alerts")}>
                Alerts
              </button>
              {isAdmin && (
                <button type="button" onClick={() => navigate("/admin")}>
                  Admin
                </button>
              )}
            </nav>

            <div className="ecg-glass-actions">
              <PWAInstallButton variant="topbar" />
              {onToggleTheme && (
                <button
                  type="button"
                  className="ecg-glass-menu-btn"
                  aria-label={
                    theme === "dark"
                      ? "Switch to light mode"
                      : "Switch to dark mode"
                  }
                  title={
                    theme === "dark"
                      ? "Switch to light mode"
                      : "Switch to dark mode"
                  }
                  onClick={onToggleTheme}
                >
                  {theme === "dark" ? <SunIcon /> : <MoonIcon />}
                </button>
              )}
              <button
                type="button"
                className={`ecg-glass-menu-btn ${menuOpen ? "is-open" : ""}`}
                aria-label={
                  menuOpen ? "Close navigation menu" : "Open navigation menu"
                }
                aria-expanded={menuOpen}
                aria-controls="ecg-home-nav-menu"
                onClick={() => setMenuOpen((prev) => !prev)}
              >
                {menuOpen ? <CloseIcon /> : <MenuIcon />}
              </button>
            </div>
          </div>

          {menuOpen && (
            <div
              id="ecg-home-nav-menu"
              className="ecg-fs-overlay"
              role="dialog"
              aria-modal="true"
              aria-label="Portal navigation menu"
              onClick={(e) => {
                if (e.target === e.currentTarget) setMenuOpen(false);
              }}
            >
              <div className="ecg-fs-top">
                <button
                  type="button"
                  className="ecg-fs-close-btn"
                  aria-label="Close navigation menu"
                  onClick={() => setMenuOpen(false)}
                >
                  <CloseIcon />
                </button>
              </div>

              <nav className="ecg-fs-nav-list" aria-label="Full screen menu">
                <button
                  type="button"
                  className="ecg-fs-nav-link is-active"
                  style={{ animationDelay: "50ms" }}
                  onClick={() => {
                    setMenuOpen(false);
                    navigate("/");
                  }}
                >
                  Home
                </button>
                <button
                  type="button"
                  className="ecg-fs-nav-link"
                  style={{ animationDelay: "100ms" }}
                  onClick={() => {
                    setMenuOpen(false);
                    navigate("/history");
                  }}
                >
                  History
                </button>
                <button
                  type="button"
                  className="ecg-fs-nav-link"
                  style={{ animationDelay: "150ms" }}
                  onClick={() => {
                    setMenuOpen(false);
                    navigate("/holidays");
                  }}
                >
                  Holidays
                </button>
                <button
                  type="button"
                  className="ecg-fs-nav-link"
                  style={{ animationDelay: "200ms" }}
                  onClick={() => {
                    setMenuOpen(false);
                    navigate("/alerts");
                  }}
                >
                  Alerts
                </button>
                {isAdmin && (
                  <button
                    type="button"
                    className="ecg-fs-nav-link"
                    style={{ animationDelay: "250ms" }}
                    onClick={() => {
                      setMenuOpen(false);
                      navigate("/admin");
                    }}
                  >
                    Admin
                  </button>
                )}
              </nav>

              <div className="ecg-fs-footer">
                <div className="ecg-fs-user">
                  <strong>{profile.full_name ?? "Intern"}</strong>
                  <span className="mono">{profile.intern_id ?? profile.role}</span>
                </div>
                <div className="ecg-fs-utility-row">
                  {onToggleTheme && (
                    <button
                      type="button"
                      className="ecg-fs-util-btn"
                      onClick={onToggleTheme}
                    >
                      {theme === "dark" ? <SunIcon /> : <MoonIcon />}
                      <span>
                        {theme === "dark" ? "Light mode" : "Dark mode"}
                      </span>
                    </button>
                  )}
                  <button
                    type="button"
                    className="ecg-fs-util-btn"
                    onClick={() => {
                      setMenuOpen(false);
                      void loadDashboardData();
                      onToast("info", "Dashboard refreshed.");
                    }}
                  >
                    <CrosshairIcon />
                    <span>Refresh</span>
                  </button>
                  {onSignOut && (
                    <button
                      type="button"
                      className="ecg-fs-util-btn is-signout"
                      onClick={() => {
                        setMenuOpen(false);
                        onSignOut();
                      }}
                    >
                      <span>{previewMode ? "Exit preview" : "Sign out"}</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Centered Display Headline & Subtitle */}
          <div className="ecg-hero-header">
            <h1 className="ecg-hero-headline">
              {greeting}, {firstName}
            </h1>
            <p className="ecg-hero-subtitle">
              Track GPS-verified check-ins across ECG Ghana stations ·{" "}
              {now.toLocaleDateString("en-GB", {
                timeZone: "Africa/Accra",
                weekday: "short",
                day: "2-digit",
                month: "short",
                year: "numeric",
              })}
            </p>
          </div>

          {/* 3 Interactive ECG Feature Chips (matching sample selector strip) */}
          <div
            className="ecg-chip-row"
            role="tablist"
            aria-label="ECG home spotlight modes"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "checkin"}
              className={`ecg-mode-chip ${activeTab === "checkin" ? "is-gold" : ""}`}
              onClick={() => setActiveTab("checkin")}
            >
              <span>Check-In</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "station"}
              className={`ecg-mode-chip ${activeTab === "station" ? "is-gold" : ""}`}
              onClick={() => setActiveTab("station")}
            >
              <ShieldCheckIcon />
              <span>GPS Station</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "window"}
              className={`ecg-mode-chip ${activeTab === "window" ? "is-gold" : ""}`}
              onClick={() => setActiveTab("window")}
            >
              <span>Duty Window</span>
            </button>
          </div>

          {/* Featured ECG Photo Card (matching sample spotlight photo card) */}
          <div className="ecg-spotlight-card">
            <img
              className="ecg-spotlight-photo"
              src={spotlightImg}
              alt={spotlightAlt}
              referrerPolicy="no-referrer"
            />
            <div className="ecg-spotlight-scrim" aria-hidden="true" />

            <div className="ecg-spotlight-body">
              {activeTab === "checkin" && (
                <>
                  <div className="ecg-spotlight-copy">
                    <h2 className="ecg-spotlight-title">
                      {selectedFacility
                        ? selectedFacility.name
                        : "ECG Station Verification"}
                    </h2>
                    <p className="ecg-spotlight-meta">
                      {selectedFacility
                        ? `${selectedFacility.address || "Assigned ECG station"} · ${selectedFacility.geofence_radius}m geofence`
                        : "Awaiting administrator station assignment"}{" "}
                      ·{" "}
                      <span className="mono tabular">
                        {today
                          ? `Recorded ${fmtTimeAmPm(today.recorded_at)}`
                          : `${windowState.prefix} ${windowState.clock}`}
                      </span>
                    </p>
                  </div>

                  {today ? (
                    <div className="ecg-spotlight-recorded" role="status">
                      <CheckAnimatedIcon />
                      <span>Attendance recorded today</span>
                      <StatusBadge status={today.attendance_status} />
                      <span className="mono">
                        {fmtTimeAmPm(today.recorded_at)}
                      </span>
                    </div>
                  ) : (
                    <div className="ecg-spotlight-actions">
                      <button
                        type="button"
                        className="ecg-spotlight-cta"
                        disabled={
                          !canSubmitToday ||
                          !selectedFacility ||
                          gpsPhase === "requesting" ||
                          gpsPhase === "verifying"
                        }
                        onClick={() => void handlePresent()}
                      >
                        {gpsPhase === "requesting" ||
                        gpsPhase === "verifying" ? (
                          <>
                            <span className="spinner" aria-hidden="true" />
                            <span>Verifying GPS...</span>
                          </>
                        ) : (
                          <>
                            <CrosshairIcon />
                            <span>Mark Present (GPS)</span>
                            <ArrowRightIcon />
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        className="ecg-spotlight-secondary"
                        disabled={
                          !canSubmitToday ||
                          gpsPhase === "requesting" ||
                          gpsPhase === "verifying"
                        }
                        onClick={() => setAbsentOpen(true)}
                      >
                        Record Absence
                      </button>
                    </div>
                  )}

                  {gpsPhase !== "idle" && (
                    <div
                      className="ecg-gps-toast"
                      role="status"
                      aria-live="polite"
                    >
                      <div className="ecg-gps-toast-head">
                        {gpsPhase === "failed" ? (
                          <span className="is-err">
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
                                ? "Requesting GPS signal"
                                : gpsPhase === "verifying"
                                  ? "Checking ECG building perimeter"
                                  : "Building confirmed"}
                            </span>
                          </>
                        )}
                      </div>
                      <p className="ecg-gps-toast-msg">{gpsMessage}</p>
                    </div>
                  )}
                </>
              )}

              {activeTab === "station" && (
                <>
                  <div className="ecg-spotlight-copy">
                    <h2 className="ecg-spotlight-title">
                      {selectedFacility
                        ? selectedFacility.name
                        : "Station Assignment Pending"}
                    </h2>
                    <p className="ecg-spotlight-meta">
                      {selectedFacility
                        ? `${selectedFacility.address || "Verified ECG facility"} · ${selectedFacility.geofence_radius}m verification perimeter`
                        : "Your internship coordinator selects your verification building."}
                    </p>
                  </div>

                  <div className="ecg-spotlight-actions">
                    {canSubmitToday && selectedFacility ? (
                      <button
                        type="button"
                        className="ecg-spotlight-cta"
                        onClick={() => {
                          setActiveTab("checkin");
                          void handlePresent();
                        }}
                      >
                        <BuildingIcon />
                        <span>Verify at Assigned Station</span>
                        <ArrowRightIcon />
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="ecg-spotlight-cta"
                        onClick={() => navigate("/history")}
                      >
                        <MapPinIcon />
                        <span>View Attendance Ledger</span>
                        <ArrowRightIcon />
                      </button>
                    )}
                  </div>
                </>
              )}

              {activeTab === "window" && (
                <>
                  <div className="ecg-spotlight-copy">
                    <h2 className="ecg-spotlight-title">
                      Daily Duty Window · 04:00 – 08:05 GMT
                    </h2>
                    <p className="ecg-spotlight-meta mono tabular">
                      {today
                        ? `Completed today at ${fmtTimeAmPm(today.recorded_at)} · Live ${fmtLiveAccraClock(now)}`
                        : `${windowState.prefix} ${windowState.clock} · Accra ${fmtLiveAccraClock(now)}`}
                    </p>
                  </div>

                  <div
                    className="ecg-window-track"
                    role="progressbar"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={today ? 100 : windowState.progressPct}
                    aria-label="Daily attendance window progress"
                  >
                    <div
                      className="ecg-window-fill"
                      style={{
                        width: `${today ? 100 : windowState.progressPct}%`,
                      }}
                    />
                  </div>

                  <div className="ecg-spotlight-actions">
                    <button
                      type="button"
                      className="ecg-spotlight-cta"
                      onClick={() => navigate("/holidays")}
                    >
                      <CalendarIcon />
                      <span>Explore Holiday Schedule</span>
                      <ArrowRightIcon />
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>

          {/* 4 Gold KPI Counters (matching sample 2x2 gold metric grid) */}
          <div className="ecg-hero-stats" aria-label="Monthly attendance metrics">
            <div className="ecg-stat-cell">
              <span className="ecg-stat-num mono tabular">
                {monthSummary.present}
              </span>
              <span className="ecg-stat-label">Days present</span>
            </div>
            <div className="ecg-stat-cell">
              <span className="ecg-stat-num mono tabular">
                {monthSummary.absent}
              </span>
              <span className="ecg-stat-label">Days absent</span>
            </div>
            <div className="ecg-stat-cell">
              <span className="ecg-stat-num mono tabular">
                {currentStreak}d
              </span>
              <span className="ecg-stat-label">Duty streak</span>
            </div>
            <div className="ecg-stat-cell">
              <span className="ecg-stat-num mono tabular">
                {facilities.length}
              </span>
              <span className="ecg-stat-label">ECG stations</span>
            </div>
          </div>
        </div>
      </section>

      {/* Light Ivory Subtle-Patterned Lower Cards (matching sample bottom section) */}
      <section className="ecg-lower-canvas" aria-label="ECG schedule and activity">
        <div className="ecg-lower-grid">
          <div className="ecg-lower-stack">
            {/* Guide / Walkthrough Card (mirrors "New to ...? See how everything works") */}
            <article className="ecg-ivory-card">
              <button
                type="button"
                className="ecg-guide-trigger"
                aria-expanded={guideOpen}
                onClick={() => setGuideOpen((prev) => !prev)}
              >
                <span className="ecg-ivory-icon-box" aria-hidden="true">
                  <InfoCircleIcon />
                </span>
                <div className="ecg-ivory-card-copy">
                  <h2>New to ECG Portal? See how check-in works</h2>
                  <p>
                    Step-by-step GPS building verification &amp; 04:00–08:05 GMT
                    duty window rules
                  </p>
                </div>
              </button>

              {guideOpen && (
                <ol className="ecg-guide-steps">
                  <li>
                    Report at your coordinator-assigned ECG station (
                    {selectedFacility?.name ?? "confirmed in Admin settings"}).
                  </li>
                  <li>
                    Tap <strong>Mark Present (GPS)</strong> during the 04:00 –
                    08:05 GMT window for one-time perimeter check.
                  </li>
                  <li>
                    Review verified records, holiday exemptions, and alerts in
                    your bottom or top navigation.
                  </li>
                </ol>
              )}
            </article>

            {/* Upcoming Statutory Holiday Card */}
            {nextHoliday && holidayParts && (
              <Link to="/holidays" className="ecg-ivory-card ecg-holiday-tile">
                <div className="ecg-ivory-date-box" aria-hidden="true">
                  <span className="ecg-ivory-day mono">
                    {holidayParts.day}
                  </span>
                  <span className="ecg-ivory-mon">{holidayParts.month}</span>
                </div>
                <div className="ecg-ivory-card-copy">
                  <h2>{nextHoliday.name}</h2>
                  <p>
                    {fmtShortDate(nextHoliday.holiday_date)} ·{" "}
                    {nextHoliday.attendance_required
                      ? "Reporting required"
                      : "Attendance exempt"}
                  </p>
                </div>
                <span className="ecg-ivory-arrow" aria-hidden="true">
                  <ArrowRightIcon />
                </span>
              </Link>
            )}
          </div>

          {/* Recent Attendance Activity Card */}
          <article className="ecg-ivory-card ecg-recent-panel">
            <div className="home-recent-head">
              <h2>Recent Attendance</h2>
              <Link to="/history" className="exec-view-link">
                <span>View all</span>
                <ArrowRightIcon />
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
                        : row.attendance_status === "absent" &&
                            row.absence_reason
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
          </article>
        </div>
      </section>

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
