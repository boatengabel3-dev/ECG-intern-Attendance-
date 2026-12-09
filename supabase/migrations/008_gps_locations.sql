-- Additive migration: activate only the 2 approved GPS verification locations (ECG Bortianor Office and UENR LT BLOCK).

update public.facilities
set status = 'inactive'
where name not in ('ECG Bortianor Office', 'UENR LT BLOCK');

update public.facilities
set
  address = 'Bortianor, Ga South Municipal, Accra',
  latitude = 5.5407,
  longitude = -0.3424,
  geofence_radius = 200,
  gps_accuracy_threshold = 60,
  status = 'active'
where name = 'ECG Bortianor Office';

insert into public.facilities (name, address, latitude, longitude, geofence_radius, gps_accuracy_threshold, status)
select 'ECG Bortianor Office', 'Bortianor, Ga South Municipal, Accra', 5.5407, -0.3424, 200, 60, 'active'
where not exists (select 1 from public.facilities where name = 'ECG Bortianor Office');

update public.facilities
set
  address = 'University of Energy and Natural Resources, Sunyani',
  latitude = 7.3511897,
  longitude = -2.3416943,
  geofence_radius = 180,
  gps_accuracy_threshold = 60,
  status = 'active'
where name = 'UENR LT BLOCK';

insert into public.facilities (name, address, latitude, longitude, geofence_radius, gps_accuracy_threshold, status)
select 'UENR LT BLOCK', 'University of Energy and Natural Resources, Sunyani', 7.3511897, -2.3416943, 180, 60, 'active'
where not exists (select 1 from public.facilities where name = 'UENR LT BLOCK');
