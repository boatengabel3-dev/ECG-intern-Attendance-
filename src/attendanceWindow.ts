import type { SupabaseClient } from "@supabase/supabase-js";

export type AttendanceWindowConfig = {
  openTime: string;
  closeTime: string;
  updatedAt?: string | null;
};

export const DEFAULT_ATTENDANCE_WINDOW: AttendanceWindowConfig = {
  openTime: "04:00",
  closeTime: "08:05",
};

const WINDOW_STORAGE_KEY = "ecg_attendance_window_v1";
export const ATTENDANCE_WINDOW_EVENT = "ecg-attendance-window-change";

export function isValidHhmm(value: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value.trim());
}

export function hhmmToMinutes(value: string): number {
  const [h, m] = value.split(":").map(Number);
  return h * 60 + m;
}

export function hhmmToSeconds(value: string): number {
  return hhmmToMinutes(value) * 60;
}

export function formatWindowRange(cfg: AttendanceWindowConfig): string {
  return `${cfg.openTime} – ${cfg.closeTime} GMT`;
}

export function loadCachedAttendanceWindow(): AttendanceWindowConfig {
  if (typeof window === "undefined") return DEFAULT_ATTENDANCE_WINDOW;
  try {
    const raw = window.localStorage.getItem(WINDOW_STORAGE_KEY);
    if (!raw) return DEFAULT_ATTENDANCE_WINDOW;
    const parsed = JSON.parse(raw) as Partial<AttendanceWindowConfig>;
    if (
      parsed.openTime &&
      parsed.closeTime &&
      isValidHhmm(parsed.openTime) &&
      isValidHhmm(parsed.closeTime) &&
      parsed.closeTime > parsed.openTime
    ) {
      return {
        openTime: parsed.openTime,
        closeTime: parsed.closeTime,
        updatedAt: parsed.updatedAt ?? null,
      };
    }
  } catch {
    // Ignore storage read errors
  }
  return DEFAULT_ATTENDANCE_WINDOW;
}

export function saveCachedAttendanceWindow(
  cfg: AttendanceWindowConfig
): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(WINDOW_STORAGE_KEY, JSON.stringify(cfg));
    window.dispatchEvent(
      new CustomEvent(ATTENDANCE_WINDOW_EVENT, { detail: cfg })
    );
  } catch {
    // Ignore storage write errors
  }
}

export async function fetchAttendanceWindow(
  sb: SupabaseClient | null
): Promise<AttendanceWindowConfig> {
  const fallback = loadCachedAttendanceWindow();
  if (!sb) return fallback;

  const { data, error } = await sb
    .from("attendance_settings")
    .select("open_time,close_time,updated_at")
    .eq("id", "default")
    .maybeSingle();

  if (error || !data) {
    return fallback;
  }

  const openTime = String(data.open_time ?? "").trim();
  const closeTime = String(data.close_time ?? "").trim();
  if (!isValidHhmm(openTime) || !isValidHhmm(closeTime) || closeTime <= openTime) {
    return fallback;
  }

  const normalized: AttendanceWindowConfig = {
    openTime,
    closeTime,
    updatedAt: (data.updated_at as string | null) ?? null,
  };
  saveCachedAttendanceWindow(normalized);
  return normalized;
}
