-- Additive migration: remove supervisor/coordinator approval gate so new intern accounts are immediately active.

alter table public.profiles
  alter column account_status set default 'active';

update public.profiles
set account_status = 'active'
where account_status = 'pending';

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
    'active'
  )
  on conflict (auth_user_id) do update
  set
    full_name = coalesce(
      nullif(trim(coalesce(new.raw_user_meta_data ->> 'full_name', '')), ''),
      public.profiles.full_name
    ),
    account_status = case
      when public.profiles.account_status = 'pending' then 'active'
      else public.profiles.account_status
    end
  returning id into new_profile_id;

  if new_profile_id is not null then
    insert into public.notification_preferences (intern_id)
    values (new_profile_id)
    on conflict (intern_id) do nothing;
  end if;

  return new;
end;
$$;
