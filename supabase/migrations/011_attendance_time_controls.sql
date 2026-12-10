-- Additive migration: configurable daily attendance window schedule & admin time correction permissions.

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

-- Ensure admins can also insert/update attendance records and log audit corrections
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

  select id into v_admin_id
  from public.profiles
  where auth_user_id = auth.uid()
  limit 1;

  insert into public.attendance_settings (id, open_time, close_time, updated_by, updated_at)
  values ('default', v_open, v_close, v_admin_id, now())
  on conflict (id) do update
  set
    open_time = excluded.open_time,
    close_time = excluded.close_time,
    updated_by = excluded.updated_by,
    updated_at = now();

  return query
  select s.open_time, s.close_time, s.updated_at
  from public.attendance_settings s
  where s.id = 'default';
end;
$$;

grant execute on function public.admin_update_attendance_window(text, text) to authenticated;

notify pgrst, 'reload schema';
