-- Additive migration: guarantee profile linking on login and auto-assign system_admin for mrkojo6957@gmail.com.

-- 1. Ensure handle_new_user links pre-existing email rows and grants system_admin to mrkojo6957@gmail.com
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  new_profile_id uuid;
  assigned_role app_role := case
    when lower(coalesce(new.email, '')) = 'mrkojo6957@gmail.com' then 'system_admin'::app_role
    else 'intern'::app_role
  end;
begin
  update public.profiles
  set
    auth_user_id = new.id,
    full_name = coalesce(
      nullif(trim(coalesce(new.raw_user_meta_data ->> 'full_name', '')), ''),
      public.profiles.full_name
    ),
    role = case
      when assigned_role <> 'intern'::app_role then assigned_role
      else public.profiles.role
    end,
    account_status = 'active'
  where auth_user_id = new.id or lower(email) = lower(new.email)
  returning id into new_profile_id;

  if new_profile_id is null then
    insert into public.profiles (auth_user_id, email, full_name, role, account_status)
    values (
      new.id,
      new.email,
      nullif(trim(coalesce(new.raw_user_meta_data ->> 'full_name', '')), ''),
      assigned_role,
      'active'
    )
    returning id into new_profile_id;
  end if;

  if new_profile_id is not null then
    insert into public.notification_preferences (intern_id)
    values (new_profile_id)
    on conflict (intern_id) do nothing;
  end if;

  return new;
end;
$$;

-- 2. Backfill / promote existing auth user mrkojo6957@gmail.com immediately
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
    update public.profiles
    set
      auth_user_id = v_user.id,
      role = 'system_admin'::app_role,
      account_status = 'active'
    where auth_user_id = v_user.id or lower(email) = 'mrkojo6957@gmail.com'
    returning id into v_profile_id;

    if v_profile_id is null then
      insert into public.profiles (auth_user_id, email, full_name, role, account_status)
      values (
        v_user.id,
        v_user.email,
        coalesce(nullif(trim(coalesce(v_user.raw_user_meta_data ->> 'full_name', '')), ''), 'System Administrator'),
        'system_admin'::app_role,
        'active'
      )
      returning id into v_profile_id;
    end if;
  end loop;
end $$;

-- 3. Safe RPC called on login to guarantee profile linkage and admin bootstrap for mrkojo6957@gmail.com
create or replace function public.ensure_my_profile()
returns table (
  id uuid,
  full_name text,
  intern_id text,
  role app_role,
  account_status text,
  facility_id uuid
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
  v_profile_id uuid;
  v_is_admin_email boolean := (v_email = 'mrkojo6957@gmail.com');
begin
  if v_uid is null then
    return;
  end if;

  update public.profiles p
  set
    auth_user_id = v_uid,
    role = case
      when v_is_admin_email then 'system_admin'::app_role
      else p.role
    end,
    account_status = case
      when v_is_admin_email or p.account_status = 'pending' then 'active'
      else p.account_status
    end
  where p.auth_user_id = v_uid or (v_email <> '' and lower(p.email) = v_email)
  returning p.id into v_profile_id;

  if v_profile_id is null and v_email <> '' then
    insert into public.profiles (auth_user_id, email, full_name, role, account_status)
    values (
      v_uid,
      v_email,
      case when v_is_admin_email then 'System Administrator' else null end,
      case when v_is_admin_email then 'system_admin'::app_role else 'intern'::app_role end,
      'active'
    )
    returning profiles.id into v_profile_id;
  end if;

  return query
  select p.id, p.full_name, p.intern_id, p.role, p.account_status, p.facility_id
  from public.profiles p
  where p.id = v_profile_id;
end;
$$;

grant execute on function public.ensure_my_profile() to authenticated;
