export type Profile = {
  id: string;
  full_name: string | null;
  intern_id: string | null;
  email?: string | null;
  role: string;
  account_status: string;
  facility_id: string | null;
};

export type Facility = {
  id: string;
  name: string;
  address: string | null;
  geofence_radius: number;
  latitude?: number;
  longitude?: number;
  gps_accuracy_threshold?: number;
  status?: string;
};

export type QueuedAttendanceItem = {
  id: string;
  userId: string;
  status: "present" | "absent";
  attendanceDate: string;
  capturedAtIso: string;
  capturedAtMs: number;
  latitude: number | null;
  longitude: number | null;
  accuracy: number | null;
  distanceMeters: number | null;
  reason: string | null;
  facilityId: string | null;
  facilityName: string | null;
  syncAttempts: number;
  lastError: string | null;
};

export type InternRosterItem = {
  id: string;
  full_name: string | null;
  intern_id: string | null;
  email: string;
  facility_id: string | null;
  account_status: string;
};

export type AttendanceStatus =
  | "present"
  | "absent"
  | "late"
  | "not_recorded"
  | "excused";

export type AttendanceRecord = {
  id?: string;
  intern_id?: string;
  facility_id?: string | null;
  attendance_date: string;
  attendance_status: AttendanceStatus | string;
  recorded_at: string;
  gps_verified: boolean;
  absence_reason?: string | null;
  administrative_notes?: string | null;
  profiles?: { intern_id: string | null; full_name: string | null } | null;
};

export type Holiday = {
  id: string;
  holiday_date: string;
  name: string;
  description?: string | null;
  holiday_type?: string;
  is_confirmed: boolean;
  attendance_required: boolean;
  notification_message?: string | null;
};

export type NotificationItem = {
  id: string;
  intern_id?: string;
  title: string;
  message: string;
  notification_type?: string;
  dedupe_key?: string | null;
  created_at?: string;
};

export type ToastMessage = {
  id: string;
  kind: "success" | "error" | "info";
  text: string;
};
