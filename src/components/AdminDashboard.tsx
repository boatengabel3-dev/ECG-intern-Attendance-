import { useCallback, useEffect, useMemo, useState } from "react";
import { sb } from "../supabase";
import type { AttendanceRecord, Facility, Holiday, InternRosterItem } from "../types";
import {
  DEFAULT_ATTENDANCE_WINDOW,
  fetchAttendanceWindow,
  formatWindowRange,
  isValidHhmm,
  loadCachedAttendanceWindow,
  saveCachedAttendanceWindow,
} from "../attendanceWindow";
import {
  dispatchHolidayWishesForDate,
  emitNotificationsUpdated,
} from "../holidayAlerts";
import { BuildingIcon, CalendarEmptyIcon, ClockIcon, MapPinIcon, TrashIcon } from "./Icons";
import {
  Modal,
  SkeletonStatsRow,
  SkeletonTable,
  StatusBadge,
} from "./MotionPrimitives";

const ADMIN_BOOTSTRAP_SQL = `-- Run in Supabase SQL Editor to grant table permissions, enable admin station assignment & configure GPS stations
grant usage on schema public to anon, authenticated;
grant select on table public.facilities, public.holidays, public.departments to anon;
grant select, insert, update, delete on table
  public.facilities,
  public.profiles,
  public.attendance_records,
  public.attendance_audit_logs,
  public.holidays,
  public.notifications,
  public.notification_preferences,
  public.report_exports,
  public.departments
to authenticated;
grant usage, select on all sequences in schema public to authenticated;

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select
    lower(coalesce(auth.jwt() ->> 'email', '')) = 'mrkojo6957@gmail.com'
    or exists (
      select 1 from public.profiles
      where (
        auth_user_id = auth.uid()
        or (
          coalesce(auth.jwt() ->> 'email', '') <> ''
          and lower(email) = lower(auth.jwt() ->> 'email')
        )
      )
      and role <> 'intern'
      and account_status = 'active'
    );
$$;

drop policy if exists prof_self on public.profiles;
create policy prof_self on public.profiles
for select using (auth_user_id = auth.uid() or public.is_admin());

drop policy if exists prof_admin_write on public.profiles;
create policy prof_admin_write on public.profiles
for all using (public.is_admin()) with check (public.is_admin());

drop policy if exists fac_read on public.facilities;
create policy fac_read on public.facilities
for select using (auth.uid() is not null);

drop policy if exists fac_admin on public.facilities;
create policy fac_admin on public.facilities
for all using (public.is_admin()) with check (public.is_admin());

create or replace function public.guard_profile()
returns trigger
language plpgsql
as $$
begin
  if auth.uid() is not null and not public.is_admin() and (
    new.role <> old.role
    or new.account_status <> old.account_status
    or new.intern_id is distinct from old.intern_id
    or new.facility_id is distinct from old.facility_id
  ) then
    raise exception 'not permitted';
  end if;
  return new;
end;
$$;

do $$
declare
  v_user record;
  v_profile_id uuid;
begin
  for v_user in
    select id, email, raw_user_meta_data
    from auth.users
    where lower(email) = 'mrkojo6957@gmail.com'
  loop
    select p.id into v_profile_id
    from public.profiles p
    where p.auth_user_id = v_user.id or lower(p.email) = lower(v_user.email)
    order by (p.auth_user_id = v_user.id) desc
    limit 1;

    if v_profile_id is not null then
      update public.profiles
      set auth_user_id = v_user.id, role = 'system_admin'::app_role, account_status = 'active'
      where id = v_profile_id;
    else
      insert into public.profiles (auth_user_id, email, full_name, role, account_status)
      values (v_user.id, v_user.email, 'System Administrator', 'system_admin'::app_role, 'active');
    end if;
  end loop;
end $$;

insert into public.facilities (name, address, latitude, longitude, geofence_radius, gps_accuracy_threshold, status)
select 'ECG Bortianor Office', 'Bortianor, Ga South Municipal, Accra', 5.5407, -0.3424, 200, 60, 'active'
where not exists (select 1 from public.facilities where name = 'ECG Bortianor Office');

insert into public.facilities (name, address, latitude, longitude, geofence_radius, gps_accuracy_threshold, status)
select 'UENR LT BLOCK', 'University of Energy and Natural Resources, Sunyani', 7.3511897, -2.3416943, 180, 60, 'active'
where not exists (select 1 from public.facilities where name = 'UENR LT BLOCK');

update public.facilities set status = 'active'
where name in ('ECG Bortianor Office', 'UENR LT BLOCK');

create or replace function public.admin_assign_station(
  p_facility_id uuid,
  p_intern_id uuid default null
)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_updated int := 0;
  v_jwt_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
begin
  if not public.is_admin() then
    raise exception 'Administrator privileges required.';
  end if;

  if not exists (
    select 1 from public.facilities where id = p_facility_id and status = 'active'
  ) then
    raise exception 'Selected station is missing or inactive.';
  end if;

  if p_intern_id is not null then
    update public.profiles set facility_id = p_facility_id where id = p_intern_id;
    get diagnostics v_updated = row_count;
  else
    update public.profiles
    set facility_id = p_facility_id
    where account_status <> 'suspended'
      and (
        role = 'intern'
        or auth_user_id = auth.uid()
        or (v_jwt_email <> '' and lower(email) = v_jwt_email)
      );
    get diagnostics v_updated = row_count;
  end if;

  return v_updated;
end;
$$;

grant execute on function public.is_admin() to authenticated;
grant execute on function public.admin_assign_station(uuid, uuid) to authenticated;

create table if not exists public.attendance_settings (
  id text primary key default 'default',
  open_time text not null default '04:00',
  close_time text not null default '08:05',
  updated_by uuid references public.profiles(id),
  updated_at timestamptz not null default now(),
  constraint chk_open_time_hhmm check (open_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  constraint chk_close_time_hhmm check (close_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  constraint chk_close_after_open check (close_time > open_time)
);

insert into public.attendance_settings (id, open_time, close_time)
values ('default', '04:00', '08:05')
on conflict (id) do nothing;

grant select on table public.attendance_settings to anon, authenticated;
grant insert, update on table public.attendance_settings to authenticated;
alter table public.attendance_settings enable row level security;

drop policy if exists att_settings_read on public.attendance_settings;
create policy att_settings_read on public.attendance_settings
for select using (auth.uid() is not null);

drop policy if exists att_settings_admin on public.attendance_settings;
create policy att_settings_admin on public.attendance_settings
for all using (public.is_admin()) with check (public.is_admin());

drop policy if exists att_admin_insert on public.attendance_records;
create policy att_admin_insert on public.attendance_records
for insert with check (public.is_admin());

drop policy if exists att_admin_update on public.attendance_records;
create policy att_admin_update on public.attendance_records
for update using (public.is_admin()) with check (public.is_admin());

drop policy if exists audit_admin_insert on public.attendance_audit_logs;
create policy audit_admin_insert on public.attendance_audit_logs
for insert with check (public.is_admin());

create or replace function public.admin_update_attendance_window(
  p_open_time text,
  p_close_time text
)
returns table (
  open_time text,
  close_time text,
  updated_at timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_admin_id uuid;
  v_open text := trim(coalesce(p_open_time, ''));
  v_close text := trim(coalesce(p_close_time, ''));
begin
  if not public.is_admin() then
    raise exception 'Administrator privileges required to update attendance time.';
  end if;
  if v_open !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' or v_close !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then
    raise exception 'Times must use 24-hour HH:MM format.';
  end if;
  if v_close <= v_open then
    raise exception 'Closing time must be later than opening time.';
  end if;

  select id into v_admin_id from public.profiles where auth_user_id = auth.uid() limit 1;

  insert into public.attendance_settings (id, open_time, close_time, updated_by, updated_at)
  values ('default', v_open, v_close, v_admin_id, now())
  on conflict (id) do update
  set open_time = excluded.open_time, close_time = excluded.close_time, updated_by = excluded.updated_by, updated_at = now();

  return query
  select s.open_time, s.close_time, s.updated_at from public.attendance_settings s where s.id = 'default';
end;
$$;

grant execute on function public.admin_update_attendance_window(text, text) to authenticated;

insert into public.facilities (name, address, latitude, longitude, geofence_radius, gps_accuracy_threshold, status)
select 'UENR Campus (Any Part)', 'Any part within UENR Sunyani main campus environment', 7.3504, -2.3422, 850, 80, 'active'
where not exists (select 1 from public.facilities where name = 'UENR Campus (Any Part)');

create or replace function public.admin_delete_station(
  p_facility_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'Administrator privileges required to delete verification stations.';
  end if;
  if p_facility_id is null then
    raise exception 'Station ID is required.';
  end if;

  update public.profiles set facility_id = null where facility_id = p_facility_id;
  update public.attendance_records set facility_id = null where facility_id = p_facility_id;
  delete from public.facilities where id = p_facility_id;
  return found;
end;
$$;

grant execute on function public.admin_delete_station(uuid) to authenticated;

do $$
declare
  v_user record;
  v_profile_id uuid;
  v_default_facility uuid;
begin
  select id into v_default_facility
  from public.facilities
  where status = 'active'
  order by created_at asc
  limit 1;

  for v_user in
    select id, email, raw_user_meta_data, email_confirmed_at
    from auth.users
    where lower(email) = 'boatengabel3@gmail.com'
  loop
    if v_user.email_confirmed_at is null then
      update auth.users set email_confirmed_at = now() where id = v_user.id;
    end if;

    select p.id into v_profile_id
    from public.profiles p
    where p.auth_user_id = v_user.id or lower(p.email) = 'boatengabel3@gmail.com'
    order by (p.auth_user_id = v_user.id) desc
    limit 1;

    if v_profile_id is not null then
      update public.profiles
      set auth_user_id = v_user.id, account_status = 'active', role = 'intern'::app_role, facility_id = coalesce(facility_id, v_default_facility)
      where id = v_profile_id;
    else
      insert into public.profiles (auth_user_id, email, full_name, role, account_status, facility_id)
      values (
        v_user.id,
        v_user.email,
        coalesce(nullif(trim(coalesce(v_user.raw_user_meta_data ->> 'full_name', '')), ''), 'Abel Boateng'),
        'intern'::app_role,
        'active',
        v_default_facility
      );
    end if;
  end loop;

  update public.profiles
  set account_status = 'active', facility_id = coalesce(facility_id, v_default_facility)
  where lower(email) = 'boatengabel3@gmail.com' and role = 'intern';
end $$;

create or replace function public.admin_set_intern_status(
  p_intern_id uuid,
  p_status text default 'active'
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_status text := lower(trim(coalesce(p_status, 'active')));
begin
  if not public.is_admin() then
    raise exception 'Administrator privileges required.';
  end if;
  if v_status not in ('active', 'pending', 'suspended') then
    raise exception 'Invalid account status.';
  end if;
  update public.profiles set account_status = v_status where id = p_intern_id and role = 'intern';
  if not found then
    raise exception 'Intern profile not found.';
  end if;
  return v_status;
end;
$$;

grant execute on function public.admin_set_intern_status(uuid, text) to authenticated;

drop function if exists public.submit_attendance(text, double precision, double precision, double precision, double precision, text);

create or replace function public.submit_attendance(
  p_status text,
  p_latitude double precision default null,
  p_longitude double precision default null,
  p_accuracy double precision default null,
  p_timestamp_ms double precision default null,
  p_reason text default null,
  p_offline_queued boolean default false
)
returns table (
  attendance_status att_status,
  recorded_at timestamptz,
  attendance_date date
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
  v_status text := lower(trim(coalesce(p_status, '')));
  v_prof record;
  v_fac record;
  v_open_time text := '04:00';
  v_close_time text := '08:05';
  v_win_open_mins int;
  v_win_close_mins int;
  v_now timestamptz := now();
  v_recorded_at timestamptz := now();
  v_utc timestamp;
  v_today date;
  v_now_mins int;
  v_holiday_name text;
  v_now_ms double precision;
  v_dlat double precision;
  v_dlon double precision;
  v_x double precision;
  v_dist double precision;
  v_acc_limit double precision;
  v_rec record;
begin
  if v_uid is null then
    raise exception 'Please sign in again.';
  end if;
  if v_status not in ('present', 'absent') then
    raise exception 'Invalid attendance request.';
  end if;

  select p.id, p.account_status, p.role, p.facility_id, p.internship_start_date, p.internship_end_date
  into v_prof
  from public.profiles p
  where p.auth_user_id = v_uid or (v_email <> '' and lower(p.email) = v_email)
  order by (p.auth_user_id = v_uid) desc
  limit 1;

  if v_prof.id is null then
    raise exception 'Your profile was not found. Please sign out and sign in again.';
  end if;
  if v_prof.account_status <> 'active' then
    raise exception 'Your account is not active yet. Ask your administrator to verify your account.';
  end if;
  if v_prof.role <> 'intern' then
    raise exception 'Only intern accounts can submit daily intern attendance.';
  end if;

  v_now_ms := extract(epoch from v_now) * 1000.0;
  if coalesce(p_offline_queued, false) and p_timestamp_ms is not null then
    if p_timestamp_ms > (v_now_ms + 120000.0) or (v_now_ms - p_timestamp_ms) > 86400000.0 then
      raise exception 'Offline capture timestamp is out of range. Please submit again.';
    end if;
    v_recorded_at := to_timestamp(p_timestamp_ms / 1000.0);
  else
    v_recorded_at := v_now;
  end if;

  v_utc := (v_recorded_at at time zone 'UTC');
  v_today := v_utc::date;
  v_now_mins := extract(hour from v_utc)::int * 60 + extract(minute from v_utc)::int;

  select s.open_time, s.close_time into v_open_time, v_close_time
  from public.attendance_settings s where s.id = 'default' limit 1;

  if v_open_time is null or v_open_time !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then v_open_time := '04:00'; end if;
  if v_close_time is null or v_close_time !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' or v_close_time <= v_open_time then v_close_time := '08:05'; end if;

  v_win_open_mins := split_part(v_open_time, ':', 1)::int * 60 + split_part(v_open_time, ':', 2)::int;
  v_win_close_mins := split_part(v_close_time, ':', 1)::int * 60 + split_part(v_close_time, ':', 2)::int;

  if (v_prof.internship_start_date is not null and v_prof.internship_start_date > v_today)
     or (v_prof.internship_end_date is not null and v_prof.internship_end_date < v_today) then
    raise exception 'Your internship is not active today.';
  end if;
  if v_now_mins < v_win_open_mins or v_now_mins >= v_win_close_mins then
    raise exception 'Attendance is open from % to % GMT only.', v_open_time, v_close_time;
  end if;

  select h.name into v_holiday_name from public.holidays h
  where h.holiday_date = v_today and h.attendance_required = false limit 1;
  if v_holiday_name is not null then
    raise exception 'Today is %. Attendance is not required.', v_holiday_name;
  end if;

  if v_status = 'absent' then
    insert into public.attendance_records (intern_id, facility_id, attendance_date, attendance_status, recorded_at, gps_verified, absence_reason)
    values (v_prof.id, v_prof.facility_id, v_today, 'absent'::att_status, v_recorded_at, false, nullif(left(trim(coalesce(p_reason, '')), 200), ''))
    returning public.attendance_records.attendance_status, public.attendance_records.recorded_at, public.attendance_records.attendance_date
    into v_rec;
  else
    if p_latitude is null or p_longitude is null or p_accuracy is null or p_timestamp_ms is null
       or abs(p_latitude) > 90 or abs(p_longitude) > 180 or p_accuracy <= 0 then
      raise exception 'Your location could not be read. Please try again.';
    end if;
    if not coalesce(p_offline_queued, false) and abs(v_now_ms - p_timestamp_ms) > 120000.0 then
      raise exception 'Location reading is stale. Please try again.';
    end if;

    select f.* into v_fac from public.facilities f where f.id = v_prof.facility_id and f.status = 'active' limit 1;
    if v_fac.id is null then
      raise exception 'No active facility assigned. Contact your administrator.';
    end if;

    v_acc_limit := greatest(coalesce(v_fac.gps_accuracy_threshold, 60), 150);
    if p_accuracy > v_acc_limit then
      raise exception 'Your location could not be verified accurately. Please move to an area with a clearer GPS signal and try again.';
    end if;

    v_dlat := radians(v_fac.latitude - p_latitude);
    v_dlon := radians(v_fac.longitude - p_longitude);
    v_x := power(sin(v_dlat / 2.0), 2) + cos(radians(p_latitude)) * cos(radians(v_fac.latitude)) * power(sin(v_dlon / 2.0), 2);
    v_dist := 2.0 * 6371000.0 * asin(least(1.0, sqrt(greatest(0.0, v_x))));

    if v_dist > v_fac.geofence_radius then
      raise exception 'You are outside the approved ECG attendance location (%m away from %). Please move closer and try again.', round(v_dist), v_fac.name;
    end if;

    insert into public.attendance_records (intern_id, facility_id, attendance_date, attendance_status, recorded_at, gps_verified, gps_accuracy, distance_from_facility)
    values (v_prof.id, v_prof.facility_id, v_today, 'present'::att_status, v_recorded_at, true, p_accuracy, round(v_dist))
    returning public.attendance_records.attendance_status, public.attendance_records.recorded_at, public.attendance_records.attendance_date
    into v_rec;
  end if;

  return query select v_rec.attendance_status, v_rec.recorded_at, v_rec.attendance_date;
exception
  when unique_violation then
    raise exception 'Attendance already recorded for today.';
end;
$$;

grant execute on function public.submit_attendance(text, double precision, double precision, double precision, double precision, text, boolean) to authenticated;

create or replace function public.send_holiday_wishes_for_date(
  p_date date default (now() at time zone 'UTC')::date
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_today date := (now() at time zone 'UTC')::date;
  v_target date := coalesce(p_date, v_today);
  v_total integer := 0;
  v_step integer := 0;
  h record;
  v_title text;
  v_msg text;
begin
  if auth.uid() is not null and v_target <> v_today and not public.is_admin() then
    raise exception 'Administrator privileges required to dispatch alerts for other dates.';
  end if;

  for h in
    select id, name, attendance_required, notification_message
    from public.holidays
    where holiday_date = v_target
  loop
    v_title := 'Happy ' || h.name || '!';
    v_msg := nullif(trim(coalesce(h.notification_message, '')), '');

    if v_msg is null then
      if not coalesce(h.attendance_required, false) then
        v_msg := 'Wishing all ECG interns a joyful, safe, and restful ' || h.name || '. Attendance is exempt today—enjoy your holiday!';
      else
        v_msg := 'Happy ' || h.name || ' from Electricity Company of Ghana! Wishing all interns a wonderful celebration. Please remember to mark your attendance on schedule.';
      end if;
    end if;

    insert into public.notifications (intern_id, title, message, notification_type, scheduled_at, sent_at, delivery_status, dedupe_key)
    select p.id, v_title, v_msg, 'holiday', now(), now(), 'in_app', 'hol:' || h.id::text || ':day'
    from public.profiles p
    left join public.notification_preferences np on np.intern_id = p.id
    where p.role = 'intern' and p.account_status = 'active' and coalesce(np.holiday_notifications_enabled, true) = true
    on conflict (intern_id, dedupe_key) do nothing;

    get diagnostics v_step = row_count;
    v_total := v_total + v_step;
  end loop;

  return v_total;
end;
$$;

create or replace function public.sync_today_holiday_alerts()
returns table (holiday_id uuid, holiday_name text, attendance_required boolean, message text, sent_count integer)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_today date := (now() at time zone 'UTC')::date;
  v_sent integer := 0;
begin
  if auth.uid() is null then raise exception 'Authentication required.'; end if;
  v_sent := public.send_holiday_wishes_for_date(v_today);
  return query
  select h.id, h.name, h.attendance_required,
    coalesce(nullif(trim(coalesce(h.notification_message, '')), ''),
      case when not coalesce(h.attendance_required, false) then
        'Wishing all ECG interns a joyful, safe, and restful ' || h.name || '. Attendance is exempt today—enjoy your holiday!'
      else
        'Happy ' || h.name || ' from Electricity Company of Ghana! Wishing all interns a wonderful celebration. Please remember to mark your attendance on schedule.'
      end
    ) as message,
    v_sent
  from public.holidays h where h.holiday_date = v_today order by h.name;
end;
$$;

create or replace function public.trg_fn_holiday_auto_wish()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.holiday_date = (now() at time zone 'UTC')::date then
    perform public.send_holiday_wishes_for_date(new.holiday_date);
  end if;
  return new;
end;
$$;

drop trigger if exists trg_holiday_auto_wish on public.holidays;
create trigger trg_holiday_auto_wish
after insert or update of holiday_date, name, notification_message, attendance_required
on public.holidays
for each row execute function public.trg_fn_holiday_auto_wish();

grant execute on function public.send_holiday_wishes_for_date(date) to authenticated;
grant execute on function public.sync_today_holiday_alerts() to authenticated;

notify pgrst, 'reload schema';`;

