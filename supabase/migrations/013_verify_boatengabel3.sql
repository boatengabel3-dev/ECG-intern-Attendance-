-- Migration 013: Ensure boatengabel3@gmail.com is verified/active for intern attendance
-- and add admin_set_intern_status RPC for verifying intern accounts from the Admin portal.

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
      update auth.users
      set email_confirmed_at = now()
      where id = v_user.id;
    end if;

    select p.id into v_profile_id
    from public.profiles p
    where p.auth_user_id = v_user.id or lower(p.email) = 'boatengabel3@gmail.com'
    order by (p.auth_user_id = v_user.id) desc
    limit 1;

    if v_profile_id is not null then
      update public.profiles
      set
        auth_user_id = v_user.id,
        account_status = 'active',
        role = 'intern'::app_role,
        facility_id = coalesce(facility_id, v_default_facility)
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
      )
      returning id into v_profile_id;
    end if;
  end loop;

  -- Also activate any pre-existing profile row for boatengabel3@gmail.com even before first auth lookup
  update public.profiles
  set
    account_status = 'active',
    facility_id = coalesce(facility_id, v_default_facility)
  where lower(email) = 'boatengabel3@gmail.com'
    and role = 'intern';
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

  update public.profiles
  set account_status = v_status
  where id = p_intern_id
    and role = 'intern';

  if not found then
    raise exception 'Intern profile not found.';
  end if;

  return v_status;
end;
$$;

grant execute on function public.admin_set_intern_status(uuid, text) to authenticated;

notify pgrst, 'reload schema';
