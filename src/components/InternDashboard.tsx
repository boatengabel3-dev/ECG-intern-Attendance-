import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import internsPhotoUrl from "../assets/images/ecg_interns_facility_1796788398394.jpg";
import stationPhotoUrl from "../assets/images/ecg_substation_field_1797026150868.jpg";
import { sb } from "../supabase";
import type { AttendanceRecord, Facility, Holiday, Profile } from "../types";
import {
  ArrowRightIcon,
  BuildingIcon,
  CalendarIcon,
  CheckAnimatedIcon,
  CloudSyncIcon,
  CrosshairIcon,
  LocationBeaconIcon,
  MapPinIcon,
  ShieldCheckIcon,
} from "./Icons";
import { AbsenceWelcomeScreen } from "./AbsenceWelcomeScreen";
import { AttendanceWelcomeScreen } from "./AttendanceWelcomeScreen";
import { Modal, SkeletonCard, StatusBadge } from "./MotionPrimitives";
import { VoiceAbsenceField } from "./VoiceAbsenceField";
import {
  ATTENDANCE_WINDOW_EVENT,
  type AttendanceWindowConfig,
  fetchAttendanceWindow,
  formatWindowRange,
  hhmmToSeconds,
  loadCachedAttendanceWindow,
} from "../attendanceWindow";
import {
  OFFLINE_QUEUE_EVENT,
  OFFLINE_SYNCED_EVENT,
  enqueueAttendance,
  getQueuedAttendanceForUser,
  haversineMeters,
  isLikelyNetworkError,
  loadCachedDashboard,
  loadCachedFacilities,
  saveCachedDashboard,
  saveCachedFacilities,
  syncAttendanceQueue,
} from "../offlineQueue";
import { buildHolidayWishCopy } from "../holidayAlerts";
import { useAutoPresenceWatch } from "../hooks/useAutoPresenceWatch";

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
    id: "fac-bortianor",
    name: "ECG Bortianor Office",
    address: "Bortianor, Ga South Municipal, Accra",
    geofence_radius: 200,
    status: "active",
  },
  {
    id: "fac-uenr-lt",
    name: "UENR LT BLOCK",
    address: "University of Energy and Natural Resources, Sunyani",
    geofence_radius: 180,
    status: "active",
  },
  {
    id: "fac-uenr-campus",
    name: "UENR Campus (Any Part)",
    address: "Any part within UENR Sunyani main campus environment",
    geofence_radius: 850,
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

function getWindowState(
  now: Date,
  cfg: AttendanceWindowConfig
): {
  phase: "upcoming" | "open" | "closed";
  prefix: string;
  clock: string;
  progressPct: number;
} {
  const secsToday =
    now.getUTCHours() * 3600 + now.getUTCMinutes() * 60 + now.getUTCSeconds();
  const openSec = hhmmToSeconds(cfg.openTime);
  const closeSec = hhmmToSeconds(cfg.closeTime);
  const totalWindowSec = Math.max(closeSec - openSec, 60);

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
  onRefreshProfile,
  onToast,
}: {
  profile: Profile;
  previewMode?: boolean;
  onRefreshProfile?: () => Promise<void>;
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
  const [guideOpen, setGuideOpen] = useState(false);

  const [gpsPhase, setGpsPhase] = useState<GpsPhase>("idle");
  const [gpsMessage, setGpsMessage] = useState("");
  const [absentOpen, setAbsentOpen] = useState(false);
  const [absentReason, setAbsentReason] = useState("Sick leave");
  const [absentDetails, setAbsentDetails] = useState("");
  const [absentBusy, setAbsentBusy] = useState(false);
  const [showWelcome, setShowWelcome] = useState(false);
  const [showAbsenceWelcome, setShowAbsenceWelcome] = useState(false);
  const [authUserId, setAuthUserId] = useState<string>(profile.id);
  const [queuedItems, setQueuedItems] = useState(() =>
    getQueuedAttendanceForUser()
  );
  const [syncingQueue, setSyncingQueue] = useState(false);
  const [attendanceWindow, setAttendanceWindow] = useState<AttendanceWindowConfig>(
    () => loadCachedAttendanceWindow()
  );

  useEffect(() => {
    if (!sb) return;
    void sb.auth.getSession().then(({ data }) => {
      const uid = data.session?.user?.id;
      if (uid) {
        setAuthUserId(uid);
        setQueuedItems(getQueuedAttendanceForUser(uid));
      }
    });
  }, []);

  const loadDashboardData = useCallback(async () => {
    if (!sb) {
      setFacilities(PREVIEW_FACILITIES);
      setLoading(false);
      return;
    }

    const cachedFacs = loadCachedFacilities();
    if (cachedFacs.length > 0) {
      setFacilities(cachedFacs);
    }
    const cachedDash = loadCachedDashboard(profile.id);
    if (cachedDash) {
      setToday(cachedDash.today);
      setRecentRows(cachedDash.recentRows);
      setNextHoliday(cachedDash.nextHoliday);
      setMonthSummary(cachedDash.monthSummary);
    }

    if (typeof navigator !== "undefined" && !navigator.onLine) {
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

    try {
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
            .select("id,holiday_date,name,attendance_required,is_confirmed,notification_message")
            .gte("holiday_date", todayIso)
            .order("holiday_date")
            .limit(1)
            .maybeSingle(),
          sb
            .from("facilities")
            .select(
              "id,name,address,geofence_radius,latitude,longitude,gps_accuracy_threshold,status"
            )
            .eq("status", "active")
            .order("name"),
        ]);

      if (!todayRes.error && !recentRes.error) {
        const nextToday = (todayRes.data as AttendanceRecord | null) ?? null;
        const monthList =
          (monthRes.data as { attendance_status: string }[] | null) ?? [];
        const nextSummary = {
          present: monthList.filter((r) => r.attendance_status === "present").length,
          late: monthList.filter((r) => r.attendance_status === "late").length,
          absent: monthList.filter((r) => r.attendance_status === "absent").length,
          excused: monthList.filter((r) => r.attendance_status === "excused").length,
        };
        const nextRecent = (recentRes.data as AttendanceRecord[] | null) ?? [];
        const nextHol = (holidayRes.data as Holiday | null) ?? null;

        setToday(nextToday);
        setMonthSummary(nextSummary);
        setRecentRows(nextRecent);
        setNextHoliday(nextHol);

        saveCachedDashboard(profile.id, {
          today: nextToday,
          recentRows: nextRecent,
          nextHoliday: nextHol,
          monthSummary: nextSummary,
        });
      }

      if (!facRes.error && facRes.data) {
        const nextFacs = facRes.data as Facility[];
        setFacilities(nextFacs);
        saveCachedFacilities(nextFacs);
      }
    } catch {
      // Retain offline cache snapshot when network drops
    } finally {
      setLoading(false);
    }
  }, [profile.id]);

  useEffect(() => {
    void loadDashboardData();
    if (typeof navigator === "undefined" || navigator.onLine) {
      void fetchAttendanceWindow(sb).then((cfg) => setAttendanceWindow(cfg));
    }
    if (
      !previewMode &&
      !profile.facility_id &&
      onRefreshProfile &&
      (typeof navigator === "undefined" || navigator.onLine)
    ) {
      void onRefreshProfile();
    }
    const onWindowUpdate = (ev: Event) => {
      const custom = ev as CustomEvent<AttendanceWindowConfig>;
      if (custom.detail?.openTime && custom.detail?.closeTime) {
        setAttendanceWindow(custom.detail);
      } else {
        setAttendanceWindow(loadCachedAttendanceWindow());
      }
    };
    const onQueueChange = () => {
      setQueuedItems(getQueuedAttendanceForUser(authUserId));
    };
    const onSynced = () => {
      setQueuedItems(getQueuedAttendanceForUser(authUserId));
      void loadDashboardData();
    };
    window.addEventListener(ATTENDANCE_WINDOW_EVENT, onWindowUpdate);
    window.addEventListener(OFFLINE_QUEUE_EVENT, onQueueChange);
    window.addEventListener(OFFLINE_SYNCED_EVENT, onSynced);
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => {
      window.removeEventListener(ATTENDANCE_WINDOW_EVENT, onWindowUpdate);
      window.removeEventListener(OFFLINE_QUEUE_EVENT, onQueueChange);
      window.removeEventListener(OFFLINE_SYNCED_EVENT, onSynced);
      clearInterval(timer);
    };
  }, [authUserId, loadDashboardData, onRefreshProfile, previewMode, profile.facility_id]);

  const selectedFacility = useMemo(
    () => facilities.find((f) => f.id === profile.facility_id) ?? null,
    [facilities, profile.facility_id]
  );

  const windowState = getWindowState(now, attendanceWindow);
  const windowLabel = formatWindowRange(attendanceWindow);
  const todayIso = now.toISOString().slice(0, 10);
  const pendingToday = useMemo(
    () => queuedItems.find((q) => q.attendanceDate === todayIso) ?? null,
    [queuedItems, todayIso]
  );
  const effectiveToday: AttendanceRecord | null = useMemo(() => {
    if (today) return today;
    if (!pendingToday) return null;
    return {
      id: `queued-${pendingToday.id}`,
      attendance_date: pendingToday.attendanceDate,
      attendance_status: pendingToday.status,
      recorded_at: pendingToday.capturedAtIso,
      gps_verified: pendingToday.status === "present",
      absence_reason: pendingToday.reason,
      administrative_notes:
        pendingToday.lastError ||
        "Queued offline — auto-syncs when connection returns",
    };
  }, [pendingToday, today]);
  const isTodayQueued = !today && Boolean(pendingToday);

  const todayHoliday =
    nextHoliday && nextHoliday.holiday_date === todayIso ? nextHoliday : null;
  const holidayExemptToday = Boolean(
    todayHoliday && !todayHoliday.attendance_required
  );
  const canSubmitToday =
    !effectiveToday &&
    !holidayExemptToday &&
    (windowState.phase === "open" || previewMode);

  const submitPresentPosition = useCallback(
    async (pos: GeolocationPosition): Promise<boolean> => {
      if (!selectedFacility || !sb) return false;

      const queuePresentOffline = (): boolean => {
        const accLimit = Math.max(
          selectedFacility.gps_accuracy_threshold ?? 60,
          150
        );
        if (pos.coords.accuracy > accLimit) {
          setGpsPhase("failed");
          setGpsMessage(
            "Your GPS accuracy is too weak to queue offline. Move near a window or outdoors and retry."
          );
          return false;
        }

        let distMeters: number | null = null;
        if (
          typeof selectedFacility.latitude === "number" &&
          typeof selectedFacility.longitude === "number"
        ) {
          distMeters = Math.round(
            haversineMeters(
              pos.coords.latitude,
              pos.coords.longitude,
              selectedFacility.latitude,
              selectedFacility.longitude
            )
          );
          if (distMeters > selectedFacility.geofence_radius) {
            setGpsPhase("failed");
            setGpsMessage(
              `You are outside the approved ECG attendance location (${distMeters}m away from ${selectedFacility.name}). Move closer and retry.`
            );
            return false;
          }
        }

        const captureMs = pos.timestamp || Date.now();
        const captureIso = new Date(captureMs).toISOString();
        const captureDate = captureIso.slice(0, 10);
        enqueueAttendance({
          userId: authUserId,
          status: "present",
          attendanceDate: captureDate,
          capturedAtIso: captureIso,
          capturedAtMs: captureMs,
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude,
          accuracy: pos.coords.accuracy,
          distanceMeters: distMeters,
          reason: null,
          facilityId: selectedFacility.id,
          facilityName: selectedFacility.name,
        });
        setGpsPhase("recorded");
        setGpsMessage(
          "No cellular data — GPS check-in queued offline. It will sync automatically when connectivity returns."
        );
        setShowWelcome(true);
        onToast(
          "info",
          "Attendance queued offline. It will auto-sync when connectivity returns."
        );
        return true;
      };

      if (typeof navigator !== "undefined" && !navigator.onLine) {
        return queuePresentOffline();
      }

      setGpsPhase("verifying");
      setGpsMessage(
        `Verifying coordinates within ${selectedFacility.geofence_radius}m of ${selectedFacility.name}...`
      );

      const { error: rpcErr } = await sb.rpc("submit_attendance", {
        p_status: "present",
        p_latitude: pos.coords.latitude,
        p_longitude: pos.coords.longitude,
        p_accuracy: pos.coords.accuracy,
        p_timestamp_ms: pos.timestamp,
        p_reason: null,
      });

      let successMsg = "Attendance recorded.";

      if (rpcErr) {
        if (isLikelyNetworkError(rpcErr)) {
          return queuePresentOffline();
        }

        const rpcMsg = (rpcErr.message ?? "").toLowerCase();
        const missingRpc =
          rpcMsg.includes("could not find the function") ||
          rpcMsg.includes("does not exist") ||
          rpcErr.code === "PGRST202" ||
          rpcErr.code === "42883";

        if (!missingRpc) {
          setGpsPhase("failed");
          setGpsMessage(rpcErr.message || "Location verification failed.");
          return false;
        }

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
          if (typeof navigator !== "undefined" && !navigator.onLine) {
            return queuePresentOffline();
          }
          const errObj = error as {
            name?: string;
            message?: string;
            context?: { json?: () => Promise<{ error?: string }> };
          };
          const errBody = await errObj.context?.json?.().catch(() => null);
          const fnMsg = errBody?.error ?? errObj.message ?? "";
          const lowerFnMsg = fnMsg.toLowerCase();
          const isFetchErr =
            (errObj.name ?? "").toLowerCase() === "functionsfetcherror" ||
            lowerFnMsg.includes("failed to send a request") ||
            lowerFnMsg.includes("edge function") ||
            lowerFnMsg.includes("failed to fetch");

          setGpsPhase("failed");
          setGpsMessage(
            isFetchErr
              ? "Attendance verification SQL is not installed in Supabase yet. Have your Admin open Admin -> Copy Station SQL, run it in your Supabase SQL Editor, then retry."
              : fnMsg || "Location verification failed. Please try again."
          );
          return false;
        }

        successMsg =
          (data as { message?: string })?.message ?? "Attendance recorded.";
      }

      setGpsPhase("verified");
      setGpsMessage("Building perimeter confirmed. Recording attendance...");
      await loadDashboardData();
      setGpsPhase("recorded");
      setGpsMessage(successMsg);
      setShowWelcome(true);
      onToast("success", "Attendance recorded for today.");
      return true;
    },
    [authUserId, loadDashboardData, onToast, selectedFacility]
  );

  useAutoPresenceWatch({
    userId: authUserId,
    facility: selectedFacility,
    todayIso,
    alreadyRecorded: Boolean(effectiveToday),
    holidayExempt: holidayExemptToday,
    windowOpen: windowState.phase === "open",
    previewMode,
    isSubmittingManual:
      gpsPhase === "requesting" || gpsPhase === "verifying",
    onAutoSubmitPosition: submitPresentPosition,
  });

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
      const recordedAt = new Date().toISOString();
      const previewRow: AttendanceRecord = {
        attendance_date: todayIso,
        attendance_status: "present",
        recorded_at: recordedAt,
        gps_verified: true,
        absence_reason: null,
        administrative_notes: null,
      };
      setToday(previewRow);
      setRecentRows((prev) => [
        previewRow,
        ...prev.filter((r) => r.attendance_date !== todayIso),
      ]);
      setMonthSummary((prev) => ({
        ...prev,
        present: today?.attendance_status === "present" ? prev.present : prev.present + 1,
      }));
      setGpsPhase("recorded");
      setGpsMessage(`Checked in at ${selectedFacility.name}.`);
      setShowWelcome(true);
      onToast("success", "Attendance recorded for today.");
      return;
    }

    if (!("geolocation" in navigator)) {
      setGpsPhase("failed");
      setGpsMessage(
        "This browser does not support GPS location services. Please open the portal in Chrome or Safari on your device."
      );
      return;
    }

    const getPos = (options: PositionOptions) =>
      new Promise<GeolocationPosition>((res, rej) =>
        navigator.geolocation.getCurrentPosition(res, rej, options)
      );

    let pos: GeolocationPosition | null = null;
    let geoErr: GeolocationPositionError | null = null;

    try {
      pos = await getPos({
        enableHighAccuracy: true,
        timeout: 12000,
        maximumAge: 10000,
      });
    } catch (err) {
      geoErr = err as GeolocationPositionError;
      if (geoErr?.code !== 1) {
        setGpsMessage(
          `Retrying network/Wi-Fi location for ${selectedFacility.name}...`
        );
        try {
          pos = await getPos({
            enableHighAccuracy: false,
            timeout: 12000,
            maximumAge: 15000,
          });
          geoErr = null;
        } catch (fallbackErr) {
          geoErr = fallbackErr as GeolocationPositionError;
        }
      }
    }

    if (!pos) {
      setGpsPhase("failed");
      const rawMsg = (geoErr?.message ?? "").toLowerCase();
      if (
        rawMsg.includes("permissions policy") ||
        rawMsg.includes("disabled in this document")
      ) {
        setGpsMessage(
          "Location is blocked inside this embedded preview frame. Open the app directly in your browser tab and allow Location access."
        );
      } else if (geoErr?.code === 1) {
        setGpsMessage(
          "Location permission was denied. Tap the site icon in your browser address bar, set Location to Allow, and retry."
        );
      } else if (geoErr?.code === 2) {
        setGpsMessage(
          "Your device could not determine a GPS/Wi-Fi location fix. Turn on Device Location (GPS) and retry."
        );
      } else if (geoErr?.code === 3) {
        setGpsMessage(
          "GPS signal timed out indoors. Move near a window or outdoors and retry."
        );
      } else {
        setGpsMessage(
          "Location access is required to mark attendance. Please enable GPS permissions and retry."
        );
      }
      return;
    }

    await submitPresentPosition(pos);
  };

  const handleAbsentSubmit = async () => {
    if (absentBusy) return;
    const submittedReason = absentDetails.trim()
      ? absentDetails.trim().slice(0, 200)
      : absentReason;

    if (previewMode || !sb) {
      const recordedAt = new Date().toISOString();
      const previewRow: AttendanceRecord = {
        attendance_date: todayIso,
        attendance_status: "absent",
        recorded_at: recordedAt,
        gps_verified: false,
        absence_reason: submittedReason,
        administrative_notes: null,
      };
      setToday(previewRow);
      setRecentRows((prev) => [
        previewRow,
        ...prev.filter((r) => r.attendance_date !== todayIso),
      ]);
      setMonthSummary((prev) => ({
        ...prev,
        absent: today?.attendance_status === "absent" ? prev.absent : prev.absent + 1,
      }));
      setAbsentOpen(false);
      setAbsentDetails("");
      setShowAbsenceWelcome(true);
      onToast("success", "Absence recorded for today.");
      return;
    }

    const queueAbsentOffline = () => {
      const captureMs = Date.now();
      const captureIso = new Date(captureMs).toISOString();
      enqueueAttendance({
        userId: authUserId,
        status: "absent",
        attendanceDate: captureIso.slice(0, 10),
        capturedAtIso: captureIso,
        capturedAtMs: captureMs,
        latitude: null,
        longitude: null,
        accuracy: null,
        distanceMeters: null,
        reason: submittedReason,
        facilityId: selectedFacility?.id ?? profile.facility_id,
        facilityName: selectedFacility?.name ?? null,
      });
      setAbsentBusy(false);
      setAbsentOpen(false);
      setAbsentDetails("");
      setShowAbsenceWelcome(true);
      onToast(
        "info",
        "Absence queued offline. It will auto-sync when connectivity returns."
      );
    };

    if (typeof navigator !== "undefined" && !navigator.onLine) {
      queueAbsentOffline();
      return;
    }

    setAbsentBusy(true);
    const { error: rpcErr } = await sb.rpc("submit_attendance", {
      p_status: "absent",
      p_latitude: null,
      p_longitude: null,
      p_accuracy: null,
      p_timestamp_ms: null,
      p_reason: submittedReason,
    });

    if (rpcErr) {
      if (isLikelyNetworkError(rpcErr)) {
        queueAbsentOffline();
        return;
      }

      const rpcMsg = (rpcErr.message ?? "").toLowerCase();
      const missingRpc =
        rpcMsg.includes("could not find the function") ||
        rpcMsg.includes("does not exist") ||
        rpcErr.code === "PGRST202" ||
        rpcErr.code === "42883";

      if (!missingRpc) {
        setAbsentBusy(false);
        onToast("error", rpcErr.message || "Unable to record absence.");
        return;
      }

      const { error } = await sb.functions.invoke("submit-attendance", {
        body: { status: "absent", reason: submittedReason },
      });
      setAbsentBusy(false);

      if (error) {
        if (typeof navigator !== "undefined" && !navigator.onLine) {
          queueAbsentOffline();
          return;
        }
        const errObj = error as {
          name?: string;
          message?: string;
          context?: { json?: () => Promise<{ error?: string }> };
        };
        const errBody = await errObj.context?.json?.().catch(() => null);
        const fnMsg = errBody?.error ?? errObj.message ?? "";
        const lowerFnMsg = fnMsg.toLowerCase();
        const isFetchErr =
          (errObj.name ?? "").toLowerCase() === "functionsfetcherror" ||
          lowerFnMsg.includes("failed to send a request") ||
          lowerFnMsg.includes("edge function") ||
          lowerFnMsg.includes("failed to fetch");
        onToast(
          "error",
          isFetchErr
            ? "Attendance SQL setup is not installed in Supabase yet. Run the Admin Station SQL in your Supabase SQL Editor."
            : fnMsg || "Unable to record absence."
        );
        return;
      }
    } else {
      setAbsentBusy(false);
    }

    setAbsentOpen(false);
    setAbsentDetails("");
    await loadDashboardData();
    setShowAbsenceWelcome(true);
    onToast("success", "Absence recorded for today.");
  };

  const handleManualQueueSync = async () => {
    if (!sb || syncingQueue) return;
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      onToast("info", "Still offline — queued attendance will sync once internet returns.");
      return;
    }
    setSyncingQueue(true);
    const res = await syncAttendanceQueue(sb);
    setSyncingQueue(false);
    setQueuedItems(getQueuedAttendanceForUser(authUserId));
    if (res.synced > 0) {
      await loadDashboardData();
      onToast("success", "Queued offline attendance synced successfully.");
    } else if (res.lastError) {
      onToast("error", res.lastError);
    }
  };

  const visibleRecent = useMemo(() => {
    if (!pendingToday || recentRows.some((r) => r.attendance_date === todayIso)) {
      return recentRows.slice(0, 5);
    }
    const pendingRow: AttendanceRecord = {
      id: `queued-${pendingToday.id}`,
      attendance_date: pendingToday.attendanceDate,
      attendance_status: pendingToday.status,
      recorded_at: pendingToday.capturedAtIso,
      gps_verified: pendingToday.status === "present",
      absence_reason: pendingToday.reason,
      administrative_notes: "Pending offline sync",
    };
    return [pendingRow, ...recentRows].slice(0, 5);
  }, [pendingToday, recentRows, todayIso]);

  const currentStreak = useMemo(() => computeStreak(recentRows), [recentRows]);
  const holidayParts = nextHoliday
    ? getHolidayBadgeParts(nextHoliday.holiday_date)
    : null;

  if (loading) {
    return (
      <div className="dash-stagger">
        <SkeletonCard lines={5} />
        <SkeletonCard lines={4} />
      </div>
    );
  }

  const spotlightImg =
    activeTab === "station" ? internsPhotoUrl : stationPhotoUrl;

  const spotlightAlt =
    activeTab === "station"
      ? "ECG interns and engineers reviewing station plans"
      : "Electricity Company of Ghana substation and operations center";

  return (
    <div className="ecg-sample-home">
      <section className="ecg-hero-stage" aria-label="ECG daily attendance overview">
        <div className="ecg-hero-content">
          {/* Clean Horizontal Mode Tabs */}
          <div className="ecg-mode-tabs-wrap">
            <div
              className="ecg-mode-tabs"
              role="tablist"
              aria-label="ECG home views"
            >
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "checkin"}
                className={`ecg-mode-tab ${activeTab === "checkin" ? "is-active" : ""}`}
                onClick={() => setActiveTab("checkin")}
              >
                <span>Check-In</span>
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "station"}
                className={`ecg-mode-tab ${activeTab === "station" ? "is-active" : ""}`}
                onClick={() => setActiveTab("station")}
              >
                <ShieldCheckIcon />
                <span>GPS Station</span>
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "window"}
                className={`ecg-mode-tab ${activeTab === "window" ? "is-active" : ""}`}
                onClick={() => setActiveTab("window")}
              >
                <span>Duty Window</span>
              </button>
            </div>
          </div>

          {/* Crisp Framed Operational Panel */}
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
                        : "Daily Check-In"}
                    </h2>
                    <p className="ecg-spotlight-meta">
                      {selectedFacility
                        ? `${selectedFacility.address || "Assigned ECG station"} · ${selectedFacility.geofence_radius}m geofence`
                        : "No station assigned yet"}{" "}
                      ·{" "}
                      <span className="mono tabular">
                        {effectiveToday
                          ? `${isTodayQueued ? "Captured" : "Recorded"} ${fmtTimeAmPm(effectiveToday.recorded_at)}`
                          : `${windowState.prefix} ${windowState.clock}`}
                      </span>
                    </p>
                  </div>

                  {todayHoliday && (
                    <div className="ecg-holiday-wish-bar" role="status">
                      <div className="ecg-holiday-wish-copy">
                        <strong>Happy {todayHoliday.name}!</strong>
                        <span>{buildHolidayWishCopy(todayHoliday).message}</span>
                      </div>
                      <button
                        type="button"
                        className="ecg-holiday-wish-link"
                        onClick={() => navigate("/alerts")}
                      >
                        View alerts
                      </button>
                    </div>
                  )}

                  {effectiveToday ? (
                    <div
                      className={`ecg-spotlight-recorded ecg-recorded-reveal ${isTodayQueued ? "is-queued" : ""}`}
                      role="status"
                    >
                      {isTodayQueued ? <CloudSyncIcon /> : <CheckAnimatedIcon />}
                      <span>
                        {isTodayQueued
                          ? "Queued offline · auto-syncs online"
                          : "Attendance recorded today"}
                      </span>
                      <StatusBadge
                        status={effectiveToday.attendance_status}
                        pulse={
                          !isTodayQueued &&
                          (effectiveToday.attendance_status === "present" ||
                            effectiveToday.attendance_status === "absent")
                        }
                      />
                      <span className="mono tabular">
                        {fmtTimeAmPm(effectiveToday.recorded_at)}
                      </span>
                      {isTodayQueued && (
                        <button
                          type="button"
                          className="ecg-queued-sync-btn"
                          disabled={syncingQueue}
                          onClick={() => void handleManualQueueSync()}
                        >
                          {syncingQueue ? "Syncing..." : "Sync now"}
                        </button>
                      )}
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
                      className={`ecg-gps-toast ${gpsPhase === "recorded" || gpsPhase === "verified" ? "ecg-recorded-reveal" : ""}`}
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
                        : "No station assigned"}
                    </h2>
                    <p className="ecg-spotlight-meta">
                      {selectedFacility
                        ? `${selectedFacility.address || "Verified ECG facility"} · ${selectedFacility.geofence_radius}m verification perimeter`
                        : "Ask your administrator to assign your verification building."}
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
                        <span>Check in at assigned station</span>
                        <ArrowRightIcon />
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="ecg-spotlight-cta"
                        onClick={() => navigate("/history")}
                      >
                        <MapPinIcon />
                        <span>View attendance history</span>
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
                      Check-in Window · {windowLabel}
                    </h2>
                    <p className="ecg-spotlight-meta mono tabular">
                      {effectiveToday
                        ? `${isTodayQueued ? "Queued offline at" : "Completed today at"} ${fmtTimeAmPm(effectiveToday.recorded_at)} · Live ${fmtLiveAccraClock(now)}`
                        : `${windowState.prefix} ${windowState.clock} · Accra ${fmtLiveAccraClock(now)}`}
                    </p>
                  </div>

                  <div
                    className="ecg-window-track"
                    role="progressbar"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={effectiveToday ? 100 : windowState.progressPct}
                    aria-label="Daily attendance window progress"
                  >
                    <div
                      className="ecg-window-fill"
                      style={{
                        width: `${effectiveToday ? 100 : windowState.progressPct}%`,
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
                      <span>View holiday calendar</span>
                      <ArrowRightIcon />
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>

          {/* Unified 4-Column Hairline KPI Bar */}
          <div className="subpage-kpi-card" aria-label="Monthly attendance metrics">
            <div className="subpage-kpi-grid is-4">
              <div className="subpage-kpi-cell">
                <span className="subpage-kpi-label">Days Present</span>
                <strong className="subpage-kpi-value mono tabular is-ok">
                  {monthSummary.present}
                </strong>
                <span className="subpage-kpi-meta">This month</span>
              </div>
              <div className="subpage-kpi-cell">
                <span className="subpage-kpi-label">Days Absent</span>
                <strong className="subpage-kpi-value mono tabular is-err">
                  {monthSummary.absent}
                </strong>
                <span className="subpage-kpi-meta">Recorded absences</span>
              </div>
              <div className="subpage-kpi-cell">
                <span className="subpage-kpi-label">Current Streak</span>
                <strong className="subpage-kpi-value mono tabular">
                  {currentStreak}d
                </strong>
                <span className="subpage-kpi-meta">Consecutive days</span>
              </div>
              <div className="subpage-kpi-cell">
                <span className="subpage-kpi-label">ECG Stations</span>
                <strong className="subpage-kpi-value mono tabular is-info">
                  {facilities.length}
                </strong>
                <span className="subpage-kpi-meta">Active geofences</span>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Lower Schedule & Recent Activity Panels */}
      <section className="ecg-lower-canvas" aria-label="ECG schedule and activity">
        <div className="ecg-lower-grid">
          <article className="ecg-panel ecg-panel-divided">
            <div className="ecg-panel-block">
              <button
                type="button"
                className="ecg-guide-row-btn"
                aria-expanded={guideOpen}
                onClick={() => setGuideOpen((prev) => !prev)}
              >
                <div className="ecg-panel-copy">
                  <h2>How attendance check-in works</h2>
                  <p>
                    Daily check-in guide and the {windowLabel} window
                  </p>
                </div>
                <span className="ecg-row-action-text">
                  {guideOpen ? "Hide" : "Read guide"}
                </span>
              </button>

              {guideOpen && (
                <ol className="ecg-guide-steps">
                  <li>
                    Report at your coordinator-assigned ECG station (
                    {selectedFacility?.name ?? "confirmed in Admin settings"}).
                  </li>
                  <li>
                    Tap <strong>Mark Present (GPS)</strong> during the {windowLabel}{" "}
                    window for one-time perimeter check.
                  </li>
                  <li>
                    Review verified records, holiday exemptions, and alerts in
                    your navigation menu.
                  </li>
                </ol>
              )}
            </div>

            {nextHoliday && holidayParts && (
              <Link to="/holidays" className="ecg-panel-block ecg-holiday-row-link">
                <div className="ecg-date-col mono tabular" aria-hidden="true">
                  <strong>{holidayParts.day}</strong>
                  <span>{holidayParts.month}</span>
                </div>
                <div className="ecg-panel-copy">
                  <h2>{nextHoliday.name}</h2>
                  <p>
                    {fmtShortDate(nextHoliday.holiday_date)} ·{" "}
                    {nextHoliday.attendance_required
                      ? "Reporting required"
                      : "Attendance exempt"}
                  </p>
                </div>
                <span className="ecg-row-arrow" aria-hidden="true">
                  <ArrowRightIcon />
                </span>
              </Link>
            )}
          </article>

          {/* Recent Attendance Ledger Panel */}
          <article className="ecg-panel ecg-recent-panel">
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
                      <StatusBadge
                        status={row.attendance_status}
                        pulse={
                          row.attendance_date === todayIso &&
                          (row.attendance_status === "present" ||
                            row.attendance_status === "absent")
                        }
                      />
                    </span>
                    <span className="home-recent-meta mono tabular">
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
        onClose={() => {
          if (!absentBusy) {
            setAbsentOpen(false);
          }
        }}
      >
        <p className="muted" style={{ marginBottom: 16 }}>
          Confirm that you will not be checking in at{" "}
          {selectedFacility?.name ?? "your assigned ECG facility"} today.
        </p>
        <div className="field-group">
          <label className="field-label" htmlFor="absence-reason">
            Category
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

        <VoiceAbsenceField
          value={absentDetails}
          onChange={setAbsentDetails}
          disabled={absentBusy}
        />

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

      <AttendanceWelcomeScreen
        open={showWelcome}
        fullName={profile.full_name ?? "Intern"}
        stationName={selectedFacility?.name ?? "ECG Station"}
        recordedTimeText={fmtTimeAmPm(
          effectiveToday?.recorded_at ?? new Date().toISOString()
        )}
        onGoToDashboard={() => setShowWelcome(false)}
        onOpenLogbook={() => {
          setShowWelcome(false);
          navigate("/history");
        }}
      />

      <AbsenceWelcomeScreen
        open={showAbsenceWelcome}
        fullName={profile.full_name ?? "Intern"}
        stationName={selectedFacility?.name ?? "ECG Station"}
        recordedTimeText={fmtTimeAmPm(
          effectiveToday?.recorded_at ?? new Date().toISOString()
        )}
        onGoToDashboard={() => setShowAbsenceWelcome(false)}
        onViewHistory={() => {
          setShowAbsenceWelcome(false);
          navigate("/history");
        }}
      />
    </div>
  );
}
