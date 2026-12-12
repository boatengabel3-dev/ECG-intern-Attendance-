import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

// Schedule daily at 06:00 GMT via Supabase Cron. Idempotent through notifications.dedupe_key.
Deno.serve(async (req) => {
  const cronSecret = Deno.env.get("CRON_SECRET");
  if (!cronSecret || req.headers.get("Authorization") !== `Bearer ${cronSecret}`) {
    return new Response("forbidden", { status: 403 });
  }

  const url = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceKey) {
    return Response.json({ error: "Server configuration missing." }, { status: 500 });
  }

  const db = createClient(url, serviceKey);
  const d = (n: number) =>
    new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
  const { data: hols } = await db
    .from("holidays")
    .select("*")
    .in("holiday_date", [d(0), d(1)]);
  if (!hols?.length) return Response.json({ sent: 0 });

  const { data: interns } = await db
    .from("profiles")
    .select("id,notification_preferences(holiday_notifications_enabled)")
    .eq("role", "intern")
    .eq("account_status", "active");

  const rows: Record<string, unknown>[] = [];
  for (const h of hols) {
    const eve = h.holiday_date === d(1);
    const off = !h.attendance_required;
    const title = eve ? `Holiday Notice: ${h.name}` : `Happy ${h.name}!`;
    const msg =
      h.notification_message ??
      (eve
        ? `Tomorrow is ${h.name}. ${
            off
              ? "Attendance is not required."
              : "Attendance is still required, so please check your internship schedule."
          }`
        : off
          ? `Wishing all ECG interns a joyful, safe, and restful ${h.name}. Attendance is exempt today—enjoy your holiday!`
          : `Happy ${h.name} from Electricity Company of Ghana! Wishing all interns a wonderful celebration. Please remember to mark your attendance on schedule.`);

    for (const i of interns ?? []) {
      const pref = (
        i as {
          notification_preferences?: { holiday_notifications_enabled?: boolean };
        }
      ).notification_preferences;
      if (pref && pref.holiday_notifications_enabled === false) continue;
      rows.push({
        intern_id: i.id,
        title,
        message: msg,
        notification_type: "holiday",
        sent_at: new Date().toISOString(),
        delivery_status: "in_app",
        dedupe_key: `hol:${h.id}:${eve ? "eve" : "day"}`,
      });
    }
  }

  if (!rows.length) return Response.json({ sent: 0 });

  const { error } = await db
    .from("notifications")
    .upsert(rows, { onConflict: "intern_id,dedupe_key", ignoreDuplicates: true });
  return Response.json({ sent: rows.length, error: error?.message });
});
