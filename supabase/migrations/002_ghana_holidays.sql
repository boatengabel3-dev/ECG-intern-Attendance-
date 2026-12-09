-- Ghana statutory holidays (Public Holidays and Commemorative Days Act, as amended by Act 1142, 2025).
-- attendance_required=false by default; admins can override per holiday.
-- is_confirmed=false => date depends on moon sighting / government announcement. Confirm each year.
insert into holidays(name,holiday_date,description,holiday_type,attendance_required,is_confirmed) values
('Constitution Day','2026-01-07','Commemorates the 1993 Constitution','public',false,true),
('Independence Day','2026-03-06','Ghana''s independence from Britain, 1957','public',false,true),
('Good Friday','2026-04-03','Christian observance','public',false,true),
('Easter Monday','2026-04-06','Christian observance','public',false,true),
('May Day','2026-05-01','International Workers'' Day','public',false,true),
('Republic Day','2026-07-01','Ghana became a republic, 1960','public',false,true),
('Founders'' Day','2026-08-04','Honours the Big Six founders','public',false,true),
('Kwame Nkrumah Memorial Day','2026-09-21','Birthday of Dr Kwame Nkrumah','commemorative',false,false),
('Farmers'' Day','2026-12-04','First Friday of December','public',false,true),
('Christmas Day','2026-12-25','Christian observance','public',false,true),
('Boxing Day','2026-12-26','Saturday; confirm any weekday in lieu','public',false,false),
('New Year''s Day','2027-01-01','','public',false,true),
('Constitution Day','2027-01-07','','public',false,true),
('Independence Day','2027-03-06','Saturday; confirm observed Monday 8 Mar','public',false,true),
('Eid ul-Fitr','2027-03-10','Tentative: depends on moon sighting','religious',false,false),
('Good Friday','2027-03-26','','public',false,true),
('Easter Monday','2027-03-29','','public',false,true),
('May Day','2027-05-01','Saturday; confirm observed Monday 3 May','public',false,true),
('Eid ul-Adha','2027-05-17','Tentative: depends on moon sighting','religious',false,false),
('Republic Day','2027-07-01','','public',false,true),
('Founders'' Day','2027-08-04','','public',false,true),
('Kwame Nkrumah Memorial Day','2027-09-21','','commemorative',false,false),
('Farmers'' Day','2027-12-03','First Friday of December','public',false,true),
('Christmas Day','2027-12-25','Saturday; confirm weekday in lieu','public',false,true),
('Boxing Day','2027-12-26','Sunday; confirm Monday 27 Dec in lieu','public',false,false)
on conflict do nothing;