const APPROVED_STATION_SEEDS = [
  {
    previewId: "fac-bortianor",
    name: "ECG Bortianor Office",
    address: "Bortianor, Ga South Municipal, Accra",
    latitude: 5.5407,
    longitude: -0.3424,
    geofence_radius: 200,
    gps_accuracy_threshold: 60,
    status: "active",
  },
  {
    previewId: "fac-uenr-lt",
    name: "UENR LT BLOCK",
    address: "University of Energy and Natural Resources, Sunyani",
    latitude: 7.3511897,
    longitude: -2.3416943,
    geofence_radius: 180,
    gps_accuracy_threshold: 60,
    status: "active",
  },
  {
    previewId: "fac-uenr-campus",
    name: "UENR Campus (Any Part)",
    address: "Any part within UENR Sunyani main campus environment",
    latitude: 7.3504,
    longitude: -2.3422,
    geofence_radius: 850,
    gps_accuracy_threshold: 80,
    status: "active",
  },
];

const PREVIEW_FACILITIES: Facility[] = APPROVED_STATION_SEEDS.map((s) => ({
  id: s.previewId,
  name: s.name,
  address: s.address,
  geofence_radius: s.geofence_radius,
  status: s.status,
}));

const fmtTime = (s: string) =>
  new Date(s).toLocaleTimeString("en-GB", {
    timeZone: "Africa/Accra",
    hour: "2-digit",
    minute: "2-digit",
  }) + " GMT";

