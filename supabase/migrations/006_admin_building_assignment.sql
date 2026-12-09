-- Additive migration: restrict verification building selection (facility_id) to active admins/coordinators only.

-- 1. Remove intern self-update policy on profiles so interns cannot alter their assigned verification facility.
drop policy if exists prof_self_update on public.profiles;

-- 2. Harden guard_profile trigger so non-admins cannot modify facility_id, role, account_status, or intern_id.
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
