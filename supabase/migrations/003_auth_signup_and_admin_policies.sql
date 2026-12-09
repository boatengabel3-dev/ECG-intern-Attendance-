-- Additive migration: auth sign-up profile trigger, admin RLS policies for corrections/audit/facilities, indexes, and updated_at triggers.

-- 1. Performance indexes for RLS lookups and dashboard queries
create index if not exists idx_profiles_auth_user on public.profiles(auth_user_id);
create index if not exists idx_profiles_role_status on public.profiles(role, account_status);
create index if not exists idx_attendance_date on public.attendance_records(attendance_date);
create index if not exists idx_attendance_intern_date on public.attendance_records(intern_id, attendance_date desc);
create index if not exists idx_notifications_intern_created on public.notifications(intern_id, created_at desc);
create index if not exists idx_holidays_date on public.holidays(holiday_date);

-- 2. Automatic updated_at maintenance
create or replace function public.touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_facilities_updated_at on public.facilities;
create trigger trg_facilities_updated_at before update on public.facilities
for each row execute function public.touch_updated_at();

drop trigger if exists trg_profiles_updated_at on public.profiles;
create trigger trg_profiles_updated_at before update on public.profiles
for each row execute function public.touch_updated_at();

drop trigger if exists trg_attendance_updated_at on public.attendance_records;
create trigger trg_attendance_updated_at before update on public.attendance_records
for each row execute function public.touch_updated_at();

drop trigger if exists trg_holidays_updated_at on public.holidays;
create trigger trg_holidays_updated_at before update on public.holidays
for each row execute function public.touch_updated_at();

drop trigger if exists trg_prefs_updated_at on public.notification_preferences;
create trigger trg_prefs_updated_at before update on public.notification_preferences
for each row execute function public.touch_updated_at();

-- 3. Auto-provision pending intern profile & preferences when a user signs up via Supabase Auth
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  new_profile_id uuid;
begin
  insert into public.profiles (auth_user_id, email, full_name, role, account_status)
  values (
    new.id,
    new.email,
    nullif(trim(coalesce(new.raw_user_meta_data ->> 'full_name', '')), ''),
    'intern',
    'pending'
  )
  on conflict (auth_user_id) do nothing
  returning id into new_profile_id;

  if new_profile_id is not null then
    insert into public.notification_preferences (intern_id)
    values (new_profile_id)
    on conflict (intern_id) do nothing;
  end if;

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
after insert on auth.users
for each row execute function public.handle_new_user();

-- 4. Missing admin RLS write policies required by AdminDashboard corrections, audit logging, and management
drop policy if exists prof_admin_write on public.profiles;
create policy prof_admin_write on public.profiles
for all using (is_admin()) with check (is_admin());

drop policy if exists att_admin_update on public.attendance_records;
create policy att_admin_update on public.attendance_records
for update using (is_admin()) with check (is_admin());

drop policy if exists audit_admin_insert on public.attendance_audit_logs;
create policy audit_admin_insert on public.attendance_audit_logs
for insert with check (is_admin());

drop policy if exists notif_admin_insert on public.notifications;
create policy notif_admin_insert on public.notifications
for insert with check (is_admin());

drop policy if exists fac_admin on public.facilities;
create policy fac_admin on public.facilities
for all using (is_admin()) with check (is_admin());

drop policy if exists dep_admin on public.departments;
create policy dep_admin on public.departments
for all using (is_admin()) with check (is_admin());
