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
  status?: string;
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
  title: string;
  message: string;
  notification_type?: string;
  created_at?: string;
};

export type ToastMessage = {
  id: string;
  kind: "success" | "error" | "info";
  text: string;
};
