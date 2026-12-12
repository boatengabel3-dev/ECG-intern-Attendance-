-- Migration 016: Automatic holiday wish alerts for all active interns on holidays

create or replace function public.send_holiday_wishes_for_date(
  p_date date default (now() at time zone 'UTC')::date
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_today date := (now() at time zone 'UTC')::date;
  v_target date := coalesce(p_date, v_today);
  v_total integer := 0;
  v_step integer := 0;
  h record;
  v_title text;
  v_msg text;
begin
  if auth.uid() is not null and v_target <> v_today and not public.is_admin() then
    raise exception 'Administrator privileges required to dispatch alerts for other dates.';
  end if;

  for h in
    select
      id,
      name,
      attendance_required,
      notification_message
    from public.holidays
    where holiday_date = v_target
  loop
    v_title := 'Happy ' || h.name || '!';
    v_msg := nullif(trim(coalesce(h.notification_message, '')), '');

    if v_msg is null then
      if not coalesce(h.attendance_required, false) then
        v_msg :=
          'Wishing all ECG interns a joyful, safe, and restful ' ||
          h.name ||
          '. Attendance is exempt today—enjoy your holiday!';
      else
        v_msg :=
          'Happy ' ||
          h.name ||
          ' from Electricity Company of Ghana! Wishing all interns a wonderful celebration. Please remember to mark your attendance on schedule.';
      end if;
    end if;

    insert into public.notifications (
      intern_id,
      title,
      message,
      notification_type,
      scheduled_at,
      sent_at,
      delivery_status,
      dedupe_key
    )
    select
      p.id,
      v_title,
      v_msg,
      'holiday',
      now(),
      now(),
      'in_app',
      'hol:' || h.id::text || ':day'
    from public.profiles p
    left join public.notification_preferences np
      on np.intern_id = p.id
    where p.role = 'intern'
      and p.account_status = 'active'
      and coalesce(np.holiday_notifications_enabled, true) = true
    on conflict (intern_id, dedupe_key) do nothing;

    get diagnostics v_step = row_count;
    v_total := v_total + v_step;
  end loop;

  return v_total;
end;
$$;

create or replace function public.sync_today_holiday_alerts()
returns table (
  holiday_id uuid,
  holiday_name text,
  attendance_required boolean,
  message text,
  sent_count integer
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_today date := (now() at time zone 'UTC')::date;
  v_sent integer := 0;
begin
  if auth.uid() is null then
    raise exception 'Authentication required.';
  end if;

  v_sent := public.send_holiday_wishes_for_date(v_today);

  return query
  select
    h.id,
    h.name,
    h.attendance_required,
    coalesce(
      nullif(trim(coalesce(h.notification_message, '')), ''),
      case
        when not coalesce(h.attendance_required, false) then
          'Wishing all ECG interns a joyful, safe, and restful ' ||
          h.name ||
          '. Attendance is exempt today—enjoy your holiday!'
        else
          'Happy ' ||
          h.name ||
          ' from Electricity Company of Ghana! Wishing all interns a wonderful celebration. Please remember to mark your attendance on schedule.'
      end
    ) as message,
    v_sent
  from public.holidays h
  where h.holiday_date = v_today
  order by h.name;
end;
$$;

create or replace function public.trg_fn_holiday_auto_wish()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.holiday_date = (now() at time zone 'UTC')::date then
    perform public.send_holiday_wishes_for_date(new.holiday_date);
  end if;
  return new;
end;
$$;

drop trigger if exists trg_holiday_auto_wish on public.holidays;
create trigger trg_holiday_auto_wish
after insert or update of holiday_date, name, notification_message, attendance_required
on public.holidays
for each row
execute function public.trg_fn_holiday_auto_wish();

grant execute on function public.send_holiday_wishes_for_date(date) to authenticated;
grant execute on function public.sync_today_holiday_alerts() to authenticated;

notify pgrst, 'reload schema';
