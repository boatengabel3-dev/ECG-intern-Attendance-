create extension if not exists pgcrypto;
create type app_role as enum ('intern','attendance_admin','coordinator','system_admin');
create type att_status as enum ('present','absent','late','not_recorded','excused');

create table departments(id uuid primary key default gen_random_uuid(), name text unique not null, description text, created_at timestamptz default now());
create table facilities(
  id uuid primary key default gen_random_uuid(), name text not null, address text,
  latitude double precision not null check (latitude between -90 and 90),
  longitude double precision not null check (longitude between -180 and 180),
  geofence_radius int not null check (geofence_radius > 0),
  gps_accuracy_threshold int not null default 50,
  status text not null default 'active', created_at timestamptz default now(), updated_at timestamptz default now());
create table profiles(
  id uuid primary key default gen_random_uuid(), auth_user_id uuid unique references auth.users(id) on delete cascade,
  intern_id text unique, full_name text, email text unique not null, phone text,
  department_id uuid references departments(id), facility_id uuid references facilities(id),
  internship_start_date date, internship_end_date date,
  role app_role not null default 'intern', account_status text not null default 'pending',
  created_at timestamptz default now(), updated_at timestamptz default now());
create table attendance_records(
  id uuid primary key default gen_random_uuid(), intern_id uuid not null references profiles(id),
  facility_id uuid references facilities(id), attendance_date date not null,
  attendance_status att_status not null, recorded_at timestamptz not null default now(),
  gps_verified boolean not null default false, gps_accuracy real, distance_from_facility real,
  absence_reason text, administrative_notes text, created_at timestamptz default now(), updated_at timestamptz default now(),
  unique (intern_id, attendance_date));
create table attendance_audit_logs(
  id uuid primary key default gen_random_uuid(), attendance_record_id uuid references attendance_records(id),
  administrator_id uuid references profiles(id), action text not null, previous_value jsonb, new_value jsonb,
  reason text not null, created_at timestamptz default now());
create table holidays(
  id uuid primary key default gen_random_uuid(), name text not null, description text,
  holiday_date date not null, holiday_type text not null default 'public',
  attendance_required boolean not null default false,
  is_confirmed boolean not null default true,      -- false = moon/announcement dependent
  notification_message text, created_at timestamptz default now(), updated_at timestamptz default now(),
  unique (name, holiday_date));
create table notifications(
  id uuid primary key default gen_random_uuid(), intern_id uuid not null references profiles(id) on delete cascade,
  title text not null, message text not null, notification_type text not null,
  scheduled_at timestamptz, sent_at timestamptz, delivery_status text default 'pending',
  dedupe_key text, created_at timestamptz default now(), unique (intern_id, dedupe_key));
create table notification_preferences(
  id uuid primary key default gen_random_uuid(), intern_id uuid unique references profiles(id) on delete cascade,
  push_enabled boolean default false, email_enabled boolean default false,
  work_reminders_enabled boolean default true, holiday_notifications_enabled boolean default true,
  created_at timestamptz default now(), updated_at timestamptz default now());
create table report_exports(
  id uuid primary key default gen_random_uuid(), administrator_id uuid references profiles(id),
  report_type text, date_range_start date, date_range_end date, export_format text, generated_at timestamptz default now());

-- role helpers (SECURITY DEFINER avoids recursive RLS)
create function public.my_profile_id() returns uuid language sql stable security definer set search_path=public as
$$ select id from profiles where auth_user_id = auth.uid() $$;
create function public.is_admin() returns boolean language sql stable security definer set search_path=public as
$$ select exists(select 1 from profiles where auth_user_id=auth.uid() and role<>'intern' and account_status='active') $$;

alter table profiles enable row level security; alter table attendance_records enable row level security;
alter table attendance_audit_logs enable row level security; alter table notifications enable row level security;
alter table notification_preferences enable row level security; alter table report_exports enable row level security;
alter table holidays enable row level security; alter table facilities enable row level security; alter table departments enable row level security;

-- Interns: read-only on own data. No insert/update/delete policies on attendance_records => writes only via Edge Functions (service role).
create policy prof_self on profiles for select using (auth_user_id = auth.uid() or is_admin());
create policy att_read on attendance_records for select using (intern_id = my_profile_id() or is_admin());
create policy notif_read on notifications for select using (intern_id = my_profile_id() or is_admin());
create policy pref_rw on notification_preferences for all using (intern_id = my_profile_id()) with check (intern_id = my_profile_id());
create policy audit_admin on attendance_audit_logs for select using (is_admin());
create policy export_admin on report_exports for select using (is_admin());
create policy export_admin_insert on report_exports for insert with check (is_admin());
create policy hol_read on holidays for select using (auth.uid() is not null);
create policy hol_admin on holidays for all using (is_admin()) with check (is_admin());
create policy fac_read on facilities for select using (auth.uid() is not null);
create policy dep_read on departments for select using (auth.uid() is not null);
-- Audit log is append-only
create function no_mutation() returns trigger language plpgsql as $$ begin raise exception 'audit log is immutable'; end $$;
create trigger audit_immutable before update or delete on attendance_audit_logs for each row execute function no_mutation();
-- Block role/status self-escalation
create function guard_profile() returns trigger language plpgsql as $$
begin
  if auth.uid() is not null and not is_admin() and (new.role<>old.role or new.account_status<>old.account_status or new.intern_id is distinct from old.intern_id) then
    raise exception 'not permitted'; end if; return new; end $$;
create trigger profile_guard before update on profiles for each row execute function guard_profile();
