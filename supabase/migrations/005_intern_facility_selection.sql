-- Additive migration: allow interns to select/update their assigned verification facility and seed default ECG buildings if missing.

drop policy if exists prof_self_update on public.profiles;
create policy prof_self_update on public.profiles
for update
using (auth_user_id = auth.uid())
with check (auth_user_id = auth.uid());

insert into public.facilities (name, address, latitude, longitude, geofence_radius, gps_accuracy_threshold, status)
select v.name, v.address, v.latitude, v.longitude, v.geofence_radius, v.gps_accuracy_threshold, 'active'
from (
  values
    ('Electro-Volta House (Head Office)', '28th February Road, Ministries, Accra', 5.5486, -0.2007, 180, 60),
    ('Accra East Regional Office', 'Ring Road East, Osu, Accra', 5.5668, -0.1815, 160, 60),
    ('Accra West Regional Office', 'Graphic Road, South Industrial Area, Accra', 5.5579, -0.2236, 160, 60),
    ('Tema Regional Office', 'Community 1, Meridian Road, Tema', 5.6698, -0.0166, 180, 60)
) as v(name, address, latitude, longitude, geofence_radius, gps_accuracy_threshold)
where not exists (
  select 1 from public.facilities f where f.name = v.name
);
