import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  AttendanceRecord,
  Facility,
  Holiday,
  Profile,
  QueuedAttendanceItem,
} from "./types";

const QUEUE_KEY = "ecg_offline_attendance_queue_v1";
const PROFILE_KEY_PREFIX = "ecg_cached_profile_v1_";
const FACILITIES_KEY = "ecg_cached_facilities_v1";
const DASHBOARD_KEY_PREFIX = "ecg_cached_dashboard_v1_";
const HISTORY_KEY_PREFIX = "ecg_cached_history_v1_";
const HOLIDAYS_KEY = "ecg_cached_holidays_v1";

export const OFFLINE_QUEUE_EVENT = "ecg-offline-queue-updated";
export const OFFLINE_SYNCED_EVENT = "ecg-offline-attendance-synced";

let syncInFlight: Promise<{
  synced: number;
  remaining: number;
  lastError: string | null;
}> | null = null;

function notifyQueueUpdated() {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(OFFLINE_QUEUE_EVENT));
}

export function haversineMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const rad = Math.PI / 180;
  const R = 6371000;
  const dLat = (lat2 - lat1) * rad;
  const dLon = (lon2 - lon1) * rad;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(Math.max(0, a))));
}

export function isLikelyNetworkError(err: unknown): boolean {
  if (typeof navigator !== "undefined" && !navigator.onLine) return true;
  const msg = String(
    (err as { message?: string } | null)?.message ?? err ?? ""
  ).toLowerCase();
  return (
    msg.includes("failed to fetch") ||
    msg.includes("networkerror") ||
    msg.includes("network request failed") ||
    msg.includes("load failed") ||
    msg.includes("err_internet_disconnected") ||
    msg.includes("err_network") ||
    msg.includes("timeout")
  );
}

export function loadAttendanceQueue(): QueuedAttendanceItem[] {
  try {
    const raw = localStorage.getItem(QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as QueuedAttendanceItem[]) : [];
  } catch {
    return [];
  }
}

function saveAttendanceQueue(items: QueuedAttendanceItem[]) {
  try {
    localStorage.setItem(QUEUE_KEY, JSON.stringify(items));
  } catch {
    // Ignore storage quota errors cleanly
  }
  notifyQueueUpdated();
}

