-- Additive migration: grant schema, table, sequence, and function privileges to authenticated users (RLS still enforces row access).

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

-- Ensure RLS stays enabled on all core tables
alter table public.facilities enable row level security;
alter table public.profiles enable row level security;
alter table public.attendance_records enable row level security;
alter table public.attendance_audit_logs enable row level security;
alter table public.holidays enable row level security;
alter table public.notifications enable row level security;
alter table public.notification_preferences enable row level security;
alter table public.report_exports enable row level security;
alter table public.departments enable row level security;

-- Ensure read & admin policies on facilities exist cleanly
drop policy if exists fac_read on public.facilities;
create policy fac_read on public.facilities
for select using (auth.uid() is not null);

drop policy if exists fac_admin on public.facilities;
create policy fac_admin on public.facilities
for all using (public.is_admin()) with check (public.is_admin());

-- Ensure admin read/write policy on profiles exists cleanly
drop policy if exists prof_admin_write on public.profiles;
create policy prof_admin_write on public.profiles
for all using (public.is_admin()) with check (public.is_admin());

grant execute on function public.my_profile_id() to authenticated;
grant execute on function public.is_admin() to authenticated;
grant execute on function public.admin_assign_station(uuid, uuid) to authenticated;

notify pgrst, 'reload schema';
