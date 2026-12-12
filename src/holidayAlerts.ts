import type { SupabaseClient } from "@supabase/supabase-js";
import { loadCachedHolidays } from "./offlineQueue";
import type { Holiday, NotificationItem, Profile } from "./types";

export const NOTIFICATIONS_UPDATED_EVENT = "ecg:notifications-updated";
const DISMISSED_ALERTS_PREFIX = "ecg_dismissed_alerts_v1_";
const HOLIDAY_TOAST_PREFIX = "ecg_holiday_toast_v1_";

export function emitNotificationsUpdated() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(NOTIFICATIONS_UPDATED_EVENT));
  }
}

export function getGhanaTodayIso(now = new Date()): string {
  return now.toISOString().slice(0, 10);
}

export function buildHolidayWishCopy(holiday: {
  name: string;
  attendance_required?: boolean;
  notification_message?: string | null;
}): { title: string; message: string } {
  const custom = holiday.notification_message?.trim();
  const title = `Happy ${holiday.name}!`;
  const message =
    custom ||
    (holiday.attendance_required
      ? `Happy ${holiday.name} from Electricity Company of Ghana! Wishing all interns a wonderful celebration. Please remember to mark your attendance on schedule.`
      : `Wishing all ECG interns a joyful, safe, and restful ${holiday.name}. Attendance is exempt today—enjoy your holiday!`);
  return { title, message };
}

function getDismissedStorageKey(profileId: string): string {
  return `${DISMISSED_ALERTS_PREFIX}${profileId}`;
}

export function getDismissedAlertKeys(profileId: string): Set<string> {
  try {
    const raw = localStorage.getItem(getDismissedStorageKey(profileId));
    if (!raw) return new Set();
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? new Set(arr.map(String)) : new Set();
  } catch {
    return new Set();
  }
}

export function persistDismissedAlertKey(
  profileId: string,
  item: Pick<NotificationItem, "id" | "dedupe_key">
) {
  try {
    const keys = getDismissedAlertKeys(profileId);
    keys.add(item.id);
    if (item.dedupe_key) keys.add(item.dedupe_key);
    localStorage.setItem(
      getDismissedStorageKey(profileId),
      JSON.stringify(Array.from(keys).slice(-120))
    );
  } catch {
    // Ignore storage quota errors
  }
}

export function hasShownHolidayToast(
  profileId: string,
  holidayId: string,
  dateIso: string
): boolean {
  try {
    return (
      localStorage.getItem(
        `${HOLIDAY_TOAST_PREFIX}${profileId}_${dateIso}_${holidayId}`
      ) === "1"
    );
  } catch {
    return false;
  }
}

export function markHolidayToastShown(
  profileId: string,
  holidayId: string,
  dateIso: string
) {
  try {
    localStorage.setItem(
      `${HOLIDAY_TOAST_PREFIX}${profileId}_${dateIso}_${holidayId}`,
      "1"
    );
  } catch {
    // Ignore storage quota errors
  }
}

function isMissingRpcError(err: { message?: string; code?: string } | null): boolean {
  if (!err) return false;
  const msg = (err.message ?? "").toLowerCase();
  return (
    msg.includes("could not find the function") ||
    msg.includes("does not exist") ||
    err.code === "PGRST202" ||
    err.code === "42883"
  );
}

export async function fetchHolidaysForDate(
  client: SupabaseClient | null,
  dateIso = getGhanaTodayIso()
): Promise<Holiday[]> {
  const cached = (loadCachedHolidays() ?? []).filter(
    (h) => h.holiday_date === dateIso
  );

  if (!client || (typeof navigator !== "undefined" && !navigator.onLine)) {
    return cached;
  }

  try {
    const { data, error } = await client
      .from("holidays")
      .select(
        "id,holiday_date,name,description,holiday_type,is_confirmed,attendance_required,notification_message"
      )
      .eq("holiday_date", dateIso)
      .order("name");

    if (!error && Array.isArray(data)) {
      return data as Holiday[];
    }
  } catch {
    // Fallback to cached holidays when network fails
  }
  return cached;
}