function sanitizeCsvCell(value: unknown): string {
  const raw = String(value ?? "");
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function AdminDashboard({
  adminProfileId,
  previewMode = false,
  dbAdminSynced = true,
  previewFacilityId,
  onPreviewFacilityChange,
  onRefreshProfile,
  onToast,
}: {
  adminProfileId: string;
  previewMode?: boolean;
  dbAdminSynced?: boolean;
  previewFacilityId?: string | null;
  onPreviewFacilityChange?: (facilityId: string) => void;
  onRefreshProfile?: () => Promise<void>;
  onToast: (kind: "success" | "error" | "info", text: string) => void;
}) {
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const todayIso = useMemo(() => new Date().toISOString().slice(0, 10), []);
  const [rows, setRows] = useState<AttendanceRecord[]>([]);
  const [totalInterns, setTotalInterns] = useState(0);
  const [facilities, setFacilities] = useState<Facility[]>(
    previewMode ? PREVIEW_FACILITIES : []
  );
  const [interns, setInterns] = useState<InternRosterItem[]>(() =>
    previewMode
      ? [
          {
            id: "preview-intern-1",
            full_name: "Preview User",
            intern_id: "ECG-PREVIEW",
            email: "intern@ecggh.com",
            facility_id: previewFacilityId ?? "fac-bortianor",
            account_status: "active",
          },
        ]
      : []
  );
  const [bulkFacilityId, setBulkFacilityId] = useState<string>(
    previewMode ? (previewFacilityId ?? "fac-bortianor") : ""
  );
  const [bulkAssignBusy, setBulkAssignBusy] = useState(false);
  const [savingInternId, setSavingInternId] = useState<string | null>(null);
  const [seedBusy, setSeedBusy] = useState(false);
  const [recheckBusy, setRecheckBusy] = useState(false);
  const [stationError, setStationError] = useState<string | null>(null);

  const [loading, setLoading] = useState(!previewMode);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<
    "all" | "present" | "late" | "absent" | "excused"
  >("all");
  const [exportBusy, setExportBusy] = useState(false);

  // Track chart animation once per data-date retrieval (never re-animates on search typing)
  const [chartBatchKey, setChartBatchKey] = useState(0);

  // Correction modal state
  const [editingRow, setEditingRow] = useState<AttendanceRecord | null>(null);
  const [editStatus, setEditStatus] = useState("excused");
  const [editTime, setEditTime] = useState("07:30");
  const [editReason, setEditReason] = useState("");
  const [editBusy, setEditBusy] = useState(false);

  // Manual attendance time entry / adjustment modal state
  const [manualOpen, setManualOpen] = useState(false);
  const [manualInternId, setManualInternId] = useState("");
  const [manualStatus, setManualStatus] = useState("present");
  const [manualTime, setManualTime] = useState("07:30");
  const [manualReason, setManualReason] = useState("Admin attendance entry");
  const [manualBusy, setManualBusy] = useState(false);

  // Attendance window schedule state (GMT)
  const initialWindow = useMemo(() => loadCachedAttendanceWindow(), []);
  const [savedWindow, setSavedWindow] = useState(initialWindow);
  const [openTimeInput, setOpenTimeInput] = useState(initialWindow.openTime);
  const [closeTimeInput, setCloseTimeInput] = useState(initialWindow.closeTime);
  const [windowBusy, setWindowBusy] = useState(false);

  // Add holiday modal state
  const [holidayModalOpen, setHolidayModalOpen] = useState(false);
  const [holidayName, setHolidayName] = useState("");
  const [holidayDate, setHolidayDate] = useState(date);
  const [holidayReq, setHolidayReq] = useState(false);
  const [holidayMessage, setHolidayMessage] = useState("");
  const [holidayBusy, setHolidayBusy] = useState(false);
  const [dateHolidays, setDateHolidays] = useState<Holiday[]>([]);
  const [holidayWishBusy, setHolidayWishBusy] = useState(false);

  // Add station modal state
  const [stationModalOpen, setStationModalOpen] = useState(false);
  const [stationName, setStationName] = useState("");
  const [stationAddress, setStationAddress] = useState("");
  const [stationLat, setStationLat] = useState("5.5407");
  const [stationLng, setStationLng] = useState("-0.3424");
  const [stationRadius, setStationRadius] = useState("200");
  const [stationBusy, setStationBusy] = useState(false);

  // Delete station confirmation state
  const [deletingStation, setDeletingStation] = useState<Facility | null>(null);
  const [deleteStationBusy, setDeleteStationBusy] = useState(false);

  const fetchDay = useCallback(async () => {
    if (!sb) {
      setRows([]);
      setFacilities(PREVIEW_FACILITIES);
      setTotalInterns(1);
      setBulkFacilityId((prev) => prev || previewFacilityId || "fac-bortianor");
      setLoading(false);
      return;
    }

    setLoading(true);
    setStationError(null);
    const [recordsRes, internsRes, facRes, holRes] = await Promise.all([
      sb
        .from("attendance_records")
        .select(
          "id,intern_id,facility_id,attendance_date,attendance_status,recorded_at,gps_verified,administrative_notes,profiles(intern_id,full_name)"
        )
        .eq("attendance_date", date),
      sb
        .from("profiles")
        .select("id,full_name,intern_id,email,facility_id,account_status")
        .eq("role", "intern")
        .order("full_name"),
      sb
        .from("facilities")
        .select("id,name,address,geofence_radius,status")
        .eq("status", "active")
        .order("name"),
      sb
        .from("holidays")
        .select(
          "id,holiday_date,name,description,holiday_type,is_confirmed,attendance_required,notification_message"
        )
        .eq("holiday_date", date)
        .order("name"),
    ]);

    const allInterns = (internsRes.data as InternRosterItem[] | null) ?? [];
    const internList = allInterns.filter((i) => i.account_status !== "suspended");
    const facList = (facRes.data as Facility[] | null) ?? [];

    if (facRes.error) {
      setStationError(
        `Unable to load stations: ${facRes.error.message}. Click Copy Setup SQL, run it in your Supabase SQL Editor, then click Re-check Database.`
      );
    } else if (internsRes.error) {
      setStationError(
        `Unable to load intern roster: ${internsRes.error.message}. Click Copy Setup SQL, run it in your Supabase SQL Editor, then click Re-check Database.`
      );
    }

    setRows((recordsRes.data as unknown as AttendanceRecord[] | null) ?? []);
    setInterns(internList);
    setTotalInterns(internList.length);
    setFacilities(facList);
    setDateHolidays((holRes.data as Holiday[] | null) ?? []);
    if (facList.length > 0) {
      setBulkFacilityId((prev) => {
        if (facList.some((f) => f.id === prev)) return prev;
        if (previewFacilityId && facList.some((f) => f.id === previewFacilityId)) {
          return previewFacilityId;
        }
        return facList[0].id;
      });
    } else {
      setBulkFacilityId("");
    }
    const winCfg = await fetchAttendanceWindow(sb);
    setSavedWindow(winCfg);
    setOpenTimeInput(winCfg.openTime);
    setCloseTimeInput(winCfg.closeTime);
    setLoading(false);
    setChartBatchKey((k) => k + 1);
  }, [date, previewFacilityId]);

  useEffect(() => {
    void fetchDay();
  }, [fetchDay]);

  const handleRecheckDatabase = async () => {
    if (recheckBusy) return;
    setRecheckBusy(true);
    if (onRefreshProfile) {
      await onRefreshProfile();
    }
    await fetchDay();
    setRecheckBusy(false);
    onToast("info", "Database permissions and station list refreshed.");
  };

  const countByStatus = useCallback(
    (s: string) => rows.filter((r) => r.attendance_status === s).length,
    [rows]
  );

  const presentCount = countByStatus("present");
  const lateCount = countByStatus("late");
  const absentCount = countByStatus("absent");
  const notRecordedCount = Math.max(totalInterns - rows.length, 0);
  const attendancePct = totalInterns
    ? Math.round(((presentCount + lateCount) / totalInterns) * 100)
    : 0;

  const internsById = useMemo(
    () => new Map(interns.map((item) => [item.id, item])),
    [interns]
  );

  const facilitiesById = useMemo(
    () => new Map(facilities.map((fac) => [fac.id, fac])),
    [facilities]
  );

  const getRecordName = useCallback(
    (r: AttendanceRecord) => {
      const joined = r.profiles?.full_name?.trim();
      if (joined) return joined;
      if (r.intern_id) {
        const match = internsById.get(r.intern_id);
        if (match?.full_name?.trim()) return match.full_name.trim();
        if (match?.email) return match.email;
      }
      return "Intern";
    },
    [internsById]
  );

  const getRecordInternId = useCallback(
    (r: AttendanceRecord) => {
      const joined = r.profiles?.intern_id?.trim();
      if (joined) return joined;
      if (r.intern_id) {
        const match = internsById.get(r.intern_id);
        if (match?.intern_id?.trim()) return match.intern_id.trim();
      }
      return "—";
    },
    [internsById]
  );

  const getRecordStation = useCallback(
    (r: AttendanceRecord) => {
      if (r.facility_id) {
        const fac = facilitiesById.get(r.facility_id);
        if (fac?.name) return fac.name;
      }
      if (r.intern_id) {
        const intern = internsById.get(r.intern_id);
        if (intern?.facility_id) {
          const fac = facilitiesById.get(intern.facility_id);
          if (fac?.name) return fac.name;
        }
      }
      return null;
    },
    [facilitiesById, internsById]
  );

  const presentRows = useMemo(
    () =>
      rows
        .filter((r) => r.attendance_status === "present")
        .sort((a, b) => getRecordName(a).localeCompare(getRecordName(b))),
    [getRecordName, rows]
  );

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (statusFilter !== "all" && r.attendance_status !== statusFilter) {
        return false;
      }
      if (!q) return true;
      return `${getRecordName(r)} ${getRecordInternId(r)}`
        .toLowerCase()
        .includes(q);
    });
  }, [getRecordInternId, getRecordName, rows, search, statusFilter]);

  const selectedBulkFacility = useMemo(
    () => facilities.find((f) => f.id === bulkFacilityId) ?? null,
    [facilities, bulkFacilityId]
  );

  const missingApprovedStations = useMemo(
    () =>
      APPROVED_STATION_SEEDS.filter(
        (seed) =>
          !facilities.some(
            (f) => f.name.trim().toLowerCase() === seed.name.toLowerCase()
          )
      ),
    [facilities]
  );

  const handleLoadApprovedStations = async () => {
    if (seedBusy) return;
    if (previewMode || !sb) {
      setFacilities(PREVIEW_FACILITIES);
      setBulkFacilityId((prev) => prev || PREVIEW_FACILITIES[0].id);
      onToast("success", "Approved ECG stations loaded.");
      return;
    }

    setSeedBusy(true);
    setStationError(null);

    let firstNewId: string | null = null;
    for (const seed of missingApprovedStations) {
      const { data: existing } = await sb
        .from("facilities")
        .select("id")
        .eq("name", seed.name)
        .maybeSingle();

      if (existing?.id) {
        const { error: reactivateErr } = await sb
          .from("facilities")
          .update({
            status: "active",
            address: seed.address,
            latitude: seed.latitude,
            longitude: seed.longitude,
            geofence_radius: seed.geofence_radius,
            gps_accuracy_threshold: seed.gps_accuracy_threshold,
          })
          .eq("id", existing.id)
          .select("id");
        if (reactivateErr) {
          setSeedBusy(false);
          setStationError(reactivateErr.message);
          onToast("error", `Station permission error: ${reactivateErr.message}`);
          return;
        }
        firstNewId ??= existing.id as string;
      } else {
        const { data: inserted, error: insertErr } = await sb
          .from("facilities")
          .insert({
            name: seed.name,
            address: seed.address,
            latitude: seed.latitude,
            longitude: seed.longitude,
            geofence_radius: seed.geofence_radius,
            gps_accuracy_threshold: seed.gps_accuracy_threshold,
            status: "active",
          })
          .select("id")
          .maybeSingle();
        if (insertErr) {
          setSeedBusy(false);
          setStationError(
            `${insertErr.message}. Copy and run the Setup SQL in Supabase SQL Editor if RLS blocks facility inserts.`
          );
          onToast("error", `Could not add station: ${insertErr.message}`);
          return;
        }
        if (inserted?.id) {
          firstNewId ??= inserted.id as string;
        }
      }
    }

    await fetchDay();
    if (firstNewId) {
      setBulkFacilityId(firstNewId);
    }
    setSeedBusy(false);
    onToast("success", "Approved GPS verification stations are ready.");
  };

  const handleAddStation = async () => {
    if (stationBusy) return;
    const name = stationName.trim();
    const address = stationAddress.trim();
    const lat = Number(stationLat);
    const lng = Number(stationLng);
    const radius = Number(stationRadius);

    if (!name) {
      onToast("error", "Enter a station or building name.");
      return;
    }
    if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
      onToast("error", "Enter a valid latitude between -90 and 90.");
      return;
    }
    if (!Number.isFinite(lng) || lng < -180 || lng > 180) {
      onToast("error", "Enter a valid longitude between -180 and 180.");
      return;
    }
    if (!Number.isFinite(radius) || radius < 20) {
      onToast("error", "Enter a geofence radius of at least 20 meters.");
      return;
    }

    if (previewMode || !sb) {
      const nextId = `fac-${Date.now()}`;
      const newFac: Facility = {
        id: nextId,
        name,
        address: address || null,
        geofence_radius: Math.round(radius),
        status: "active",
      };
      setFacilities((prev) => [...prev, newFac]);
      setBulkFacilityId(nextId);
      setStationModalOpen(false);
      setStationName("");
      setStationAddress("");
      onToast("success", `Station "${name}" added.`);
      return;
    }

    setStationBusy(true);
    setStationError(null);
    const { data, error } = await sb
      .from("facilities")
      .insert({
        name,
        address: address || null,
        latitude: lat,
        longitude: lng,
        geofence_radius: Math.round(radius),
        gps_accuracy_threshold: 60,
        status: "active",
      })
      .select("id")
      .maybeSingle();
    setStationBusy(false);

    if (error || !data?.id) {
      const msg = error?.message ?? "Station insert blocked by database policy.";
      setStationError(msg);
      onToast("error", `Unable to add station: ${msg}`);
      return;
    }

    setStationModalOpen(false);
    setStationName("");
    setStationAddress("");
    await fetchDay();
    setBulkFacilityId(data.id as string);
    onToast("success", `Station "${name}" added for GPS verification.`);
  };

  const handleDeleteStation = async () => {
    if (!deletingStation || deleteStationBusy) return;
    const target = deletingStation;

    if (previewMode || !sb) {
      const remaining = facilities.filter((f) => f.id !== target.id);
      setFacilities(remaining);
      setInterns((prev) =>
        prev.map((item) =>
          item.facility_id === target.id ? { ...item, facility_id: null } : item
        )
      );
      setBulkFacilityId((prev) =>
        prev === target.id ? (remaining[0]?.id ?? "") : prev
      );
      if (previewFacilityId === target.id) {
        onPreviewFacilityChange?.(remaining[0]?.id ?? "");
      }
      setDeletingStation(null);
      onToast("success", `Deleted station "${target.name}".`);
      return;
    }

    setDeleteStationBusy(true);
    setStationError(null);

    const { error: rpcErr } = await sb.rpc("admin_delete_station", {
      p_facility_id: target.id,
    });

    if (rpcErr) {
      // Unassign interns first, then attempt hard delete or safe deactivation
      await sb
        .from("profiles")
        .update({ facility_id: null })
        .eq("facility_id", target.id);

      const { error: delErr } = await sb
        .from("facilities")
        .delete()
        .eq("id", target.id);

      if (delErr) {
        const { error: deactivateErr } = await sb
          .from("facilities")
          .update({ status: "inactive" })
          .eq("id", target.id);

        if (deactivateErr) {
          setDeleteStationBusy(false);
          const msg =
            deactivateErr.message ||
            delErr.message ||
            rpcErr.message ||
            "Run the Setup SQL in Supabase SQL Editor to enable deleting stations.";
          setStationError(msg);
          onToast("error", `Unable to delete station: ${msg}`);
          return;
        }
      }
    }

    setDeleteStationBusy(false);
    setDeletingStation(null);
    if (onRefreshProfile) {
      await onRefreshProfile();
    }
    await fetchDay();
    onToast("success", `Removed station "${target.name}".`);
  };

  const handleAssignAllInterns = async () => {
    if (!bulkFacilityId || bulkAssignBusy) return;
    const chosen = facilities.find((f) => f.id === bulkFacilityId);
    if (!chosen) {
      onToast("error", "Select a valid verification station first.");
      return;
    }

    if (previewMode || !sb) {
      setInterns((prev) =>
        prev.map((item) => ({ ...item, facility_id: bulkFacilityId }))
      );
      onPreviewFacilityChange?.(bulkFacilityId);
      onToast(
        "success",
        `Verification station set to ${chosen.name} for all interns.`
      );
      return;
    }

    setBulkAssignBusy(true);
    setStationError(null);

    // 1. Try atomic RPC first
    const { data: rpcCount, error: rpcError } = await sb.rpc(
      "admin_assign_station",
      {
        p_facility_id: bulkFacilityId,
        p_intern_id: null,
      }
    );

    if (rpcError || (typeof rpcCount === "number" && rpcCount === 0)) {
      // 2. Direct update fallback using both auth_user_id and role='intern'
      const { data: userData } = await sb.auth.getUser();
      const authUid = userData.user?.id ?? null;

      const [internUpdate, selfUpdate] = await Promise.all([
        sb
          .from("profiles")
          .update({ facility_id: bulkFacilityId })
          .eq("role", "intern")
          .neq("account_status", "suspended")
          .select("id,facility_id"),
        authUid
          ? sb
              .from("profiles")
              .update({ facility_id: bulkFacilityId })
              .eq("auth_user_id", authUid)
              .select("id,facility_id")
          : Promise.resolve({ data: null, error: null }),
      ]);

      const err = internUpdate.error ?? selfUpdate.error;
      const updatedRows =
        (internUpdate.data?.length ?? 0) + (selfUpdate.data?.length ?? 0);

      if (err || updatedRows === 0) {
        setBulkAssignBusy(false);
        const detail =
          err?.message ??
          rpcError?.message ??
          "Supabase blocked the update (0 rows updated). Copy and run the updated Setup SQL in Supabase SQL Editor, then click Re-check Database.";
        setStationError(detail);
        onToast("error", detail);
        return;
      }
    }

    // 3. Verify directly from Supabase instead of trusting optimistic state
    const verifyRes = await sb
      .from("profiles")
      .select("id,full_name,intern_id,email,facility_id,account_status")
      .eq("role", "intern")
      .order("full_name");

    if (onRefreshProfile) {
      await onRefreshProfile();
    } else {
      onPreviewFacilityChange?.(bulkFacilityId);
    }

    if (verifyRes.data) {
      const verifiedList = (verifyRes.data as InternRosterItem[]).filter(
        (i) => i.account_status !== "suspended"
      );
      setInterns(verifiedList);
      setTotalInterns(verifiedList.length);

      const unupdated = verifiedList.filter(
        (i) => i.facility_id !== bulkFacilityId
      );
      if (unupdated.length > 0) {
        setBulkAssignBusy(false);
        const detail =
          "Database permissions prevented saving facility_id for one or more interns. Copy the Setup SQL below and run it in your Supabase SQL Editor.";
        setStationError(detail);
        onToast("error", detail);
        return;
      }
    } else {
      setInterns((prev) =>
        prev.map((item) => ({ ...item, facility_id: bulkFacilityId }))
      );
    }

    setBulkAssignBusy(false);
    onToast("success", `Verification station assigned: ${chosen.name}.`);
  };

  const handleAssignInternBuilding = async (
    internProfileId: string,
    facilityId: string
  ) => {
    if (!facilityId || savingInternId) return;
    const chosen = facilities.find((f) => f.id === facilityId);
    if (!chosen) {
      onToast("error", "Select a valid verification station.");
      return;
    }

    if (previewMode || !sb) {
      setInterns((prev) =>
        prev.map((item) =>
          item.id === internProfileId ? { ...item, facility_id: facilityId } : item
        )
      );
      onPreviewFacilityChange?.(facilityId);
      onToast("success", `Updated verification station to ${chosen.name}.`);
      return;
    }

    setSavingInternId(internProfileId);
    setStationError(null);

    const { data: rpcCount, error: rpcError } = await sb.rpc(
      "admin_assign_station",
      {
        p_facility_id: facilityId,
        p_intern_id: internProfileId,
      }
    );

    if (rpcError || (typeof rpcCount === "number" && rpcCount === 0)) {
      const { data: updatedRows, error } = await sb
        .from("profiles")
        .update({ facility_id: facilityId })
        .eq("id", internProfileId)
        .select("id,facility_id");

      const persisted = updatedRows?.[0]?.facility_id === facilityId;
      if (error || !persisted) {
        setSavingInternId(null);
        const detail =
          error?.message ??
          rpcError?.message ??
          "Database permission blocked this assignment. Copy and run the Setup SQL in Supabase SQL Editor.";
        setStationError(detail);
        onToast("error", detail);
        return;
      }
    }

    // Confirm saved value from database
    const { data: checkRow } = await sb
      .from("profiles")
      .select("id,facility_id")
      .eq("id", internProfileId)
      .maybeSingle();

    setSavingInternId(null);

    if (checkRow && checkRow.facility_id !== facilityId) {
      const detail =
        "Station assignment did not persist in Supabase. Copy and run the updated Setup SQL in Supabase SQL Editor.";
      setStationError(detail);
      onToast("error", detail);
      return;
    }

    setInterns((prev) =>
      prev.map((item) =>
        item.id === internProfileId ? { ...item, facility_id: facilityId } : item
      )
    );
    if (internProfileId === adminProfileId) {
      onPreviewFacilityChange?.(facilityId);
    }
    onToast("success", `Assigned ${chosen.name} for GPS verification.`);
  };

  const handleVerifyInternAccount = async (internProfileId: string) => {
    if (savingInternId) return;

    if (previewMode || !sb) {
      setInterns((prev) =>
        prev.map((item) =>
          item.id === internProfileId
            ? { ...item, account_status: "active" }
            : item
        )
      );
      onToast("success", "Intern account verified for attendance.");
      return;
    }

    setSavingInternId(internProfileId);
    const { error: rpcErr } = await sb.rpc("admin_set_intern_status", {
      p_intern_id: internProfileId,
      p_status: "active",
    });

    if (rpcErr) {
      const { error: updErr } = await sb
        .from("profiles")
        .update({ account_status: "active" })
        .eq("id", internProfileId);

      if (updErr) {
        setSavingInternId(null);
        onToast("error", `Unable to verify intern: ${updErr.message}`);
        return;
      }
    }

    setSavingInternId(null);
    setInterns((prev) =>
      prev.map((item) =>
        item.id === internProfileId
          ? { ...item, account_status: "active" }
          : item
      )
    );
    onToast("success", "Intern account verified for GPS attendance.");
  };

  const handleExportCsv = async () => {
    if (exportBusy) return;
    setExportBusy(true);

    const lines = [
      ["Intern ID", "Name", "Date", "Status", "Recorded", "GPS verified"],
      ...rows.map((r) => [
        getRecordInternId(r),
        getRecordName(r),
        r.attendance_date,
        r.attendance_status,
        r.recorded_at,
        r.gps_verified,
      ]),
    ];

    const blob = new Blob(
      [lines.map((line) => line.map((c) => sanitizeCsvCell(c)).join(",")).join("\n")],
      { type: "text/csv;charset=utf-8" }
    );
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `attendance-${date}.csv`;
    link.click();
    URL.revokeObjectURL(url);

    if (sb) {
      await sb.from("report_exports").insert({
        administrator_id: adminProfileId,
        report_type: "daily",
        date_range_start: date,
        date_range_end: date,
        export_format: "csv",
      });
    }

    setExportBusy(false);
    onToast("success", `Attendance report exported for ${date}.`);
  };

  const handleSaveAttendanceWindow = async (
    nextOpen = openTimeInput,
    nextClose = closeTimeInput
  ) => {
    if (windowBusy) return;
    if (!isValidHhmm(nextOpen) || !isValidHhmm(nextClose)) {
      onToast("error", "Enter valid 24-hour times (HH:MM).");
      return;
    }
    if (nextClose <= nextOpen) {
      onToast("error", "Closing time must be later than opening time.");
      return;
    }

    if (previewMode || !sb) {
      const updated = {
        openTime: nextOpen,
        closeTime: nextClose,
        updatedAt: new Date().toISOString(),
      };
      saveCachedAttendanceWindow(updated);
      setSavedWindow(updated);
      setOpenTimeInput(nextOpen);
      setCloseTimeInput(nextClose);
      onToast(
        "success",
        `Daily attendance window updated to ${formatWindowRange(updated)}.`
      );
      return;
    }

    setWindowBusy(true);
    const { data: rpcData, error: rpcErr } = await sb.rpc(
      "admin_update_attendance_window",
      {
        p_open_time: nextOpen,
        p_close_time: nextClose,
      }
    );

    if (rpcErr) {
      const { error: upsertErr } = await sb
        .from("attendance_settings")
        .upsert(
          {
            id: "default",
            open_time: nextOpen,
            close_time: nextClose,
            updated_by: adminProfileId,
            updated_at: new Date().toISOString(),
          },
          { onConflict: "id" }
        );
      if (upsertErr) {
        setWindowBusy(false);
        const msg =
          upsertErr.message ||
          rpcErr.message ||
          "Run the Setup SQL in Supabase SQL Editor to enable Attendance Time settings.";
        setStationError(msg);
        onToast("error", `Could not update attendance time: ${msg}`);
        return;
      }
    }

    const row = Array.isArray(rpcData) ? rpcData[0] : rpcData;
    const confirmed = {
      openTime: (row as { open_time?: string } | null)?.open_time ?? nextOpen,
      closeTime: (row as { close_time?: string } | null)?.close_time ?? nextClose,
      updatedAt:
        (row as { updated_at?: string } | null)?.updated_at ??
        new Date().toISOString(),
    };
    saveCachedAttendanceWindow(confirmed);
    setSavedWindow(confirmed);
    setOpenTimeInput(confirmed.openTime);
    setCloseTimeInput(confirmed.closeTime);
    setWindowBusy(false);
    onToast(
      "success",
      `Daily attendance window updated to ${formatWindowRange(confirmed)}.`
    );
  };

  const handleSaveCorrection = async () => {
    if (!editingRow || editBusy) return;
    if (!editReason.trim()) {
      onToast("error", "Provide an audit reason for this correction.");
      return;
    }
    if (!isValidHhmm(editTime)) {
      onToast("error", "Enter a valid recorded time (HH:MM).");
      return;
    }

    const nextRecordedAt = `${editingRow.attendance_date}T${editTime}:00.000Z`;

    if (previewMode || !sb || !editingRow.id) {
      setRows((prev) =>
        prev.map((row) =>
          row === editingRow
            ? {
                ...row,
                attendance_status: editStatus,
                recorded_at: nextRecordedAt,
                administrative_notes: editReason.trim(),
              }
            : row
        )
      );
      setEditingRow(null);
      setEditReason("");
      onToast("success", "Attendance status & time updated.");
      return;
    }

    setEditBusy(true);
    const { error } = await sb
      .from("attendance_records")
      .update({
        attendance_status: editStatus,
        recorded_at: nextRecordedAt,
        administrative_notes: editReason.trim(),
      })
      .eq("id", editingRow.id);

    if (!error) {
      await sb.from("attendance_audit_logs").insert({
        attendance_record_id: editingRow.id,
        administrator_id: adminProfileId,
        action: "status_time_correction",
        previous_value: {
          attendance_status: editingRow.attendance_status,
          recorded_at: editingRow.recorded_at,
        },
        new_value: {
          attendance_status: editStatus,
          recorded_at: nextRecordedAt,
        },
        reason: editReason.trim(),
      });
    }

    setEditBusy(false);
    if (error) {
      onToast("error", `Unable to update attendance record: ${error.message}`);
      return;
    }

    setEditingRow(null);
    setEditReason("");
    await fetchDay();
    onToast("success", "Attendance correction saved.");
  };

  const handleSaveManualEntry = async () => {
    if (manualBusy) return;
    if (!manualInternId) {
      onToast("error", "Select an intern.");
      return;
    }
    if (!isValidHhmm(manualTime)) {
      onToast("error", "Enter a valid attendance time (HH:MM).");
      return;
    }
    if (!manualReason.trim()) {
      onToast("error", "Provide an audit reason for setting attendance time.");
      return;
    }

    const internObj = interns.find((i) => i.id === manualInternId);
    const nextRecordedAt = `${date}T${manualTime}:00.000Z`;

    if (previewMode || !sb) {
      setRows((prev) => {
        const nextRow: AttendanceRecord = {
          id: `preview-${manualInternId}-${date}`,
          intern_id: manualInternId,
          facility_id: internObj?.facility_id ?? bulkFacilityId ?? null,
          attendance_date: date,
          attendance_status: manualStatus,
          recorded_at: nextRecordedAt,
          gps_verified: false,
          administrative_notes: manualReason.trim(),
          profiles: {
            intern_id: internObj?.intern_id ?? "ECG-PREVIEW",
            full_name: internObj?.full_name ?? "Intern",
          },
        };
        const exists = prev.some(
          (r) =>
            r.profiles?.intern_id === nextRow.profiles?.intern_id &&
            r.attendance_date === date
        );
        return exists
          ? prev.map((r) =>
              r.profiles?.intern_id === nextRow.profiles?.intern_id &&
              r.attendance_date === date
                ? nextRow
                : r
            )
          : [nextRow, ...prev];
      });
      setManualOpen(false);
      onToast("success", `Attendance time saved for ${date}.`);
      return;
    }

    setManualBusy(true);
    const { data: savedRow, error } = await sb
      .from("attendance_records")
      .upsert(
        {
          intern_id: manualInternId,
          facility_id: internObj?.facility_id ?? bulkFacilityId ?? null,
          attendance_date: date,
          attendance_status: manualStatus,
          recorded_at: nextRecordedAt,
          gps_verified: false,
          administrative_notes: manualReason.trim(),
        },
        { onConflict: "intern_id,attendance_date" }
      )
      .select("id")
      .maybeSingle();

    if (!error && savedRow?.id) {
      await sb.from("attendance_audit_logs").insert({
        attendance_record_id: savedRow.id,
        administrator_id: adminProfileId,
        action: "admin_time_entry",
        previous_value: null,
        new_value: {
          attendance_status: manualStatus,
          recorded_at: nextRecordedAt,
        },
        reason: manualReason.trim(),
      });
    }

    setManualBusy(false);
    if (error) {
      onToast("error", `Unable to save attendance time: ${error.message}`);
      return;
    }

    setManualOpen(false);
    await fetchDay();
    onToast("success", "Intern attendance status & time updated.");
  };

  const handleSendHolidayWishesNow = async () => {
    if (holidayWishBusy || !dateHolidays.length) return;
    if (previewMode || !sb) {
      onToast("info", "Holiday wishes require an active Supabase connection.");
      return;
    }
    setHolidayWishBusy(true);
    const result = await dispatchHolidayWishesForDate(sb, date, dateHolidays);
    setHolidayWishBusy(false);
    if (result.sent > 0) {
      onToast(
        "success",
        `Holiday wish alerts sent for ${dateHolidays.map((h) => h.name).join(", ")} (${result.sent} new ${result.sent === 1 ? "alert" : "alerts"}).`
      );
    } else {
      onToast(
        "info",
        `All active interns already have today's wish alert for ${dateHolidays.map((h) => h.name).join(", ")}.`
      );
    }
  };

  const handleAddHoliday = async () => {
    if (holidayBusy) return;
    if (!holidayName.trim() || !holidayDate) {
      onToast("error", "Enter both a holiday name and date.");
      return;
    }

    if (previewMode || !sb) {
      setHolidayModalOpen(false);
      onToast("info", "Adding holidays requires an active Supabase connection.");
      return;
    }

    const cleanName = holidayName.trim();
    const cleanMsg = holidayMessage.trim();

    setHolidayBusy(true);
    const { data: insertedHol, error } = await sb
      .from("holidays")
      .insert({
        name: cleanName,
        holiday_date: holidayDate,
        attendance_required: holidayReq,
        is_confirmed: true,
        notification_message: cleanMsg || null,
      })
      .select(
        "id,holiday_date,name,description,holiday_type,is_confirmed,attendance_required,notification_message"
      )
      .maybeSingle();

    if (error) {
      setHolidayBusy(false);
      onToast("error", "Could not save holiday entry.");
      return;
    }

    let dispatched = 0;
    if (holidayDate === todayIso) {
      const holList = insertedHol ? [insertedHol as Holiday] : undefined;
      const res = await dispatchHolidayWishesForDate(sb, holidayDate, holList);
      dispatched = res.sent;
    }

    emitNotificationsUpdated();
    setHolidayBusy(false);
    setHolidayModalOpen(false);
    setHolidayName("");
    setHolidayMessage("");
    await fetchDay();

    if (holidayDate === todayIso) {
      onToast(
        "success",
        dispatched > 0
          ? `Holiday "${cleanName}" added and wish alerts sent to interns.`
          : `Holiday "${cleanName}" added. Intern holiday alerts are active.`
      );
    } else {
      onToast(
        "success",
        `Holiday "${cleanName}" added. Auto-wish alerts will send on ${holidayDate}.`
      );
    }
  };

  const copySetupSql = () => {
    void navigator.clipboard
      ?.writeText(ADMIN_BOOTSTRAP_SQL)
      .then(() =>
        onToast("success", "Updated Admin & Station Setup SQL copied to clipboard.")
      )
      .catch(() => onToast("error", "Could not copy SQL automatically."));
  };

  const chartDenominator = Math.max(totalInterns, rows.length, 1);
  const chartBars = [
    { label: "Present", value: presentCount, color: "var(--ok-accent)" },
    { label: "Late", value: lateCount, color: "var(--warn-accent)" },
    { label: "Absent", value: absentCount, color: "var(--err-accent)" },
    { label: "Not recorded", value: notRecordedCount, color: "#94A3B8" },
  ];

  return (
    <div className="dash-stagger formal-page-stack">
      <div className="page-header" style={{ marginBottom: 4 }}>
        <div>
          <p className="formal-kicker">Admin</p>
          <h1>Daily Attendance Overview</h1>
          <p className="muted" style={{ margin: 0 }}>
            Manage daily attendance, station assignments, and CSV exports.
          </p>
        </div>

        <div className="toolbar-group">
          <div className="admin-date-wrap">
            <label className="sr-only" htmlFor="admin-date">
              Attendance date
            </label>
            <input
              id="admin-date"
              type="date"
              className="input-control"
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </div>
          {dateHolidays.length > 0 && (
            <button
              type="button"
              className="btn btn-secondary"
              disabled={holidayWishBusy}
              onClick={() => void handleSendHolidayWishesNow()}
            >
              {holidayWishBusy && <span className="spinner" aria-hidden="true" />}
              <span>
                {holidayWishBusy ? "Sending..." : "Send Holiday Wishes"}
              </span>
            </button>
          )}
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => {
              setHolidayDate(date);
              setHolidayMessage("");
              setHolidayModalOpen(true);
            }}
          >
            Add holiday
          </button>
          <button
            type="button"
            className="btn"
            disabled={exportBusy}
            onClick={() => void handleExportCsv()}
          >
            {exportBusy && <span className="spinner" aria-hidden="true" />}
            <span>{exportBusy ? "Exporting..." : "Export CSV"}</span>
          </button>
        </div>
      </div>

      {!previewMode && (!dbAdminSynced || stationError) && (
        <div
          className="inline-alert is-error"
          style={{
            marginBottom: 0,
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
          }}
        >
          <span style={{ flex: "1 1 260px" }}>
            {stationError
              ? stationError
              : "Database admin permissions are not yet active in Supabase. Paste and run the updated Setup SQL in your Supabase SQL Editor, then click Re-check Database."}
          </span>
          <div className="admin-station-meta-actions">
            <button
              type="button"
              className="btn btn-secondary btn-compact"
              onClick={copySetupSql}
            >
              Copy Setup SQL
            </button>
            <button
              type="button"
              className="btn btn-compact"
              disabled={recheckBusy}
              onClick={() => void handleRecheckDatabase()}
            >
              {recheckBusy ? "Checking..." : "Re-check Database"}
            </button>
          </div>
        </div>
      )}

      {loading ? (
        <>
          <SkeletonStatsRow count={6} />
          <SkeletonTable rows={6} />
        </>
      ) : (
        <>
          <div className="stats-grid" style={{ marginBottom: 0 }}>
            <div className="stat-card">
              <div className="stat-label">Active interns</div>
              <div className="stat-value">{totalInterns}</div>
            </div>
            <div className="stat-card">
              <div className="stat-label">Present</div>
              <div className="stat-value">{presentCount}</div>
              <div className="stat-sub">
                {presentCount > 0 ? "Names listed below" : "None marked yet"}
              </div>
            </div>
            <div className="stat-card">
              <div className="stat-label">Late</div>
              <div className="stat-value">{lateCount}</div>
            </div>
            <div className="stat-card">
              <div className="stat-label">Absent</div>
              <div className="stat-value">{absentCount}</div>
            </div>
            <div className="stat-card">
              <div className="stat-label">Not recorded</div>
              <div className="stat-value">{notRecordedCount}</div>
            </div>
            <div className="stat-card">
              <div className="stat-label">Attendance rate</div>
              <div className="stat-value">{attendancePct}%</div>
            </div>
          </div>

          <section
            className="card"
            style={{ marginBottom: 0 }}
            aria-label="Names of interns present"
          >
            <div className="toolbar" style={{ marginBottom: 12 }}>
              <div>
                <h2 style={{ marginBottom: 2 }}>Interns Present</h2>
                <p className="muted" style={{ margin: 0, fontSize: 13 }}>
                  Verified interns marked present on{" "}
                  <span className="mono">{date}</span>
                </p>
              </div>
              <span className="building-radius-meta mono">
                {presentRows.length}{" "}
                {presentRows.length === 1 ? "intern present" : "interns present"}
              </span>
            </div>

            {presentRows.length > 0 ? (
              <div className="admin-present-grid">
                {presentRows.map((r, i) => {
                  const fullName = getRecordName(r);
                  const internCode = getRecordInternId(r);
                  const station = getRecordStation(r);
                  return (
                    <div
                      key={r.id ?? `present-${internCode}-${i}`}
                      className="admin-present-item"
                    >
                      <div className="admin-present-identity">
                        <strong className="admin-present-name">{fullName}</strong>
                        <span className="admin-present-sub muted">
                          <span className="mono">{internCode}</span>
                          {station ? ` · ${station}` : ""}
                        </span>
                      </div>
                      <div className="admin-present-meta">
                        <span className="mono tabular">{fmtTime(r.recorded_at)}</span>
                        <span className="muted" style={{ fontSize: 12 }}>
                          {r.gps_verified ? "GPS verified" : "Admin entry"}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="muted" style={{ margin: 0 }}>
                No interns marked present yet for <span className="mono">{date}</span>.
              </p>
            )}
          </section>

          {/* Admin Daily Attendance Check-In Time Window Control */}
          <section
            className="card"
            style={{ marginBottom: 0 }}
            aria-label="Attendance time window schedule"
          >
            <div className="building-verifier-head" style={{ marginBottom: 14 }}>
              <div>
                <h2 style={{ marginBottom: 4, display: "flex", alignItems: "center", gap: 8 }}>
                  <ClockIcon />
                  <span>Attendance Check-In Time Control</span>
                </h2>
                <p className="muted" style={{ margin: 0 }}>
                  Set the daily opening and closing check-in window (Accra GMT) for interns
                </p>
              </div>
              <div className="admin-station-meta-actions">
                <span className="building-radius-meta mono">
                  Active: {formatWindowRange(savedWindow)}
                </span>
                {(savedWindow.openTime !== DEFAULT_ATTENDANCE_WINDOW.openTime ||
                  savedWindow.closeTime !== DEFAULT_ATTENDANCE_WINDOW.closeTime) && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-compact"
                    disabled={windowBusy}
                    onClick={() =>
                      void handleSaveAttendanceWindow(
                        DEFAULT_ATTENDANCE_WINDOW.openTime,
                        DEFAULT_ATTENDANCE_WINDOW.closeTime
                      )
                    }
                  >
                    Reset 04:00–08:05
                  </button>
                )}
              </div>
            </div>

            <div className="admin-time-bar">
              <div className="admin-time-fields">
                <div className="field-group" style={{ marginBottom: 0 }}>
                  <label className="field-label" htmlFor="admin-win-open">
                    Opens At (GMT)
                  </label>
                  <input
                    id="admin-win-open"
                    type="time"
                    className="input-control mono"
                    value={openTimeInput}
                    onChange={(e) => setOpenTimeInput(e.target.value)}
                  />
                </div>
                <div className="field-group" style={{ marginBottom: 0 }}>
                  <label className="field-label" htmlFor="admin-win-close">
                    Closes At (GMT)
                  </label>
                  <input
                    id="admin-win-close"
                    type="time"
                    className="input-control mono"
                    value={closeTimeInput}
                    onChange={(e) => setCloseTimeInput(e.target.value)}
                  />
                </div>
              </div>

              <button
                type="button"
                className="btn"
                disabled={windowBusy}
                onClick={() => void handleSaveAttendanceWindow()}
              >
                {windowBusy && <span className="spinner" aria-hidden="true" />}
                <span>{windowBusy ? "Saving..." : "Update Attendance Time"}</span>
              </button>
            </div>
          </section>

          {/* Admin Verification Building Selection Panel */}
          <section
            className="card"
            style={{ marginBottom: 0 }}
            aria-label="Verification building assignment"
          >
            <div className="building-verifier-head" style={{ marginBottom: 14 }}>
              <div>
                <h2 style={{ marginBottom: 4, display: "flex", alignItems: "center", gap: 8 }}>
                  <BuildingIcon />
                  <span>GPS Verification Building Control</span>
                </h2>
                <p className="muted" style={{ margin: 0 }}>
                  Choose the approved ECG station used for intern GPS check-in verification
                </p>
              </div>
              <div className="admin-station-meta-actions">
                {selectedBulkFacility && (
                  <span className="building-radius-meta mono">
                    {selectedBulkFacility.geofence_radius}m perimeter
                  </span>
                )}
                <button
                  type="button"
                  className="btn btn-secondary btn-compact"
                  onClick={() => setStationModalOpen(true)}
                >
                  + Add Station
                </button>
                {missingApprovedStations.length > 0 && (
                  <button
                    type="button"
                    className="btn btn-secondary btn-compact"
                    disabled={seedBusy}
                    onClick={() => void handleLoadApprovedStations()}
                  >
                    {seedBusy ? "Loading..." : "Load Approved Stations"}
                  </button>
                )}
                {!previewMode && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-compact"
                    onClick={copySetupSql}
                  >
                    Copy Station SQL
                  </button>
                )}
              </div>
            </div>

            <div className="admin-building-bar">
              <div className="admin-building-select-wrap">
                <label className="field-label" htmlFor="admin-bulk-facility">
                  Active ECG Verification Building
                </label>
                <select
                  id="admin-bulk-facility"
                  className="select-control building-select"
                  value={bulkFacilityId}
                  disabled={facilities.length === 0}
                  onChange={(e) => setBulkFacilityId(e.target.value)}
                >
                  {facilities.length === 0 ? (
                    <option value="">No active stations loaded</option>
                  ) : (
                    facilities.map((fac) => (
                      <option key={fac.id} value={fac.id}>
                        {fac.name}
                      </option>
                    ))
                  )}
                </select>
                {selectedBulkFacility && (
                  <div className="home-facility-row" style={{ marginTop: 8, marginBottom: 0 }}>
                    <span className="home-facility-icon" aria-hidden="true">
                      <MapPinIcon />
                    </span>
                    <span className="muted">
                      {selectedBulkFacility.address ?? selectedBulkFacility.name}
                    </span>
                  </div>
                )}
              </div>

              <button
                type="button"
                className="btn"
                disabled={bulkAssignBusy || !bulkFacilityId}
                onClick={() => void handleAssignAllInterns()}
              >
                {bulkAssignBusy && <span className="spinner" aria-hidden="true" />}
                <span>
                  {bulkAssignBusy ? "Applying..." : "Assign to All Interns"}
                </span>
              </button>
            </div>

            {facilities.length > 0 && (
              <div style={{ marginTop: 16 }}>
                <div className="toolbar" style={{ marginBottom: 10 }}>
                  <span className="field-label" style={{ margin: 0 }}>
                    Saved Verification Locations
                  </span>
                  <span className="muted mono">
                    {facilities.length}{" "}
                    {facilities.length === 1 ? "location" : "locations"}
                  </span>
                </div>
                <div className="admin-station-list">
                  {facilities.map((fac) => {
                    const isSelected = fac.id === bulkFacilityId;
                    return (
                      <div
                        key={fac.id}
                        className={`admin-station-card ${isSelected ? "is-selected" : ""}`}
                      >
                        <div className="admin-station-card-copy">
                          <div className="admin-station-card-top">
                            <strong>{fac.name}</strong>
                            <span className="building-radius-meta mono">
                              {fac.geofence_radius}m
                            </span>
                          </div>
                          <p className="muted">
                            {fac.address || "Verified ECG attendance perimeter"}
                          </p>
                        </div>
                        <div className="admin-station-card-actions">
                          <button
                            type="button"
                            className={`btn btn-compact ${isSelected ? "btn-secondary" : "btn-ghost"}`}
                            onClick={() => setBulkFacilityId(fac.id)}
                          >
                            {isSelected ? "Selected" : "Select"}
                          </button>
                          <button
                            type="button"
                            className="btn btn-danger btn-compact"
                            aria-label={`Delete ${fac.name}`}
                            onClick={() => setDeletingStation(fac)}
                          >
                            <TrashIcon />
                            <span>Delete</span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            <div style={{ marginTop: 18 }}>
              <div className="toolbar" style={{ marginBottom: 10 }}>
                <span className="field-label" style={{ margin: 0 }}>
                  Individual Intern Assignments
                </span>
                <span className="muted mono">
                  {interns.length} {interns.length === 1 ? "intern" : "interns"}
                </span>
              </div>

              {interns.length > 0 ? (
                <>
                  {/* Desktop Table */}
                  <div className="table-scroll desktop-only-table">
                    <table>
                      <thead>
                        <tr>
                          <th>Intern ID</th>
                          <th>Full Name</th>
                          <th>Email</th>
                          <th>Attendance Verification</th>
                          <th>Assigned Verification Building</th>
                        </tr>
                      </thead>
                      <tbody>
                        {interns.map((intern) => {
                          const isAccountActive = intern.account_status === "active";
                          const hasStation = Boolean(intern.facility_id);
                          return (
                            <tr key={intern.id}>
                              <td className="mono">{intern.intern_id ?? "Pending"}</td>
                              <td style={{ fontWeight: 600 }}>
                                {intern.full_name ?? "Intern"}
                              </td>
                              <td className="muted">{intern.email}</td>
                              <td>
                                {isAccountActive ? (
                                  <span className="muted" style={{ fontSize: 13 }}>
                                    <strong style={{ color: "var(--ok-text)" }}>
                                      Verified
                                    </strong>{" "}
                                    · {hasStation ? "Ready for attendance" : "Assign station"}
                                  </span>
                                ) : (
                                  <div style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                                    <span className="muted" style={{ fontSize: 13 }}>
                                      Pending
                                    </span>
                                    <button
                                      type="button"
                                      className="btn btn-secondary btn-compact"
                                      disabled={savingInternId === intern.id}
                                      onClick={() => void handleVerifyInternAccount(intern.id)}
                                    >
                                      Verify
                                    </button>
                                  </div>
                                )}
                              </td>
                              <td>
                                <select
                                  aria-label={`Assign verification building for ${intern.full_name ?? intern.email}`}
                                  className="select-control admin-roster-select"
                                  value={intern.facility_id ?? ""}
                                  disabled={
                                    savingInternId === intern.id ||
                                    facilities.length === 0
                                  }
                                  onChange={(e) =>
                                    void handleAssignInternBuilding(
                                      intern.id,
                                      e.target.value
                                    )
                                  }
                                >
                                  <option value="" disabled>
                                    {facilities.length === 0
                                      ? "Load stations first..."
                                      : "Select ECG building..."}
                                  </option>
                                  {facilities.map((fac) => (
                                    <option key={fac.id} value={fac.id}>
                                      {fac.name}
                                    </option>
                                  ))}
                                </select>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  {/* Mobile Cards */}
                  <div className="mobile-record-list">
                    {interns.map((intern) => {
                      const isAccountActive = intern.account_status === "active";
                      const hasStation = Boolean(intern.facility_id);
                      return (
                        <article key={intern.id} className="mobile-record-card">
                          <div className="mobile-record-top">
                            <span className="mobile-record-date">
                              {intern.full_name ?? "Intern"}
                            </span>
                            <span className="muted mono" style={{ fontSize: 12 }}>
                              {intern.intern_id ?? "Pending"}
                            </span>
                          </div>
                          <div className="mobile-record-meta">
                            <span>{intern.email}</span>
                            <span>·</span>
                            <span>
                              {isAccountActive
                                ? hasStation
                                  ? "Verified · Ready"
                                  : "Verified · Assign station"
                                : "Pending activation"}
                            </span>
                          </div>
                          {!isAccountActive && (
                            <div style={{ marginTop: 6 }}>
                              <button
                                type="button"
                                className="btn btn-secondary btn-compact"
                                disabled={savingInternId === intern.id}
                                onClick={() => void handleVerifyInternAccount(intern.id)}
                              >
                                Verify account for attendance
                              </button>
                            </div>
                          )}
                          <select
                            aria-label={`Assign verification building for ${intern.full_name ?? intern.email}`}
                            className="select-control admin-roster-select"
                            style={{ marginTop: 4 }}
                            value={intern.facility_id ?? ""}
                            disabled={
                              savingInternId === intern.id || facilities.length === 0
                            }
                            onChange={(e) =>
                              void handleAssignInternBuilding(
                                intern.id,
                                e.target.value
                              )
                            }
                          >
                            <option value="" disabled>
                              {facilities.length === 0
                                ? "Load stations first..."
                                : "Select ECG building..."}
                            </option>
                            {facilities.map((fac) => (
                              <option key={fac.id} value={fac.id}>
                                {fac.name}
                              </option>
                            ))}
                          </select>
                        </article>
                      );
                    })}
                  </div>
                </>
              ) : (
                <p className="muted" style={{ margin: 0 }}>
                  No intern accounts registered yet. When interns sign up, assign individual buildings here or use Assign to All Interns above.
                </p>
              )}
            </div>
          </section>

          <section
            className="card"
            style={{ marginBottom: 0 }}
            aria-label="Attendance distribution chart"
          >
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                marginBottom: 10,
              }}
            >
              <h2 style={{ margin: 0 }}>Status Breakdown</h2>
              <span className="muted mono">{date}</span>
            </div>
            <div key={chartBatchKey}>
              {chartBars.map((bar) => (
                <div className="chart-row" key={bar.label}>
                  <span className="muted" style={{ fontSize: 13 }}>
                    {bar.label}
                  </span>
                  <div className="chart-track">
                    <div
                      className="chart-fill is-entering"
                      style={{
                        width: `${Math.round((bar.value / chartDenominator) * 100)}%`,
                        backgroundColor: bar.color,
                      }}
                    />
                  </div>
                  <span
                    className="mono"
                    style={{ textAlign: "right", fontSize: 13, fontWeight: 600 }}
                  >
                    {bar.value}
                  </span>
                </div>
              ))}
            </div>
          </section>

          <section
            className="card"
            style={{ marginBottom: 0 }}
            aria-label="Attendance records table"
          >
            <div className="toolbar">
              <h2 style={{ margin: 0 }}>Intern Records</h2>
              <div className="toolbar-group">
                <button
                  type="button"
                  className="btn btn-secondary btn-compact"
                  disabled={interns.length === 0}
                  onClick={() => {
                    setManualInternId(interns[0]?.id ?? "");
                    setManualStatus("present");
                    setManualTime(savedWindow.openTime || "07:30");
                    setManualReason("Admin attendance entry");
                    setManualOpen(true);
                  }}
                >
                  Set Intern Time
                </button>
                <div className="admin-search-wrap">
                  <label className="sr-only" htmlFor="admin-search">
                    Search name or intern ID
                  </label>
                  <input
                    id="admin-search"
                    type="search"
                    className="input-control"
                    placeholder="Search name or intern ID"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                  />
                </div>
              </div>
            </div>

            <div className="admin-filter-tabs" role="tablist" aria-label="Filter records by status">
              {(
                [
                  { id: "all", label: "All", count: rows.length },
                  { id: "present", label: "Present", count: presentCount },
                  { id: "late", label: "Late", count: lateCount },
                  { id: "absent", label: "Absent", count: absentCount },
                  {
                    id: "excused",
                    label: "Excused",
                    count: countByStatus("excused"),
                  },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={statusFilter === tab.id}
                  className={`admin-filter-tab ${statusFilter === tab.id ? "is-active" : ""}`}
                  onClick={() => setStatusFilter(tab.id)}
                >
                  <span>{tab.label}</span>
                  <span className="mono tabular">{tab.count}</span>
                </button>
              ))}
            </div>

            {filteredRows.length ? (
              <>
                <div className="table-scroll desktop-only-table">
                  <table>
                    <thead>
                      <tr>
                        <th>Intern ID</th>
                        <th>Full Name</th>
                        <th>Status</th>
                        <th>Time</th>
                        <th>GPS</th>
                        <th style={{ textAlign: "right" }}>Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredRows.map((r, i) => (
                        <tr key={r.id ?? `${r.attendance_date}-${i}`}>
                          <td className="mono">{getRecordInternId(r)}</td>
                          <td style={{ fontWeight: 600 }}>{getRecordName(r)}</td>
                          <td>
                            <StatusBadge
                              status={r.attendance_status}
                              pulse={
                                r.attendance_date === todayIso &&
                                (r.attendance_status === "present" ||
                                  r.attendance_status === "absent")
                              }
                            />
                          </td>
                          <td className="mono">{fmtTime(r.recorded_at)}</td>
                          <td>{r.gps_verified ? "Verified" : "—"}</td>
                          <td style={{ textAlign: "right" }}>
                            <button
                              type="button"
                              className="btn btn-ghost btn-compact"
                              onClick={() => {
                                setEditingRow(r);
                                setEditStatus(r.attendance_status);
                                setEditTime(
                                  r.recorded_at
                                    ? new Date(r.recorded_at).toISOString().slice(11, 16)
                                    : "07:30"
                                );
                                setEditReason(r.administrative_notes ?? "");
                              }}
                            >
                              Correct
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="mobile-record-list">
                  {filteredRows.map((r, i) => (
                    <article
                      key={r.id ?? `${r.attendance_date}-${i}`}
                      className="mobile-record-card"
                    >
                      <div className="mobile-record-top">
                        <span className="mobile-record-date">
                          {getRecordName(r)}
                        </span>
                        <StatusBadge
                          status={r.attendance_status}
                          pulse={
                            r.attendance_date === todayIso &&
                            (r.attendance_status === "present" ||
                              r.attendance_status === "absent")
                          }
                        />
                      </div>
                      <div className="mobile-record-meta">
                        <span className="mono">{getRecordInternId(r)}</span>
                        <span>·</span>
                        <span className="mono">{fmtTime(r.recorded_at)}</span>
                        <span>·</span>
                        <span>{r.gps_verified ? "GPS Verified" : "Admin"}</span>
                      </div>
                      <div>
                        <button
                          type="button"
                          className="btn btn-secondary btn-compact"
                          onClick={() => {
                            setEditingRow(r);
                            setEditStatus(r.attendance_status);
                            setEditTime(
                              r.recorded_at
                                ? new Date(r.recorded_at).toISOString().slice(11, 16)
                                : "07:30"
                            );
                            setEditReason(r.administrative_notes ?? "");
                          }}
                        >
                          Correct record
                        </button>
                      </div>
                    </article>
                  ))}
                </div>
              </>
            ) : (
              <div className="empty-state">
                <CalendarEmptyIcon />
                <h2 style={{ marginBottom: 6 }}>No submissions for {date}</h2>
                <p className="muted" style={{ maxWidth: 420, margin: "0 auto" }}>
                  {search.trim() || statusFilter !== "all"
                    ? "No intern records match the current filter."
                    : "Verified intern check-ins for the selected date will appear here."}
                </p>
              </div>
            )}
          </section>
        </>
      )}

      <Modal
        open={Boolean(editingRow)}
        title="Attendance Correction"
        onClose={() => !editBusy && setEditingRow(null)}
      >
        {editingRow && (
          <>
            <p className="muted" style={{ marginBottom: 14 }}>
              Update attendance status for{" "}
              <strong>{getRecordName(editingRow)}</strong> on{" "}
              <span className="mono">{editingRow.attendance_date}</span>.
            </p>
            <div className="admin-coord-grid">
              <div className="field-group">
                <label className="field-label" htmlFor="edit-att-status">
                  Status
                </label>
                <select
                  id="edit-att-status"
                  className="select-control"
                  value={editStatus}
                  onChange={(e) => setEditStatus(e.target.value)}
                >
                  {["present", "late", "absent", "excused"].map((s) => (
                    <option key={s} value={s}>
                      {s.charAt(0).toUpperCase() + s.slice(1)}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field-group">
                <label className="field-label" htmlFor="edit-att-time">
                  Time (GMT)
                </label>
                <input
                  id="edit-att-time"
                  type="time"
                  className="input-control mono"
                  value={editTime}
                  onChange={(e) => setEditTime(e.target.value)}
                />
              </div>
            </div>
            <div className="field-group">
              <label className="field-label" htmlFor="edit-att-reason">
                Audit Reason
              </label>
              <input
                id="edit-att-reason"
                type="text"
                className="input-control"
                placeholder="Reason for correction"
                value={editReason}
                onChange={(e) => setEditReason(e.target.value)}
              />
            </div>
            <div className="btn-row" style={{ marginTop: 20 }}>
              <button
                type="button"
                className="btn"
                disabled={editBusy}
                onClick={() => void handleSaveCorrection()}
              >
                {editBusy && <span className="spinner" aria-hidden="true" />}
                <span>{editBusy ? "Saving..." : "Save correction"}</span>
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={editBusy}
                onClick={() => setEditingRow(null)}
              >
                Cancel
              </button>
            </div>
          </>
        )}
      </Modal>

      <Modal
        open={manualOpen}
        title="Set Intern Attendance Time"
        onClose={() => !manualBusy && setManualOpen(false)}
      >
        <p className="muted" style={{ marginBottom: 14 }}>
          Record or update an intern&apos;s attendance status and check-in time for{" "}
          <span className="mono">{date}</span>.
        </p>
        <div className="field-group">
          <label className="field-label" htmlFor="manual-intern">
            Intern
          </label>
          <select
            id="manual-intern"
            className="select-control"
            value={manualInternId}
            onChange={(e) => setManualInternId(e.target.value)}
          >
            {interns.map((intern) => (
              <option key={intern.id} value={intern.id}>
                {intern.full_name ?? intern.email} ({intern.intern_id ?? "Pending"})
              </option>
            ))}
          </select>
        </div>
        <div className="admin-coord-grid">
          <div className="field-group">
            <label className="field-label" htmlFor="manual-status">
              Status
            </label>
            <select
              id="manual-status"
              className="select-control"
              value={manualStatus}
              onChange={(e) => setManualStatus(e.target.value)}
            >
              {["present", "late", "absent", "excused"].map((s) => (
                <option key={s} value={s}>
                  {s.charAt(0).toUpperCase() + s.slice(1)}
                </option>
              ))}
            </select>
          </div>
          <div className="field-group">
            <label className="field-label" htmlFor="manual-time">
              Time (GMT)
            </label>
            <input
              id="manual-time"
              type="time"
              className="input-control mono"
              value={manualTime}
              onChange={(e) => setManualTime(e.target.value)}
            />
          </div>
        </div>
        <div className="field-group">
          <label className="field-label" htmlFor="manual-reason">
            Audit Reason
          </label>
          <input
            id="manual-reason"
            type="text"
            className="input-control"
            placeholder="Reason for time entry"
            value={manualReason}
            onChange={(e) => setManualReason(e.target.value)}
          />
        </div>
        <div className="btn-row" style={{ marginTop: 20 }}>
          <button
            type="button"
            className="btn"
            disabled={manualBusy}
            onClick={() => void handleSaveManualEntry()}
          >
            {manualBusy && <span className="spinner" aria-hidden="true" />}
            <span>{manualBusy ? "Saving..." : "Save attendance time"}</span>
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={manualBusy}
            onClick={() => setManualOpen(false)}
          >
            Cancel
          </button>
        </div>
      </Modal>

      <Modal
        open={holidayModalOpen}
        title="Add Holiday Notice"
        onClose={() => !holidayBusy && setHolidayModalOpen(false)}
      >
        <div className="field-group">
          <label className="field-label" htmlFor="hol-name">
            Holiday Name
          </label>
          <input
            id="hol-name"
            type="text"
            className="input-control"
            placeholder="e.g. Founders' Day"
            value={holidayName}
            onChange={(e) => setHolidayName(e.target.value)}
          />
        </div>
        <div className="field-group">
          <label className="field-label" htmlFor="hol-date">
            Date
          </label>
          <input
            id="hol-date"
            type="date"
            className="input-control"
            value={holidayDate}
            onChange={(e) => setHolidayDate(e.target.value)}
          />
        </div>
        <div className="field-group">
          <label className="field-label" htmlFor="hol-msg">
            Holiday Wish Message (optional)
          </label>
          <textarea
            id="hol-msg"
            rows={3}
            className="input-control"
            style={{ minHeight: 84, paddingTop: 10, paddingBottom: 10 }}
            placeholder="Auto-generated greeting will wish all interns on this holiday if left blank."
            value={holidayMessage}
            onChange={(e) => setHolidayMessage(e.target.value)}
          />
        </div>
        <label
          style={{
            display: "flex",
            alignItems: "center",
            gap: 10,
            marginTop: 14,
            fontSize: 14,
            cursor: "pointer",
          }}
        >
          <input
            type="checkbox"
            checked={holidayReq}
            onChange={(e) => setHolidayReq(e.target.checked)}
          />
          <span>Attendance still required on this date</span>
        </label>
        <div className="btn-row" style={{ marginTop: 20 }}>
          <button
            type="button"
            className="btn"
            disabled={holidayBusy}
            onClick={() => void handleAddHoliday()}
          >
            {holidayBusy && <span className="spinner" aria-hidden="true" />}
            <span>{holidayBusy ? "Saving..." : "Add holiday"}</span>
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={holidayBusy}
            onClick={() => setHolidayModalOpen(false)}
          >
            Cancel
          </button>
        </div>
      </Modal>

      <Modal
        open={stationModalOpen}
        title="Add GPS Verification Station"
        onClose={() => !stationBusy && setStationModalOpen(false)}
      >
        <div className="field-group">
          <label className="field-label" htmlFor="st-name">
            Station Name
          </label>
          <input
            id="st-name"
            type="text"
            className="input-control"
            placeholder="e.g. ECG Accra Central District"
            value={stationName}
            onChange={(e) => setStationName(e.target.value)}
          />
        </div>
        <div className="field-group">
          <label className="field-label" htmlFor="st-addr">
            Address / Area
          </label>
          <input
            id="st-addr"
            type="text"
            className="input-control"
            placeholder="e.g. Makola, Accra"
            value={stationAddress}
            onChange={(e) => setStationAddress(e.target.value)}
          />
        </div>
        <div className="admin-coord-grid">
          <div className="field-group">
            <label className="field-label" htmlFor="st-lat">
              Latitude
            </label>
            <input
              id="st-lat"
              type="number"
              step="any"
              className="input-control mono"
              value={stationLat}
              onChange={(e) => setStationLat(e.target.value)}
            />
          </div>
          <div className="field-group">
            <label className="field-label" htmlFor="st-lng">
              Longitude
            </label>
            <input
              id="st-lng"
              type="number"
              step="any"
              className="input-control mono"
              value={stationLng}
              onChange={(e) => setStationLng(e.target.value)}
            />
          </div>
        </div>
        <div className="field-group">
          <label className="field-label" htmlFor="st-radius">
            Geofence Radius (meters)
          </label>
          <input
            id="st-radius"
            type="number"
            min={20}
            className="input-control mono"
            value={stationRadius}
            onChange={(e) => setStationRadius(e.target.value)}
          />
        </div>
        <div className="btn-row" style={{ marginTop: 20 }}>
          <button
            type="button"
            className="btn"
            disabled={stationBusy}
            onClick={() => void handleAddStation()}
          >
            {stationBusy && <span className="spinner" aria-hidden="true" />}
            <span>{stationBusy ? "Saving..." : "Add station"}</span>
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={stationBusy}
            onClick={() => setStationModalOpen(false)}
          >
            Cancel
          </button>
        </div>
      </Modal>

      <Modal
        open={Boolean(deletingStation)}
        title="Delete Verification Station"
        onClose={() => !deleteStationBusy && setDeletingStation(null)}
      >
        {deletingStation && (
          <>
            <p className="muted" style={{ marginBottom: 18 }}>
              Are you sure you want to delete{" "}
              <strong>{deletingStation.name}</strong>? Any interns currently
              assigned to this station will be unassigned until you pick a new
              location.
            </p>
            <div className="btn-row">
              <button
                type="button"
                className="btn btn-danger"
                disabled={deleteStationBusy}
                onClick={() => void handleDeleteStation()}
              >
                {deleteStationBusy && (
                  <span className="spinner" aria-hidden="true" />
                )}
                <span>
                  {deleteStationBusy ? "Deleting..." : "Delete location"}
                </span>
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={deleteStationBusy}
                onClick={() => setDeletingStation(null)}
              >
                Cancel
              </button>
            </div>
          </>
        )}
      </Modal>
    </div>
  );
}
