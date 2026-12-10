-- Additive migration: add UENR Campus (Any Part) GPS location and admin_delete_station RPC.

insert into public.facilities (
  name,
  address,
  latitude,
  longitude,
  geofence_radius,
  gps_accuracy_threshold,
  status
)
select
  'UENR Campus (Any Part)',
  'Any part within UENR Sunyani main campus environment',
  7.3504,
  -2.3422,
  850,
  80,
  'active'
where not exists (
  select 1 from public.facilities where name = 'UENR Campus (Any Part)'
);

update public.facilities
set
  address = 'Any part within UENR Sunyani main campus environment',
  latitude = 7.3504,
  longitude = -2.3422,
  geofence_radius = 850,
  gps_accuracy_threshold = 80,
  status = 'active'
where name = 'UENR Campus (Any Part)';

create or replace function public.admin_delete_station(
  p_facility_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'Administrator privileges required to delete verification stations.';
  end if;

  if p_facility_id is null then
    raise exception 'Station ID is required.';
  end if;

  update public.profiles
  set facility_id = null
  where facility_id = p_facility_id;

  update public.attendance_records
  set facility_id = null
  where facility_id = p_facility_id;

  delete from public.facilities
  where id = p_facility_id;

  return found;
end;
$$;

grant execute on function public.admin_delete_station(uuid) to authenticated;

notify pgrst, 'reload schema';
