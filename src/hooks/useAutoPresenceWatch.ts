import { useCallback, useEffect, useRef, useState } from "react";
import { haversineMeters } from "../offlineQueue";
import type { Facility } from "../types";

export const AUTO_CHECKIN_DWELL_MS = 5 * 60 * 1000;
const AUTO_PREF_KEY = "ecg_auto_checkin_enabled_v1";
const DWELL_KEY_PREFIX = "ecg_location_dwell_v1_";
const MAX_DWELL_GAP_MS = 10 * 60 * 1000;
const MAX_POS_AGE_BEFORE_SUBMIT_MS = 45 * 1000;

export type AutoWatchStatus =
  | "inactive"
  | "paused"
  | "locating"
  | "outside"
  | "weak_gps"
  | "counting"
  | "submitting"
  | "waiting_window"
  | "blocked"
  | "no_coords";

interface StoredDwell {
  facilityId: string;
  dateIso: string;
  enteredAtMs: number;
  lastInsideAtMs: number;
}

export interface AutoPresenceState {
  enabled: boolean;
  setEnabled: (next: boolean) => void;
  status: AutoWatchStatus;
  distanceMeters: number | null;
  accuracyMeters: number | null;
  elapsedMs: number;
  remainingMs: number;
  progressPct: number;
  message: string;
  retryLocation: () => void;
}

function loadAutoPref(): boolean {
  try {
    const raw = localStorage.getItem(AUTO_PREF_KEY);
    if (raw === "false") return false;
  } catch {
    // Ignore storage read error
  }
  return true;
}

function saveAutoPref(val: boolean) {
  try {
    localStorage.setItem(AUTO_PREF_KEY, val ? "true" : "false");
  } catch {
    // Ignore storage write error
  }
}

