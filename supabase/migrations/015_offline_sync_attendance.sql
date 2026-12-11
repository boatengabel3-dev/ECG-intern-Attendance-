-- Migration 015: Support syncing offline-queued attendance captures cleanly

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

  select
    p.id,
    p.account_status,
    p.role,
    p.facility_id,
    p.internship_start_date,
    p.internship_end_date
  into v_prof
  from public.profiles p
  where p.auth_user_id = v_uid
     or (v_email <> '' and lower(p.email) = v_email)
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

notify pgrst, 'reload schema';
