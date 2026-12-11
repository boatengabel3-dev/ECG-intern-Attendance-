import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, content-type, x-client-info, apikey",
};
const json = (b: unknown, s = 200) =>
  new Response(JSON.stringify(b), {
    status: s,
    headers: { ...cors, "Content-Type": "application/json" },
  });

// Ghana = UTC+0 all year; server clock is the only authority.
const DEFAULT_OPEN_TIME = "04:00";
const DEFAULT_CLOSE_TIME = "08:05";
const parseMinutes = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
};
const hav = (a: number, b: number, c: number, d: number) => {
  const r = Math.PI / 180;
  const R = 6371000;
  const dl = (c - a) * r;
  const dn = (d - b) * r;
  const x =
    Math.sin(dl / 2) ** 2 +
    Math.cos(a * r) * Math.cos(c * r) * Math.sin(dn / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });

  const url = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !anonKey || !serviceKey) {
    return json({ error: "Server configuration missing." }, 500);
  }

  const authed = createClient(url, anonKey, {
    global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
  });
  const {
    data: { user },
  } = await authed.auth.getUser();
  if (!user) return json({ error: "Please sign in again." }, 401);

  const db = createClient(url, serviceKey);
  const body = await req.json().catch(() => null);
  if (!body || !["present", "absent"].includes(body.status)) {
    return json({ error: "Invalid request." }, 400);
  }

  let { data: p } = await db
    .from("profiles")
    .select(
      "id,account_status,role,facility_id,internship_start_date,internship_end_date"
    )
    .eq("auth_user_id", user.id)
    .maybeSingle();

  if (!p && user.email) {
    const byEmail = await db
      .from("profiles")
      .select(
        "id,account_status,role,facility_id,internship_start_date,internship_end_date"
      )
      .ilike("email", user.email)
      .maybeSingle();
    p = byEmail.data;
  }

  if (!p || p.account_status !== "active" || p.role !== "intern") {
    return json({ error: "Your account is not active." }, 403);
  }

  const { data: winRow } = await db
    .from("attendance_settings")
    .select("open_time,close_time")
    .eq("id", "default")
    .maybeSingle();

  const openTime =
    typeof winRow?.open_time === "string" &&
    /^([01]\d|2[0-3]):[0-5]\d$/.test(winRow.open_time)
      ? winRow.open_time
      : DEFAULT_OPEN_TIME;
  const closeTime =
    typeof winRow?.close_time === "string" &&
    /^([01]\d|2[0-3]):[0-5]\d$/.test(winRow.close_time) &&
    winRow.close_time > openTime
      ? winRow.close_time
      : DEFAULT_CLOSE_TIME;

  const openMins = parseMinutes(openTime);
  const closeMins = parseMinutes(closeTime);

  const isOfflineQueued = body.offline_queued === true;
  const rawTs = typeof body.timestamp === "number" && isFinite(body.timestamp)
    ? body.timestamp
    : null;
  const serverNow = new Date();
  let effectiveDateObj = serverNow;
  if (isOfflineQueued && rawTs !== null) {
    const ageMs = serverNow.getTime() - rawTs;
    if (ageMs < -120_000 || ageMs > 86_400_000) {
      return json(
        { error: "Offline capture timestamp is out of range. Please submit again." },
        400
      );
    }
    effectiveDateObj = new Date(rawTs);
  }

  const today = effectiveDateObj.toISOString().slice(0, 10);
  const mins = effectiveDateObj.getUTCHours() * 60 + effectiveDateObj.getUTCMinutes();
  if (
    (p.internship_start_date && p.internship_start_date > today) ||
    (p.internship_end_date && p.internship_end_date < today)
  ) {
    return json({ error: "Your internship is not active today." }, 403);
  }
  if (mins < openMins || mins >= closeMins) {
    return json(
      { error: `Attendance is open from ${openTime} to ${closeTime} GMT only.` },
      403
    );
  }

  const { data: hol } = await db
    .from("holidays")
    .select("name")
    .eq("holiday_date", today)
    .eq("attendance_required", false)
    .limit(1);
  if (hol?.length) {
    return json(
      { error: `Today is ${hol[0].name}. Attendance is not required.` },
      409
    );
  }

  let row: Record<string, unknown> = {
    intern_id: p.id,
    facility_id: p.facility_id,
    attendance_date: today,
    recorded_at: effectiveDateObj.toISOString(),
  };

  if (body.status === "absent") {
    row = {
      ...row,
      attendance_status: "absent",
      gps_verified: false,
      absence_reason: String(body.reason ?? "").slice(0, 200) || null,
    };
  } else {
    const { latitude: la, longitude: lo, accuracy: ac, timestamp: ts } = body;
    if (
      ![la, lo, ac, ts].every((n) => typeof n === "number" && isFinite(n)) ||
      Math.abs(la) > 90 ||
      Math.abs(lo) > 180 ||
      ac <= 0
    ) {
      return json(
        { error: "Your location could not be read. Please try again." },
        400
      );
    }
    if (!isOfflineQueued && Math.abs(serverNow.getTime() - ts) > 120_000) {
      return json(
        { error: "Location reading is stale. Please try again." },
        400
      );
    }
    const { data: f } = await db
      .from("facilities")
      .select("*")
      .eq("id", p.facility_id)
      .eq("status", "active")
      .single();
    if (!f) {
      return json(
        { error: "No active facility assigned. Contact your administrator." },
        409
      );
    }
    const effectiveAccuracyLimit = Math.max(Number(f.gps_accuracy_threshold) || 60, 150);
    if (ac > effectiveAccuracyLimit) {
      return json(
        {
          error:
            "Your location could not be verified accurately. Please move to an area with a clearer GPS signal and try again.",
        },
        422
      );
    }
    const dist = hav(la, lo, f.latitude, f.longitude);
    if (dist > f.geofence_radius) {
      return json(
        {
          error:
            "You are outside the approved ECG attendance location. Please move closer to your assigned ECG facility and try again.",
        },
        422
      );
    }
    row = {
      ...row,
      attendance_status: "present",
      gps_verified: true,
      gps_accuracy: ac,
      distance_from_facility: Math.round(dist),
    };
  }

  // Unique (intern_id, attendance_date) makes concurrent/retried requests safe. Coordinates themselves are never stored.
  const { data, error } = await db
    .from("attendance_records")
    .insert(row)
    .select("attendance_status,recorded_at,attendance_date")
    .single();
  if (error?.code === "23505") {
    return json({ error: "Attendance already recorded for today." }, 409);
  }
  if (error) {
    return json({ error: "Something went wrong. Please try again." }, 500);
  }
  return json({ message: "Attendance successfully recorded.", record: data });
});