export async function dispatchHolidayWishesForDate(
  client: SupabaseClient,
  targetDate = getGhanaTodayIso(),
  knownHolidays?: Holiday[]
): Promise<{ sent: number; holidays: Holiday[] }> {
  const holidays = knownHolidays ?? (await fetchHolidaysForDate(client, targetDate));
  if (!holidays.length) {
    return { sent: 0, holidays: [] };
  }

  // Primary path: idempotent Postgres RPC (writes notifications for all active interns)
  const { data: rpcSent, error: rpcErr } = await client.rpc(
    "send_holiday_wishes_for_date",
    { p_date: targetDate }
  );

  if (!rpcErr) {
    emitNotificationsUpdated();
    return {
      sent: typeof rpcSent === "number" ? rpcSent : holidays.length,
      holidays,
    };
  }

  if (!isMissingRpcError(rpcErr)) {
    return { sent: 0, holidays };
  }

  // Fallback path if migration 016 is not yet applied in Supabase (uses admin insert RLS)
  const { data: interns, error: internErr } = await client
    .from("profiles")
    .select("id,notification_preferences(holiday_notifications_enabled)")
    .eq("role", "intern")
    .eq("account_status", "active");

  if (internErr || !interns?.length) {
    return { sent: 0, holidays };
  }

  const nowIso = new Date().toISOString();
  const rows: Record<string, unknown>[] = [];

  for (const h of holidays) {
    const { title, message } = buildHolidayWishCopy(h);
    const dedupeKey = `hol:${h.id}:day`;

    for (const intern of interns) {
      const pref = (
        intern as {
          notification_preferences?:
            | { holiday_notifications_enabled?: boolean }
            | { holiday_notifications_enabled?: boolean }[]
            | null;
        }
      ).notification_preferences;
      const prefObj = Array.isArray(pref) ? pref[0] : pref;
      if (prefObj && prefObj.holiday_notifications_enabled === false) {
        continue;
      }

      rows.push({
        intern_id: (intern as { id: string }).id,
        title,
        message,
        notification_type: "holiday",
        scheduled_at: nowIso,
        sent_at: nowIso,
        delivery_status: "in_app",
        dedupe_key: dedupeKey,
      });
    }
  }

  if (!rows.length) {
    return { sent: 0, holidays };
  }

  const { error: upsertErr } = await client
    .from("notifications")
    .upsert(rows, { onConflict: "intern_id,dedupe_key", ignoreDuplicates: true });

  if (!upsertErr) {
    emitNotificationsUpdated();
    return { sent: rows.length, holidays };
  }

  return { sent: 0, holidays };
}

export async function syncTodayHolidayAutoAlerts(
  client: SupabaseClient | null,
  profile: Profile
): Promise<{ todayHolidays: Holiday[]; sent: number }> {
  const todayIso = getGhanaTodayIso();
  const todayHolidays = await fetchHolidaysForDate(client, todayIso);
  if (!todayHolidays.length) {
    return { todayHolidays: [], sent: 0 };
  }

  if (!client || (typeof navigator !== "undefined" && !navigator.onLine)) {
    return { todayHolidays, sent: 0 };
  }

  const { data: rpcRows, error: rpcErr } = await client.rpc(
    "sync_today_holiday_alerts"
  );

  if (!rpcErr) {
    const sent = Array.isArray(rpcRows)
      ? rpcRows.reduce(
          (acc, row) =>
            acc + (typeof (row as { sent_count?: number }).sent_count === "number"
              ? (row as { sent_count: number }).sent_count
              : 0),
          0
        )
      : 0;
    if (sent > 0) emitNotificationsUpdated();
    return { todayHolidays, sent };
  }

  if (isMissingRpcError(rpcErr) && profile.role !== "intern") {
    const fallback = await dispatchHolidayWishesForDate(
      client,
      todayIso,
      todayHolidays
    );
    return { todayHolidays: fallback.holidays, sent: fallback.sent };
  }

  return { todayHolidays, sent: 0 };
}

export async function fetchMergedNotifications(
  client: SupabaseClient | null,
  profile: Profile
): Promise<{ items: NotificationItem[]; todayHolidays: Holiday[] }> {
  const todayIso = getGhanaTodayIso();
  const todayHolidays = await fetchHolidaysForDate(client, todayIso);
  const dismissed = getDismissedAlertKeys(profile.id);

  let dbItems: NotificationItem[] = [];

  if (client && (typeof navigator === "undefined" || navigator.onLine)) {
    try {
      let query = client
        .from("notifications")
        .select("id,intern_id,title,message,notification_type,dedupe_key,created_at")
        .order("created_at", { ascending: false })
        .limit(60);

      if (profile.role === "intern") {
        query = query.eq("intern_id", profile.id);
      }

      const { data } = await query;
      const raw = (data as NotificationItem[] | null) ?? [];

      // For admins (who can read all interns' notifications via RLS), deduplicate broadcast holiday notices
      if (profile.role !== "intern") {
        const seen = new Set<string>();
        for (const item of raw) {
          const sig =
            item.dedupe_key ||
            `${item.title}::${(item.created_at ?? "").slice(0, 10)}`;
          if (seen.has(sig)) continue;
          seen.add(sig);
          dbItems.push(item);
        }
      } else {
        dbItems = raw;
      }
    } catch {
      dbItems = [];
    }
  }

  // Ensure every holiday happening today appears as an in-app holiday wish alert if not yet in DB rows
  const syntheticAlerts: NotificationItem[] = [];
  for (const h of todayHolidays) {
    const dedupeKey = `hol:${h.id}:day`;
    const { title, message } = buildHolidayWishCopy(h);
    const alreadyPresent = dbItems.some(
      (n) =>
        n.dedupe_key === dedupeKey ||
        (n.notification_type === "holiday" &&
          n.title.toLowerCase() === title.toLowerCase())
    );
    if (!alreadyPresent) {
      syntheticAlerts.push({
        id: `auto-hol:${h.id}:${todayIso}`,
        title,
        message,
        notification_type: "holiday",
        dedupe_key: dedupeKey,
        created_at: `${todayIso}T06:00:00.000Z`,
      });
    }
  }

  const merged = [...syntheticAlerts, ...dbItems].filter(
    (item) =>
      !dismissed.has(item.id) &&
      (!item.dedupe_key || !dismissed.has(item.dedupe_key))
  );

  return { items: merged, todayHolidays };
}