export function enqueueAttendance(
  entry: Omit<QueuedAttendanceItem, "id" | "syncAttempts" | "lastError">
): QueuedAttendanceItem {
  const queue = loadAttendanceQueue();
  const nextItem: QueuedAttendanceItem = {
    ...entry,
    id: `${entry.attendanceDate}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    syncAttempts: 0,
    lastError: null,
  };
  const filtered = queue.filter(
    (item) =>
      !(
        item.userId === entry.userId &&
        item.attendanceDate === entry.attendanceDate
      )
  );
  saveAttendanceQueue([nextItem, ...filtered]);
  return nextItem;
}

export function removeQueuedAttendance(id: string) {
  const queue = loadAttendanceQueue();
  const next = queue.filter((q) => q.id !== id);
  if (next.length !== queue.length) {
    saveAttendanceQueue(next);
  }
}

export function getQueuedAttendanceForUserDate(
  userId: string,
  attendanceDate: string
): QueuedAttendanceItem | null {
  return (
    loadAttendanceQueue().find(
      (q) => q.userId === userId && q.attendanceDate === attendanceDate
    ) ?? null
  );
}

export function getQueuedAttendanceForUser(
  userId?: string
): QueuedAttendanceItem[] {
  const queue = loadAttendanceQueue();
  if (!userId) return queue;
  return queue.filter((q) => q.userId === userId);
}

export async function syncAttendanceQueue(
  sb: SupabaseClient | null,
  onSyncedItem?: (item: QueuedAttendanceItem) => void
): Promise<{ synced: number; remaining: number; lastError: string | null }> {
  if (syncInFlight) return syncInFlight;

  syncInFlight = (async () => {
    const queue = loadAttendanceQueue();
    if (!queue.length) {
      return { synced: 0, remaining: 0, lastError: null };
    }
    if (!sb || (typeof navigator !== "undefined" && !navigator.onLine)) {
      return { synced: 0, remaining: queue.length, lastError: null };
    }

    const { data: sessionRes } = await sb.auth.getSession().catch(() => ({
      data: { session: null },
    }));
    const activeUid = sessionRes?.session?.user?.id ?? null;
    if (!activeUid) {
      return { synced: 0, remaining: queue.length, lastError: null };
    }

    let working = [...queue];
    let synced = 0;
    let lastError: string | null = null;

    for (const item of queue) {
      if (item.userId !== activeUid) continue;

      let errResult: { message?: string; code?: string; name?: string } | null =
        null;

      // Attempt 1: 7-arg PostgreSQL RPC supporting offline timestamp
      const rpc7 = await sb.rpc("submit_attendance", {
        p_status: item.status,
        p_latitude: item.latitude,
        p_longitude: item.longitude,
        p_accuracy: item.accuracy,
        p_timestamp_ms: item.capturedAtMs,
        p_reason: item.reason,
        p_offline_queued: true,
      });

      if (!rpc7.error) {
        errResult = null;
      } else {
        const msg7 = (rpc7.error.message ?? "").toLowerCase();
        const missingRpc7 =
          msg7.includes("could not find the function") ||
          msg7.includes("does not exist") ||
          rpc7.error.code === "PGRST202" ||
          rpc7.error.code === "42883";

        if (!missingRpc7) {
          errResult = rpc7.error;
        } else {
          // Attempt 2: Edge Function fallback
          const fnRes = await sb.functions.invoke("submit-attendance", {
            body: {
              status: item.status,
              latitude: item.latitude,
              longitude: item.longitude,
              accuracy: item.accuracy,
              timestamp: item.capturedAtMs,
              reason: item.reason,
              offline_queued: true,
            },
          });

          if (!fnRes.error) {
            errResult = null;
          } else {
            const fnErrObj = fnRes.error as {
              name?: string;
              message?: string;
              context?: { json?: () => Promise<{ error?: string }> };
            };
            const fnBody = await fnErrObj.context?.json?.().catch(() => null);
            const fnMsg = (fnBody?.error ?? fnErrObj.message ?? "").toLowerCase();
            const isEdgeMissing =
              (fnErrObj.name ?? "").toLowerCase() === "functionsfetcherror" ||
              fnMsg.includes("failed to send a request") ||
              fnMsg.includes("edge function");

            if (isEdgeMissing) {
              // Attempt 3: legacy 6-arg RPC
              const rpc6 = await sb.rpc("submit_attendance", {
                p_status: item.status,
                p_latitude: item.latitude,
                p_longitude: item.longitude,
                p_accuracy: item.accuracy,
                p_timestamp_ms: item.capturedAtMs,
                p_reason: item.reason,
              });
              errResult = rpc6.error ?? null;
            } else {
              errResult = {
                name: fnErrObj.name,
                message: fnBody?.error ?? fnErrObj.message,
              };
            }
          }
        }
      }

      const rawErrMsg = (errResult?.message ?? "").toLowerCase();
      const alreadyRecorded =
        rawErrMsg.includes("already recorded") || errResult?.code === "23505";

      if (!errResult || alreadyRecorded) {
        working = working.filter((q) => q.id !== item.id);
        synced += 1;
        saveAttendanceQueue(working);
        onSyncedItem?.(item);
        if (typeof window !== "undefined") {
          window.dispatchEvent(
            new CustomEvent(OFFLINE_SYNCED_EVENT, { detail: item })
          );
        }
        continue;
      }

      if (isLikelyNetworkError(errResult)) {
        lastError = "Waiting for network connection to sync queued attendance.";
        working = working.map((q) =>
          q.id === item.id
            ? {
                ...q,
                syncAttempts: q.syncAttempts + 1,
                lastError,
              }
            : q
        );
        saveAttendanceQueue(working);
        break;
      }

      // Server rejected queued submission (e.g., stale or outside geofence)
      lastError =
        errResult.message || "Queued attendance could not be verified by server.";
      working = working.map((q) =>
        q.id === item.id
          ? {
              ...q,
              syncAttempts: q.syncAttempts + 1,
              lastError,
            }
          : q
      );
      saveAttendanceQueue(working);
    }

    return { synced, remaining: working.length, lastError };
  })().finally(() => {
    syncInFlight = null;
  });

  return syncInFlight;
}

/* ---- Local Offline Data Caches ---- */

export function saveCachedProfile(userId: string, profile: Profile) {
  try {
    localStorage.setItem(`${PROFILE_KEY_PREFIX}${userId}`, JSON.stringify(profile));
  } catch {
    // Ignore storage errors
  }
}

export function loadCachedProfile(userId: string): Profile | null {
  try {
    const raw = localStorage.getItem(`${PROFILE_KEY_PREFIX}${userId}`);
    return raw ? (JSON.parse(raw) as Profile) : null;
  } catch {
    return null;
  }
}

export function saveCachedFacilities(facilities: Facility[]) {
  try {
    localStorage.setItem(FACILITIES_KEY, JSON.stringify(facilities));
  } catch {
    // Ignore storage errors
  }
}

export function loadCachedFacilities(): Facility[] {
  try {
    const raw = localStorage.getItem(FACILITIES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as Facility[]) : [];
  } catch {
    return [];
  }
}

export interface CachedDashboardSnapshot {
  today: AttendanceRecord | null;
  recentRows: AttendanceRecord[];
  nextHoliday: Holiday | null;
  monthSummary: {
    present: number;
    late: number;
    absent: number;
    excused: number;
  };
}

export function saveCachedDashboard(
  profileId: string,
  snapshot: CachedDashboardSnapshot
) {
  try {
    localStorage.setItem(
      `${DASHBOARD_KEY_PREFIX}${profileId}`,
      JSON.stringify(snapshot)
    );
  } catch {
    // Ignore storage errors
  }
}

export function loadCachedDashboard(
  profileId: string
): CachedDashboardSnapshot | null {
  try {
    const raw = localStorage.getItem(`${DASHBOARD_KEY_PREFIX}${profileId}`);
    return raw ? (JSON.parse(raw) as CachedDashboardSnapshot) : null;
  } catch {
    return null;
  }
}

export function saveCachedHistory(month: string, rows: AttendanceRecord[]) {
  try {
    localStorage.setItem(`${HISTORY_KEY_PREFIX}${month}`, JSON.stringify(rows));
  } catch {
    // Ignore storage errors
  }
}

export function loadCachedHistory(month: string): AttendanceRecord[] | null {
  try {
    const raw = localStorage.getItem(`${HISTORY_KEY_PREFIX}${month}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as AttendanceRecord[]) : null;
  } catch {
    return null;
  }
}

export function saveCachedHolidays(holidays: Holiday[]) {
  try {
    localStorage.setItem(HOLIDAYS_KEY, JSON.stringify(holidays));
  } catch {
    // Ignore storage errors
  }
}

export function loadCachedHolidays(): Holiday[] | null {
  try {
    const raw = localStorage.getItem(HOLIDAYS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as Holiday[]) : null;
  } catch {
    return null;
  }
}