function loadDwell(
  userId: string,
  facilityId: string,
  dateIso: string
): StoredDwell | null {
  try {
    const raw = localStorage.getItem(`${DWELL_KEY_PREFIX}${userId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredDwell>;
    if (
      parsed.facilityId !== facilityId ||
      parsed.dateIso !== dateIso ||
      typeof parsed.enteredAtMs !== "number" ||
      typeof parsed.lastInsideAtMs !== "number"
    ) {
      return null;
    }
    if (Date.now() - parsed.lastInsideAtMs > MAX_DWELL_GAP_MS) {
      return null;
    }
    return parsed as StoredDwell;
  } catch {
    return null;
  }
}

function saveDwell(userId: string, dwell: StoredDwell) {
  try {
    localStorage.setItem(`${DWELL_KEY_PREFIX}${userId}`, JSON.stringify(dwell));
  } catch {
    // Ignore storage write error
  }
}

function clearDwell(userId: string) {
  try {
    localStorage.removeItem(`${DWELL_KEY_PREFIX}${userId}`);
  } catch {
    // Ignore storage remove error
  }
}

export function formatCountdownMmSs(ms: number): string {
  const clamped = Math.max(0, Math.ceil(ms / 1000));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function useAutoPresenceWatch({
  userId,
  facility,
  todayIso,
  alreadyRecorded,
  holidayExempt,
  windowOpen,
  previewMode,
  isSubmittingManual,
  onAutoSubmitPosition,
}: {
  userId: string;
  facility: Facility | null;
  todayIso: string;
  alreadyRecorded: boolean;
  holidayExempt: boolean;
  windowOpen: boolean;
  previewMode: boolean;
  isSubmittingManual: boolean;
  onAutoSubmitPosition: (pos: GeolocationPosition) => Promise<boolean>;
}): AutoPresenceState {
  const [enabled, setEnabledState] = useState<boolean>(true);
  const [watchNonce, setWatchNonce] = useState(0);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [distanceMeters, setDistanceMeters] = useState<number | null>(null);
  const [accuracyMeters, setAccuracyMeters] = useState<number | null>(null);
  const [geoErrorMsg, setGeoErrorMsg] = useState<string | null>(null);
  const [dwell, setDwell] = useState<StoredDwell | null>(() =>
    facility ? loadDwell(userId, facility.id, todayIso) : null
  );
  const [submitting, setSubmitting] = useState(false);

  const latestPosRef = useRef<GeolocationPosition | null>(null);
  const autoAttemptCooldownUntilRef = useRef<number>(0);
  const submittedDateRef = useRef<string | null>(null);
  const autoInFlightRef = useRef<boolean>(false);
  const mountedRef = useRef<boolean>(true);
  const isSubmittingManualRef = useRef<boolean>(isSubmittingManual);
  isSubmittingManualRef.current = isSubmittingManual;
  const submitCallbackRef = useRef(onAutoSubmitPosition);
  submitCallbackRef.current = onAutoSubmitPosition;

  useEffect(() => {
    mountedRef.current = true;
    try {
      localStorage.removeItem(AUTO_PREF_KEY);
    } catch {
      // Ignore storage cleanup error
    }
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const setEnabled = useCallback((next: boolean) => {
    setEnabledState(next);
    saveAutoPref(next);
    if (next) {
      setGeoErrorMsg(null);
      setWatchNonce((n) => n + 1);
    }
  }, []);

  const retryLocation = useCallback(() => {
    setGeoErrorMsg(null);
    autoAttemptCooldownUntilRef.current = 0;
    setWatchNonce((n) => n + 1);
  }, []);

  const hasCoords =
    Boolean(facility) &&
    typeof facility?.latitude === "number" &&
    Number.isFinite(facility.latitude) &&
    typeof facility?.longitude === "number" &&
    Number.isFinite(facility.longitude);

  const canWatch =
    enabled &&
    !previewMode &&
    !alreadyRecorded &&
    !holidayExempt &&
    Boolean(facility) &&
    hasCoords;

  // Sync persisted dwell when facility/user/day changes
  useEffect(() => {
    if (!facility || alreadyRecorded || holidayExempt) {
      setDwell(null);
      if (alreadyRecorded) {
        clearDwell(userId);
      }
      return;
    }
    setDwell(loadDwell(userId, facility.id, todayIso));
  }, [alreadyRecorded, facility, holidayExempt, todayIso, userId]);

  // Live 1-second tick for dwell countdown when counting
  useEffect(() => {
    if (!canWatch) return;
    const interval = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(interval);
  }, [canWatch]);

  // Continuous geolocation watch while eligible
  useEffect(() => {
    if (!canWatch || !facility || !hasCoords) {
      return;
    }

    if (typeof navigator === "undefined" || !("geolocation" in navigator)) {
      setGeoErrorMsg("GPS location is unavailable on this browser.");
      return;
    }

    let cancelled = false;
    const facLat = facility.latitude as number;
    const facLon = facility.longitude as number;
    const accLimit = Math.max(facility.gps_accuracy_threshold ?? 60, 150);

    const handlePosition = (pos: GeolocationPosition) => {
      if (cancelled) return;
      latestPosRef.current = pos;
      setGeoErrorMsg(null);

      const acc = Math.round(pos.coords.accuracy);
      const dist = Math.round(
        haversineMeters(pos.coords.latitude, pos.coords.longitude, facLat, facLon)
      );
      setAccuracyMeters(acc);
      setDistanceMeters(dist);

      const currentMs = Date.now();

      if (pos.coords.accuracy > accLimit) {
        return;
      }

      if (dist <= facility.geofence_radius) {
        setDwell((prev) => {
          const validPrev =
            prev &&
            prev.facilityId === facility.id &&
            prev.dateIso === todayIso &&
            currentMs - prev.lastInsideAtMs <= MAX_DWELL_GAP_MS
              ? prev
              : null;

          const next: StoredDwell = validPrev
            ? { ...validPrev, lastInsideAtMs: currentMs }
            : {
                facilityId: facility.id,
                dateIso: todayIso,
                enteredAtMs: currentMs,
                lastInsideAtMs: currentMs,
              };
          saveDwell(userId, next);
          return next;
        });
      } else {
        clearDwell(userId);
        setDwell(null);
      }
    };

    const handleError = (err: GeolocationPositionError) => {
      if (cancelled) return;
      const raw = (err.message ?? "").toLowerCase();
      if (
        raw.includes("permissions policy") ||
        raw.includes("disabled in this document")
      ) {
        setGeoErrorMsg(
          "Location is blocked in this embedded frame. Open directly in your browser tab for 5-min auto check-in."
        );
      } else if (err.code === 1) {
        setGeoErrorMsg(
          "Allow location access in your browser so staying at your station for 5 minutes marks attendance automatically."
        );
      } else if (err.code === 2) {
        setGeoErrorMsg("Waiting for GPS/Wi-Fi location signal...");
      } else if (err.code === 3) {
        setGeoErrorMsg("GPS fix timed out — retrying in background...");
      } else {
        setGeoErrorMsg("Unable to read location right now.");
      }
    };

    const watchId = navigator.geolocation.watchPosition(
      handlePosition,
      handleError,
      {
        enableHighAccuracy: true,
        timeout: 15000,
        maximumAge: 10000,
      }
    );

    return () => {
      cancelled = true;
      navigator.geolocation.clearWatch(watchId);
    };
  }, [canWatch, facility, hasCoords, todayIso, userId, watchNonce]);

  const elapsedMs =
    dwell && nowMs - dwell.lastInsideAtMs <= MAX_DWELL_GAP_MS
      ? Math.max(0, nowMs - dwell.enteredAtMs)
      : 0;
  const remainingMs = Math.max(0, AUTO_CHECKIN_DWELL_MS - elapsedMs);
  const progressPct = Math.min(
    100,
    Math.round((elapsedMs / AUTO_CHECKIN_DWELL_MS) * 100)
  );

  // Trigger automatic check-in once dwell >= 5 minutes while inside geofence
  useEffect(() => {
    if (
      !canWatch ||
      !windowOpen ||
      !facility ||
      !hasCoords ||
      !dwell ||
      autoInFlightRef.current ||
      isSubmittingManualRef.current ||
      submittedDateRef.current === todayIso
    ) {
      return;
    }

    if (elapsedMs < AUTO_CHECKIN_DWELL_MS) return;
    if (nowMs - dwell.lastInsideAtMs > 120_000) return;
    if (nowMs < autoAttemptCooldownUntilRef.current) return;

    autoInFlightRef.current = true;
    setSubmitting(true);

    const triggerAutoPresent = async () => {
      try {
        let pos = latestPosRef.current;
        const posAge = pos ? Date.now() - (pos.timestamp || 0) : Infinity;

        if (!pos || posAge > MAX_POS_AGE_BEFORE_SUBMIT_MS) {
          pos = await new Promise<GeolocationPosition>((resolve, reject) => {
            navigator.geolocation.getCurrentPosition(resolve, reject, {
              enableHighAccuracy: true,
              timeout: 12000,
              maximumAge: 15000,
            });
          });
          latestPosRef.current = pos;
        }

        const facLat = facility.latitude as number;
        const facLon = facility.longitude as number;
        const accLimit = Math.max(facility.gps_accuracy_threshold ?? 60, 150);
        const dist = Math.round(
          haversineMeters(pos.coords.latitude, pos.coords.longitude, facLat, facLon)
        );

        if (!mountedRef.current) return;

        if (pos.coords.accuracy > accLimit) {
          autoAttemptCooldownUntilRef.current = Date.now() + 20_000;
          setGeoErrorMsg(
            "Dwell reached 5 min, waiting for a sharper GPS fix to auto-confirm..."
          );
          return;
        }

        if (dist > facility.geofence_radius) {
          clearDwell(userId);
          setDwell(null);
          setDistanceMeters(dist);
          return;
        }

        const ok = await submitCallbackRef.current(pos);
        if (!mountedRef.current) return;
        if (ok) {
          submittedDateRef.current = todayIso;
          clearDwell(userId);
          setDwell(null);
        } else {
          autoAttemptCooldownUntilRef.current = Date.now() + 30_000;
        }
      } catch {
        autoAttemptCooldownUntilRef.current = Date.now() + 20_000;
      } finally {
        autoInFlightRef.current = false;
        if (mountedRef.current) setSubmitting(false);
      }
    };

    void triggerAutoPresent();
  }, [
    canWatch,
    dwell,
    elapsedMs,
    facility,
    hasCoords,
    nowMs,
    todayIso,
    userId,
    windowOpen,
  ]);

  // Derive clean UI state
  if (alreadyRecorded || holidayExempt || !facility || previewMode) {
    return {
      enabled,
      setEnabled,
      status: "inactive",
      distanceMeters,
      accuracyMeters,
      elapsedMs: 0,
      remainingMs: AUTO_CHECKIN_DWELL_MS,
      progressPct: 0,
      message: "",
      retryLocation,
    };
  }

  if (!enabled) {
    return {
      enabled,
      setEnabled,
      status: "paused",
      distanceMeters,
      accuracyMeters,
      elapsedMs: 0,
      remainingMs: AUTO_CHECKIN_DWELL_MS,
      progressPct: 0,
      message: "5-min automatic location check-in is paused.",
      retryLocation,
    };
  }

  if (!hasCoords) {
    return {
      enabled,
      setEnabled,
      status: "no_coords",
      distanceMeters: null,
      accuracyMeters: null,
      elapsedMs: 0,
      remainingMs: AUTO_CHECKIN_DWELL_MS,
      progressPct: 0,
      message: "Station GPS coordinates are not set for automatic check-in.",
      retryLocation,
    };
  }

  if (submitting) {
    return {
      enabled,
      setEnabled,
      status: "submitting",
      distanceMeters,
      accuracyMeters,
      elapsedMs,
      remainingMs: 0,
      progressPct: 100,
      message: `5 minutes on site verified at ${facility.name}. Marking you present...`,
      retryLocation,
    };
  }

  if (geoErrorMsg && !dwell) {
    return {
      enabled,
      setEnabled,
      status: "blocked",
      distanceMeters,
      accuracyMeters,
      elapsedMs: 0,
      remainingMs: AUTO_CHECKIN_DWELL_MS,
      progressPct: 0,
      message: geoErrorMsg,
      retryLocation,
    };
  }

  if (dwell) {
    if (!windowOpen && elapsedMs >= AUTO_CHECKIN_DWELL_MS) {
      return {
        enabled,
        setEnabled,
        status: "waiting_window",
        distanceMeters,
        accuracyMeters,
        elapsedMs,
        remainingMs: 0,
        progressPct: 100,
        message: `At ${facility.name} (${distanceMeters ?? 0}m away) · 5 min reached — auto check-in runs when the duty window opens.`,
        retryLocation,
      };
    }

    return {
      enabled,
      setEnabled,
      status: "counting",
      distanceMeters,
      accuracyMeters,
      elapsedMs,
      remainingMs,
      progressPct,
      message: `On site at ${facility.name}${distanceMeters !== null ? ` (${distanceMeters}m)` : ""} · Auto check-in in ${formatCountdownMmSs(remainingMs)}`,
      retryLocation,
    };
  }

  const accLimit = Math.max(facility.gps_accuracy_threshold ?? 60, 150);
  if (accuracyMeters !== null && accuracyMeters > accLimit) {
    return {
      enabled,
      setEnabled,
      status: "weak_gps",
      distanceMeters,
      accuracyMeters,
      elapsedMs: 0,
      remainingMs: AUTO_CHECKIN_DWELL_MS,
      progressPct: 0,
      message: `GPS accuracy ±${accuracyMeters}m is weak. Move near a window or outdoors to start the 5-min timer.`,
      retryLocation,
    };
  }

  if (distanceMeters !== null && distanceMeters > facility.geofence_radius) {
    return {
      enabled,
      setEnabled,
      status: "outside",
      distanceMeters,
      accuracyMeters,
      elapsedMs: 0,
      remainingMs: AUTO_CHECKIN_DWELL_MS,
      progressPct: 0,
      message: `${distanceMeters}m from ${facility.name} · Enter within ${facility.geofence_radius}m to auto mark present after 5 min.`,
      retryLocation,
    };
  }

  return {
    enabled,
    setEnabled,
    status: "locating",
    distanceMeters,
    accuracyMeters,
    elapsedMs: 0,
    remainingMs: AUTO_CHECKIN_DWELL_MS,
    progressPct: 0,
    message: `Checking live location near ${facility.name} for 5-min auto check-in...`,
    retryLocation,
  };
}
