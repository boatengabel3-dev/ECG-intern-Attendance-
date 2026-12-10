-- Additive migration: ensure admin RLS policies and RPC for reliable station/location assignment.

-- 1. Ensure is_admin() recognizes active admin roles (by auth_user_id or JWT email) and the bootstrap admin email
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
      select 1
      from public.profiles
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

-- 2. Ensure admin write policies exist for profiles and facilities
drop policy if exists prof_admin_write on public.profiles;
create policy prof_admin_write on public.profiles
for all using (public.is_admin()) with check (public.is_admin());

drop policy if exists fac_admin on public.facilities;
create policy fac_admin on public.facilities
for all using (public.is_admin()) with check (public.is_admin());

-- 3. Ensure profile_guard allows admins to assign facility_id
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

-- 4. Safely promote mrkojo6957@gmail.com without multi-row conflicts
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
      set
        auth_user_id = v_user.id,
        role = 'system_admin'::app_role,
        account_status = 'active'
      where id = v_profile_id;
    else
      insert into public.profiles (auth_user_id, email, full_name, role, account_status)
      values (
        v_user.id,
        v_user.email,
        coalesce(nullif(trim(coalesce(v_user.raw_user_meta_data ->> 'full_name', '')), ''), 'System Administrator'),
        'system_admin'::app_role,
        'active'
      );
    end if;
  end loop;
end $$;

-- 5. Ensure the 2 approved GPS verification stations exist and are active
insert into public.facilities (name, address, latitude, longitude, geofence_radius, gps_accuracy_threshold, status)
select 'ECG Bortianor Office', 'Bortianor, Ga South Municipal, Accra', 5.5407, -0.3424, 200, 60, 'active'
where not exists (select 1 from public.facilities where name = 'ECG Bortianor Office');

insert into public.facilities (name, address, latitude, longitude, geofence_radius, gps_accuracy_threshold, status)
select 'UENR LT BLOCK', 'University of Energy and Natural Resources, Sunyani', 7.3511897, -2.3416943, 180, 60, 'active'
where not exists (select 1 from public.facilities where name = 'UENR LT BLOCK');

update public.facilities
set status = 'active'
where name in ('ECG Bortianor Office', 'UENR LT BLOCK');

-- 6. Atomic admin RPC to assign a verification station to one intern or all interns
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
    raise exception 'Administrator privileges required to assign verification stations.';
  end if;

  if not exists (
    select 1 from public.facilities where id = p_facility_id and status = 'active'
  ) then
    raise exception 'Selected verification station was not found or is inactive.';
  end if;

  if p_intern_id is not null then
    update public.profiles
    set facility_id = p_facility_id
    where id = p_intern_id;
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

grant execute on function public.admin_assign_station(uuid, uuid) to authenticated;

-- 7. Immediately refresh PostgREST schema cache so the RPC is callable right away
notify pgrst, 'reload schema';
