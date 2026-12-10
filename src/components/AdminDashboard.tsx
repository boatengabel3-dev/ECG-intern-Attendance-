import { useCallback, useEffect, useMemo, useState } from "react";
import { sb } from "../supabase";
import type { AttendanceRecord, Facility, InternRosterItem } from "../types";
import { BuildingIcon, CalendarEmptyIcon, MapPinIcon } from "./Icons";
import {
  Modal,
  SkeletonStatsRow,
  SkeletonTable,
  StatusBadge,
} from "./MotionPrimitives";

const ADMIN_BOOTSTRAP_SQL = `-- Run in Supabase SQL Editor to grant table permissions, enable admin station assignment & configure GPS stations
grant usage on schema public to anon, authenticated;
grant select on table public.facilities, public.holidays, public.departments to anon;
grant select, insert, update, delete on table
  public.facilities,
  public.profiles,
  public.attendance_records,
  public.attendance_audit_logs,
  public.holidays,
  public.notifications,
  public.notification_preferences,
  public.report_exports,
  public.departments
to authenticated;
grant usage, select on all sequences in schema public to authenticated;

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select
    lower(coalesce(auth.jwt() ->> 'email', '')) = 'mrkojo6957@gmail.com'
    or exists (
      select 1 from public.profiles
      where (
        auth_user_id = auth.uid()
        or (
          coalesce(auth.jwt() ->> 'email', '') <> ''
          and lower(email) = lower(auth.jwt() ->> 'email')
        )
      )
      and role <> 'intern'
      and account_status = 'active'
    );
$$;

drop policy if exists prof_self on public.profiles;
create policy prof_self on public.profiles
for select using (auth_user_id = auth.uid() or public.is_admin());

drop policy if exists prof_admin_write on public.profiles;
create policy prof_admin_write on public.profiles
for all using (public.is_admin()) with check (public.is_admin());

drop policy if exists fac_read on public.facilities;
create policy fac_read on public.facilities
for select using (auth.uid() is not null);

drop policy if exists fac_admin on public.facilities;
create policy fac_admin on public.facilities
for all using (public.is_admin()) with check (public.is_admin());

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

do $$
declare
  v_user record;
  v_profile_id uuid;
begin
  for v_user in
    select id, email, raw_user_meta_data
    from auth.users
    where lower(email) = 'mrkojo6957@gmail.com'
  loop
    select p.id into v_profile_id
    from public.profiles p
    where p.auth_user_id = v_user.id or lower(p.email) = lower(v_user.email)
    order by (p.auth_user_id = v_user.id) desc
    limit 1;

    if v_profile_id is not null then
      update public.profiles
      set auth_user_id = v_user.id, role = 'system_admin'::app_role, account_status = 'active'
      where id = v_profile_id;
    else
      insert into public.profiles (auth_user_id, email, full_name, role, account_status)
      values (v_user.id, v_user.email, 'System Administrator', 'system_admin'::app_role, 'active');
    end if;
  end loop;
end $$;

insert into public.facilities (name, address, latitude, longitude, geofence_radius, gps_accuracy_threshold, status)
select 'ECG Bortianor Office', 'Bortianor, Ga South Municipal, Accra', 5.5407, -0.3424, 200, 60, 'active'
where not exists (select 1 from public.facilities where name = 'ECG Bortianor Office');

insert into public.facilities (name, address, latitude, longitude, geofence_radius, gps_accuracy_threshold, status)
select 'UENR LT BLOCK', 'University of Energy and Natural Resources, Sunyani', 7.3511897, -2.3416943, 180, 60, 'active'
where not exists (select 1 from public.facilities where name = 'UENR LT BLOCK');

update public.facilities set status = 'active'
where name in ('ECG Bortianor Office', 'UENR LT BLOCK');

create or replace function public.admin_assign_station(
  p_facility_id uuid,
  p_intern_id uuid default null
)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_updated int := 0;
  v_jwt_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
begin
  if not public.is_admin() then
    raise exception 'Administrator privileges required.';
  end if;

  if not exists (
    select 1 from public.facilities where id = p_facility_id and status = 'active'
  ) then
    raise exception 'Selected station is missing or inactive.';
  end if;

  if p_intern_id is not null then
    update public.profiles set facility_id = p_facility_id where id = p_intern_id;
    get diagnostics v_updated = row_count;
  else
    update public.profiles
    set facility_id = p_facility_id
    where account_status <> 'suspended'
      and (
        role = 'intern'
        or auth_user_id = auth.uid()
        or (v_jwt_email <> '' and lower(email) = v_jwt_email)
      );
    get diagnostics v_updated = row_count;
  end if;

  return v_updated;
end;
$$;

grant execute on function public.is_admin() to authenticated;
grant execute on function public.admin_assign_station(uuid, uuid) to authenticated;

notify pgrst, 'reload schema';`;

const APPROVED_STATION_SEEDS = [
  {
    previewId: "fac-bortianor",
    name: "ECG Bortianor Office",
    address: "Bortianor, Ga South Municipal, Accra",
    latitude: 5.5407,
    longitude: -0.3424,
    geofence_radius: 200,
    gps_accuracy_threshold: 60,
    status: "active",
  },
  {
    previewId: "fac-uenr-lt",
    name: "UENR LT BLOCK",
    address: "University of Energy and Natural Resources, Sunyani",
    latitude: 7.3511897,
    longitude: -2.3416943,
    geofence_radius: 180,
    gps_accuracy_threshold: 60,
    status: "active",
  },
];

const PREVIEW_FACILITIES: Facility[] = APPROVED_STATION_SEEDS.map((s) => ({
  id: s.previewId,
  name: s.name,
  address: s.address,
  geofence_radius: s.geofence_radius,
  status: s.status,
}));

const fmtTime = (s: string) =>
  new Date(s).toLocaleTimeString("en-GB", {
    timeZone: "Africa/Accra",
    hour: "2-digit",
    minute: "2-digit",
  }) + " GMT";

function sanitizeCsvCell(value: unknown): string {
  const raw = String(value ?? "");
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function AdminDashboard({
  adminProfileId,
  previewMode = false,
  dbAdminSynced = true,
  previewFacilityId,
  onPreviewFacilityChange,
  onRefreshProfile,
  onToast,
}: {
  adminProfileId: string;
  previewMode?: boolean;
  dbAdminSynced?: boolean;
  previewFacilityId?: string | null;
  onPreviewFacilityChange?: (facilityId: string) => void;
  onRefreshProfile?: () => Promise<void>;
  onToast: (kind: "success" | "error" | "info", text: string) => void;
}) {
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const todayIso = useMemo(() => new Date().toISOString().slice(0, 10), []);
  const [rows, setRows] = useState<AttendanceRecord[]>([]);
  const [totalInterns, setTotalInterns] = useState(0);
  const [facilities, setFacilities] = useState<Facility[]>(
    previewMode ? PREVIEW_FACILITIES : []
  );
  const [interns, setInterns] = useState<InternRosterItem[]>(() =>
    previewMode
      ? [
          {
            id: "preview-intern-1",
            full_name: "Preview User",
            intern_id: "ECG-PREVIEW",
            email: "intern@ecggh.com",
            facility_id: previewFacilityId ?? "fac-bortianor",
            account_status: "active",
          },
        ]
      : []
  );
  const [bulkFacilityId, setBulkFacilityId] = useState<string>(
    previewMode ? (previewFacilityId ?? "fac-bortianor") : ""
  );
  const [bulkAssignBusy, setBulkAssignBusy] = useState(false);
  const [savingInternId, setSavingInternId] = useState<string | null>(null);
  const [seedBusy, setSeedBusy] = useState(false);
  const [recheckBusy, setRecheckBusy] = useState(false);
  const [stationError, setStationError] = useState<string | null>(null);

  const [loading, setLoading] = useState(!previewMode);
  const [search, setSearch] = useState("");
  const [exportBusy, setExportBusy] = useState(false);

  // Track chart animation once per data-date retrieval (never re-animates on search typing)
  const [chartBatchKey, setChartBatchKey] = useState(0);

  // Correction modal state
  const [editingRow, setEditingRow] = useState<AttendanceRecord | null>(null);
  const [editStatus, setEditStatus] = useState("excused");
  const [editReason, setEditReason] = useState("");
  const [editBusy, setEditBusy] = useState(false);

  // Add holiday modal state
  const [holidayModalOpen, setHolidayModalOpen] = useState(false);
  const [holidayName, setHolidayName] = useState("");
  const [holidayDate, setHolidayDate] = useState(date);
  const [holidayReq, setHolidayReq] = useState(false);
  const [holidayBusy, setHolidayBusy] = useState(false);

  // Add station modal state
  const [stationModalOpen, setStationModalOpen] = useState(false);
  const [stationName, setStationName] = useState("");
  const [stationAddress, setStationAddress] = useState("");
  const [stationLat, setStationLat] = useState("5.5407");
  const [stationLng, setStationLng] = useState("-0.3424");
  const [stationRadius, setStationRadius] = useState("200");
  const [stationBusy, setStationBusy] = useState(false);

  const fetchDay = useCallback(async () => {
    if (!sb) {
      setRows([]);
      setFacilities(PREVIEW_FACILITIES);
      setTotalInterns(1);
      setBulkFacilityId((prev) => prev || previewFacilityId || "fac-bortianor");
      setLoading(false);
      return;
    }

    setLoading(true);
    setStationError(null);
    const [recordsRes, internsRes, facRes] = await Promise.all([
      sb
        .from("attendance_records")
        .select(
          "id,attendance_date,attendance_status,recorded_at,gps_verified,administrative_notes,profiles(intern_id,full_name)"
        )
        .eq("attendance_date", date),
      sb
        .from("profiles")
        .select("id,full_name,intern_id,email,facility_id,account_status")
        .eq("role", "intern")
        .order("full_name"),
      sb
        .from("facilities")
        .select("id,name,address,geofence_radius,status")
        .eq("status", "active")
        .order("name"),
    ]);

    const allInterns = (internsRes.data as InternRosterItem[] | null) ?? [];
    const internList = allInterns.filter((i) => i.account_status !== "suspended");
    const facList = (facRes.data as Facility[] | null) ?? [];

    if (facRes.error) {
      setStationError(
        `Unable to load stations: ${facRes.error.message}. Click Copy Setup SQL, run it in your Supabase SQL Editor, then click Re-check Database.`
      );
    } else if (internsRes.error) {
      setStationError(
        `Unable to load intern roster: ${internsRes.error.message}. Click Copy Setup SQL, run it in your Supabase SQL Editor, then click Re-check Database.`
      );
    }

    setRows((recordsRes.data as unknown as AttendanceRecord[] | null) ?? []);
    setInterns(internList);
    setTotalInterns(internList.length);
    setFacilities(facList);
    if (facList.length > 0) {
      setBulkFacilityId((prev) => {
        if (facList.some((f) => f.id === prev)) return prev;
        if (previewFacilityId && facList.some((f) => f.id === previewFacilityId)) {
          return previewFacilityId;
        }
        return facList[0].id;
      });
    } else {
      setBulkFacilityId("");
    }
    setLoading(false);
    setChartBatchKey((k) => k + 1);
  }, [date, previewFacilityId]);

  useEffect(() => {
    void fetchDay();
  }, [fetchDay]);

  const handleRecheckDatabase = async () => {
    if (recheckBusy) return;
    setRecheckBusy(true);
    if (onRefreshProfile) {
      await onRefreshProfile();
    }
    await fetchDay();
    setRecheckBusy(false);
    onToast("info", "Database permissions and station list refreshed.");
  };

  const countByStatus = useCallback(
    (s: string) => rows.filter((r) => r.attendance_status === s).length,
    [rows]
  );

  const presentCount = countByStatus("present");
  const lateCount = countByStatus("late");
  const absentCount = countByStatus("absent");
  const notRecordedCount = Math.max(totalInterns - rows.length, 0);
  const attendancePct = totalInterns
    ? Math.round(((presentCount + lateCount) / totalInterns) * 100)
    : 0;

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((r) =>
      `${r.profiles?.full_name ?? ""} ${r.profiles?.intern_id ?? ""}`
        .toLowerCase()
        .includes(q)
    );
  }, [rows, search]);

  const selectedBulkFacility = useMemo(
    () => facilities.find((f) => f.id === bulkFacilityId) ?? null,
    [facilities, bulkFacilityId]
  );

  const missingApprovedStations = useMemo(
    () =>
      APPROVED_STATION_SEEDS.filter(
        (seed) =>
          !facilities.some(
            (f) => f.name.trim().toLowerCase() === seed.name.toLowerCase()
          )
      ),
    [facilities]
  );

  const handleLoadApprovedStations = async () => {
    if (seedBusy) return;
    if (previewMode || !sb) {
      setFacilities(PREVIEW_FACILITIES);
      setBulkFacilityId((prev) => prev || PREVIEW_FACILITIES[0].id);
      onToast("success", "Approved ECG stations loaded.");
      return;
    }

    setSeedBusy(true);
    setStationError(null);

    let firstNewId: string | null = null;
    for (const seed of missingApprovedStations) {
      const { data: existing } = await sb
        .from("facilities")
        .select("id")
        .eq("name", seed.name)
        .maybeSingle();

      if (existing?.id) {
        const { error: reactivateErr } = await sb
          .from("facilities")
          .update({
            status: "active",
            address: seed.address,
            latitude: seed.latitude,
            longitude: seed.longitude,
            geofence_radius: seed.geofence_radius,
            gps_accuracy_threshold: seed.gps_accuracy_threshold,
          })
          .eq("id", existing.id)
          .select("id");
        if (reactivateErr) {
          setSeedBusy(false);
          setStationError(reactivateErr.message);
          onToast("error", `Station permission error: ${reactivateErr.message}`);
          return;
        }
        firstNewId ??= existing.id as string;
      } else {
        const { data: inserted, error: insertErr } = await sb
          .from("facilities")
          .insert({
            name: seed.name,
            address: seed.address,
            latitude: seed.latitude,
            longitude: seed.longitude,
            geofence_radius: seed.geofence_radius,
            gps_accuracy_threshold: seed.gps_accuracy_threshold,
            status: "active",
          })
          .select("id")
          .maybeSingle();
        if (insertErr) {
          setSeedBusy(false);
          setStationError(
            `${insertErr.message}. Copy and run the Setup SQL in Supabase SQL Editor if RLS blocks facility inserts.`
          );
          onToast("error", `Could not add station: ${insertErr.message}`);
          return;
        }
        if (inserted?.id) {
          firstNewId ??= inserted.id as string;
        }
      }
    }

    await fetchDay();
    if (firstNewId) {
      setBulkFacilityId(firstNewId);
    }
    setSeedBusy(false);
    onToast("success", "Approved GPS verification stations are ready.");
  };

  const handleAddStation = async () => {
    if (stationBusy) return;
    const name = stationName.trim();
    const address = stationAddress.trim();
    const lat = Number(stationLat);
    const lng = Number(stationLng);
    const radius = Number(stationRadius);

    if (!name) {
      onToast("error", "Enter a station or building name.");
      return;
    }
    if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
      onToast("error", "Enter a valid latitude between -90 and 90.");
      return;
    }
    if (!Number.isFinite(lng) || lng < -180 || lng > 180) {
      onToast("error", "Enter a valid longitude between -180 and 180.");
      return;
    }
    if (!Number.isFinite(radius) || radius < 20) {
      onToast("error", "Enter a geofence radius of at least 20 meters.");
      return;
    }

    if (previewMode || !sb) {
      const nextId = `fac-${Date.now()}`;
      const newFac: Facility = {
        id: nextId,
        name,
        address: address || null,
        geofence_radius: Math.round(radius),
        status: "active",
      };
      setFacilities((prev) => [...prev, newFac]);
      setBulkFacilityId(nextId);
      setStationModalOpen(false);
      setStationName("");
      setStationAddress("");
      onToast("success", `Station "${name}" added.`);
      return;
    }

    setStationBusy(true);
    setStationError(null);
    const { data, error } = await sb
      .from("facilities")
      .insert({
        name,
        address: address || null,
        latitude: lat,
        longitude: lng,
        geofence_radius: Math.round(radius),
        gps_accuracy_threshold: 60,
        status: "active",
      })
      .select("id")
      .maybeSingle();
    setStationBusy(false);

    if (error || !data?.id) {
      const msg = error?.message ?? "Station insert blocked by database policy.";
      setStationError(msg);
      onToast("error", `Unable to add station: ${msg}`);
      return;
    }

    setStationModalOpen(false);
    setStationName("");
    setStationAddress("");
    await fetchDay();
    setBulkFacilityId(data.id as string);
    onToast("success", `Station "${name}" added for GPS verification.`);
  };

  const handleAssignAllInterns = async () => {
    if (!bulkFacilityId || bulkAssignBusy) return;
    const chosen = facilities.find((f) => f.id === bulkFacilityId);
    if (!chosen) {
      onToast("error", "Select a valid verification station first.");
      return;
    }

    if (previewMode || !sb) {
      setInterns((prev) =>
        prev.map((item) => ({ ...item, facility_id: bulkFacilityId }))
      );
      onPreviewFacilityChange?.(bulkFacilityId);
      onToast(
        "success",
        `Verification station set to ${chosen.name} for all interns.`
      );
      return;
    }

    setBulkAssignBusy(true);
    setStationError(null);

    // 1. Try atomic RPC first
    const { data: rpcCount, error: rpcError } = await sb.rpc(
      "admin_assign_station",
      {
        p_facility_id: bulkFacilityId,
        p_intern_id: null,
      }
    );

    if (rpcError || (typeof rpcCount === "number" && rpcCount === 0)) {
      // 2. Direct update fallback using both auth_user_id and role='intern'
      const { data: userData } = await sb.auth.getUser();
      const authUid = userData.user?.id ?? null;

      const [internUpdate, selfUpdate] = await Promise.all([
        sb
          .from("profiles")
          .update({ facility_id: bulkFacilityId })
          .eq("role", "intern")
          .neq("account_status", "suspended")
          .select("id,facility_id"),
        authUid
          ? sb
              .from("profiles")
              .update({ facility_id: bulkFacilityId })
              .eq("auth_user_id", authUid)
              .select("id,facility_id")
          : Promise.resolve({ data: null, error: null }),
      ]);

      const err = internUpdate.error ?? selfUpdate.error;
      const updatedRows =
        (internUpdate.data?.length ?? 0) + (selfUpdate.data?.length ?? 0);

      if (err || updatedRows === 0) {
        setBulkAssignBusy(false);
        const detail =
          err?.message ??
          rpcError?.message ??
          "Supabase blocked the update (0 rows updated). Copy and run the updated Setup SQL in Supabase SQL Editor, then click Re-check Database.";
        setStationError(detail);
        onToast("error", detail);
        return;
      }
    }

    // 3. Verify directly from Supabase instead of trusting optimistic state
    const verifyRes = await sb
      .from("profiles")
      .select("id,full_name,intern_id,email,facility_id,account_status")
      .eq("role", "intern")
      .order("full_name");

    if (onRefreshProfile) {
      await onRefreshProfile();
    } else {
      onPreviewFacilityChange?.(bulkFacilityId);
    }

    if (verifyRes.data) {
      const verifiedList = (verifyRes.data as InternRosterItem[]).filter(
        (i) => i.account_status !== "suspended"
      );
      setInterns(verifiedList);
      setTotalInterns(verifiedList.length);

      const unupdated = verifiedList.filter(
        (i) => i.facility_id !== bulkFacilityId
      );
      if (unupdated.length > 0) {
        setBulkAssignBusy(false);
        const detail =
          "Database permissions prevented saving facility_id for one or more interns. Copy the Setup SQL below and run it in your Supabase SQL Editor.";
        setStationError(detail);
        onToast("error", detail);
        return;
      }
    } else {
      setInterns((prev) =>
        prev.map((item) => ({ ...item, facility_id: bulkFacilityId }))
      );
    }

    setBulkAssignBusy(false);
    onToast("success", `Verification station assigned: ${chosen.name}.`);
  };

  const handleAssignInternBuilding = async (
    internProfileId: string,
    facilityId: string
  ) => {
    if (!facilityId || savingInternId) return;
    const chosen = facilities.find((f) => f.id === facilityId);
    if (!chosen) {
      onToast("error", "Select a valid verification station.");
      return;
    }

    if (previewMode || !sb) {
      setInterns((prev) =>
        prev.map((item) =>
          item.id === internProfileId ? { ...item, facility_id: facilityId } : item
        )
      );
      onPreviewFacilityChange?.(facilityId);
      onToast("success", `Updated verification station to ${chosen.name}.`);
      return;
    }

    setSavingInternId(internProfileId);
    setStationError(null);

    const { data: rpcCount, error: rpcError } = await sb.rpc(
      "admin_assign_station",
      {
        p_facility_id: facilityId,
        p_intern_id: internProfileId,
      }
    );

    if (rpcError || (typeof rpcCount === "number" && rpcCount === 0)) {
      const { data: updatedRows, error } = await sb
        .from("profiles")
        .update({ facility_id: facilityId })
        .eq("id", internProfileId)
        .select("id,facility_id");

      const persisted = updatedRows?.[0]?.facility_id === facilityId;
      if (error || !persisted) {
        setSavingInternId(null);
        const detail =
          error?.message ??
          rpcError?.message ??
          "Database permission blocked this assignment. Copy and run the Setup SQL in Supabase SQL Editor.";
        setStationError(detail);
        onToast("error", detail);
        return;
      }
    }

    // Confirm saved value from database
    const { data: checkRow } = await sb
      .from("profiles")
      .select("id,facility_id")
      .eq("id", internProfileId)
      .maybeSingle();

    setSavingInternId(null);

    if (checkRow && checkRow.facility_id !== facilityId) {
      const detail =
        "Station assignment did not persist in Supabase. Copy and run the updated Setup SQL in Supabase SQL Editor.";
      setStationError(detail);
      onToast("error", detail);
      return;
    }

    setInterns((prev) =>
      prev.map((item) =>
        item.id === internProfileId ? { ...item, facility_id: facilityId } : item
      )
    );
    if (internProfileId === adminProfileId) {
      onPreviewFacilityChange?.(facilityId);
    }
    onToast("success", `Assigned ${chosen.name} for GPS verification.`);
  };

  const handleExportCsv = async () => {
    if (exportBusy) return;
    setExportBusy(true);

    const lines = [
      ["Intern ID", "Name", "Date", "Status", "Recorded", "GPS verified"],
      ...rows.map((r) => [
        r.profiles?.intern_id,
        r.profiles?.full_name,
        r.attendance_date,
        r.attendance_status,
        r.recorded_at,
        r.gps_verified,
      ]),
    ];

    const blob = new Blob(
      [lines.map((line) => line.map((c) => sanitizeCsvCell(c)).join(",")).join("\n")],
      { type: "text/csv;charset=utf-8" }
    );
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `attendance-${date}.csv`;
    link.click();
    URL.revokeObjectURL(url);

    if (sb) {
      await sb.from("report_exports").insert({
        administrator_id: adminProfileId,
        report_type: "daily",
        date_range_start: date,
        date_range_end: date,
        export_format: "csv",
      });
    }

    setExportBusy(false);
    onToast("success", `Attendance report exported for ${date}.`);
  };

  const handleSaveCorrection = async () => {
    if (!editingRow || editBusy) return;
    if (!editReason.trim()) {
      onToast("error", "Provide an audit reason for this correction.");
      return;
    }

    if (previewMode || !sb || !editingRow.id) {
      setEditingRow(null);
      onToast("info", "Corrections require an active Supabase connection.");
      return;
    }

    setEditBusy(true);
    const { error } = await sb
      .from("attendance_records")
      .update({
        attendance_status: editStatus,
        administrative_notes: editReason.trim(),
      })
      .eq("id", editingRow.id);

    if (!error) {
      await sb.from("attendance_audit_logs").insert({
        attendance_record_id: editingRow.id,
        administrator_id: adminProfileId,
        action: "status_correction",
        previous_value: { attendance_status: editingRow.attendance_status },
        new_value: { attendance_status: editStatus },
        reason: editReason.trim(),
      });
    }

    setEditBusy(false);
    if (error) {
      onToast("error", "Unable to update attendance record.");
      return;
    }

    setEditingRow(null);
    setEditReason("");
    await fetchDay();
    onToast("success", "Attendance correction saved.");
  };

  const handleAddHoliday = async () => {
    if (holidayBusy) return;
    if (!holidayName.trim() || !holidayDate) {
      onToast("error", "Enter both a holiday name and date.");
      return;
    }

    if (previewMode || !sb) {
      setHolidayModalOpen(false);
      onToast("info", "Adding holidays requires an active Supabase connection.");
      return;
    }

    setHolidayBusy(true);
    const { error } = await sb.from("holidays").insert({
      name: holidayName.trim(),
      holiday_date: holidayDate,
      attendance_required: holidayReq,
      is_confirmed: true,
    });
    setHolidayBusy(false);

    if (error) {
      onToast("error", "Could not save holiday entry.");
      return;
    }

    setHolidayModalOpen(false);
    setHolidayName("");
    onToast("success", `Holiday "${holidayName.trim()}" added.`);
  };

  const copySetupSql = () => {
    void navigator.clipboard
      ?.writeText(ADMIN_BOOTSTRAP_SQL)
      .then(() =>
        onToast("success", "Updated Admin & Station Setup SQL copied to clipboard.")
      )
      .catch(() => onToast("error", "Could not copy SQL automatically."));
  };

  const chartDenominator = Math.max(totalInterns, rows.length, 1);
  const chartBars = [
    { label: "Present", value: presentCount, color: "var(--ok-accent)" },
    { label: "Late", value: lateCount, color: "var(--warn-accent)" },
    { label: "Absent", value: absentCount, color: "var(--err-accent)" },
    { label: "Not recorded", value: notRecordedCount, color: "#94A3B8" },
  ];

  return (
    <div className="dash-stagger formal-page-stack">
      <div className="page-header" style={{ marginBottom: 4 }}>
        <div>
          <p className="formal-kicker">Admin</p>
          <h1>Daily Attendance Overview</h1>
          <p className="muted" style={{ margin: 0 }}>
            Manage daily attendance, station assignments, and CSV exports.
          </p>
        </div>

        <div className="toolbar-group">
          <div className="admin-date-wrap">
            <label className="sr-only" htmlFor="admin-date">
              Attendance date
            </label>
            <input
              id="admin-date"
              type="date"
              className="input-control"
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </div>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => {
              setHolidayDate(date);
              setHolidayModalOpen(true);
            }}
          >
            Add holiday
          </button>
          <button
            type="button"
            className="btn"
            disabled={exportBusy}
            onClick={() => void handleExportCsv()}
          >
            {exportBusy && <span className="spinner" aria-hidden="true" />}
            <span>{exportBusy ? "Exporting..." : "Export CSV"}</span>
          </button>
        </div>
      </div>

      {!previewMode && (!dbAdminSynced || stationError) && (
        <div
          className="inline-alert is-error"
          style={{
            marginBottom: 0,
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
          }}
        >
          <span style={{ flex: "1 1 260px" }}>
            {stationError
              ? stationError
              : "Database admin permissions are not yet active in Supabase. Paste and run the updated Setup SQL in your Supabase SQL Editor, then click Re-check Database."}
          </span>
          <div className="admin-station-meta-actions">
            <button
              type="button"
              className="btn btn-secondary btn-compact"
              onClick={copySetupSql}
            >
              Copy Setup SQL
            </button>
            <button
              type="button"
              className="btn btn-compact"
              disabled={recheckBusy}
              onClick={() => void handleRecheckDatabase()}
            >
              {recheckBusy ? "Checking..." : "Re-check Database"}
            </button>
          </div>
        </div>
      )}

      {loading ? (
        <>
          <SkeletonStatsRow count={6} />
          <SkeletonTable rows={6} />
        </>
      ) : (
        <>
          <div className="stats-grid" style={{ marginBottom: 0 }}>
            <div className="stat-card">
              <div className="stat-label">Active interns</div>
              <div className="stat-value">{totalInterns}</div>
            </div>
            <div className="stat-card">
              <div className="stat-label">Present</div>
              <div className="stat-value">{presentCount}</div>
            </div>
            <div className="stat-card">
              <div className="stat-label">Late</div>
              <div className="stat-value">{lateCount}</div>
            </div>
            <div className="stat-card">
              <div className="stat-label">Absent</div>
              <div className="stat-value">{absentCount}</div>
            </div>
            <div className="stat-card">
              <div className="stat-label">Not recorded</div>
              <div className="stat-value">{notRecordedCount}</div>
            </div>
            <div className="stat-card">
              <div className="stat-label">Attendance rate</div>
              <div className="stat-value">{attendancePct}%</div>
            </div>
          </div>

          {/* Admin Verification Building Selection Panel */}
          <section
            className="card"
            style={{ marginBottom: 0 }}
            aria-label="Verification building assignment"
          >
            <div className="building-verifier-head" style={{ marginBottom: 14 }}>
              <div>
                <h2 style={{ marginBottom: 4, display: "flex", alignItems: "center", gap: 8 }}>
                  <BuildingIcon />
                  <span>GPS Verification Building Control</span>
                </h2>
                <p className="muted" style={{ margin: 0 }}>
                  Choose the approved ECG station used for intern GPS check-in verification
                </p>
              </div>
              <div className="admin-station-meta-actions">
                {selectedBulkFacility && (
                  <span className="building-radius-meta mono">
                    {selectedBulkFacility.geofence_radius}m perimeter
                  </span>
                )}
                <button
                  type="button"
                  className="btn btn-secondary btn-compact"
                  onClick={() => setStationModalOpen(true)}
                >
                  + Add Station
                </button>
                {missingApprovedStations.length > 0 && (
                  <button
                    type="button"
                    className="btn btn-secondary btn-compact"
                    disabled={seedBusy}
                    onClick={() => void handleLoadApprovedStations()}
                  >
                    {seedBusy ? "Loading..." : "Load Approved Stations"}
                  </button>
                )}
                {!previewMode && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-compact"
                    onClick={copySetupSql}
                  >
                    Copy Station SQL
                  </button>
                )}
              </div>
            </div>

            <div className="admin-building-bar">
              <div className="admin-building-select-wrap">
                <label className="field-label" htmlFor="admin-bulk-facility">
                  Active ECG Verification Building
                </label>
                <select
                  id="admin-bulk-facility"
                  className="select-control building-select"
                  value={bulkFacilityId}
                  disabled={facilities.length === 0}
                  onChange={(e) => setBulkFacilityId(e.target.value)}
                >
                  {facilities.length === 0 ? (
                    <option value="">No active stations loaded</option>
                  ) : (
                    facilities.map((fac) => (
                      <option key={fac.id} value={fac.id}>
                        {fac.name}
                      </option>
                    ))
                  )}
                </select>
                {selectedBulkFacility && (
                  <div className="home-facility-row" style={{ marginTop: 8, marginBottom: 0 }}>
                    <span className="home-facility-icon" aria-hidden="true">
                      <MapPinIcon />
                    </span>
                    <span className="muted">
                      {selectedBulkFacility.address ?? selectedBulkFacility.name}
                    </span>
                  </div>
                )}
              </div>

              <button
                type="button"
                className="btn"
                disabled={bulkAssignBusy || !bulkFacilityId}
                onClick={() => void handleAssignAllInterns()}
              >
                {bulkAssignBusy && <span className="spinner" aria-hidden="true" />}
                <span>
                  {bulkAssignBusy ? "Applying..." : "Assign to All Interns"}
                </span>
              </button>
            </div>

            <div style={{ marginTop: 18 }}>
              <div className="toolbar" style={{ marginBottom: 10 }}>
                <span className="field-label" style={{ margin: 0 }}>
                  Individual Intern Assignments
                </span>
                <span className="muted mono">
                  {interns.length} {interns.length === 1 ? "intern" : "interns"}
                </span>
              </div>

              {interns.length > 0 ? (
                <>
                  {/* Desktop Table */}
                  <div className="table-scroll desktop-only-table">
                    <table>
                      <thead>
                        <tr>
                          <th>Intern ID</th>
                          <th>Full Name</th>
                          <th>Email</th>
                          <th>Assigned Verification Building</th>
                        </tr>
                      </thead>
                      <tbody>
                        {interns.map((intern) => (
                          <tr key={intern.id}>
                            <td className="mono">{intern.intern_id ?? "Pending"}</td>
                            <td style={{ fontWeight: 600 }}>
                              {intern.full_name ?? "Intern"}
                            </td>
                            <td className="muted">{intern.email}</td>
                            <td>
                              <select
                                aria-label={`Assign verification building for ${intern.full_name ?? intern.email}`}
                                className="select-control admin-roster-select"
                                value={intern.facility_id ?? ""}
                                disabled={
                                  savingInternId === intern.id ||
                                  facilities.length === 0
                                }
                                onChange={(e) =>
                                  void handleAssignInternBuilding(
                                    intern.id,
                                    e.target.value
                                  )
                                }
                              >
                                <option value="" disabled>
                                  {facilities.length === 0
                                    ? "Load stations first..."
                                    : "Select ECG building..."}
                                </option>
                                {facilities.map((fac) => (
                                  <option key={fac.id} value={fac.id}>
                                    {fac.name}
                                  </option>
                                ))}
                              </select>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {/* Mobile Cards */}
                  <div className="mobile-record-list">
                    {interns.map((intern) => (
                      <article key={intern.id} className="mobile-record-card">
                        <div className="mobile-record-top">
                          <span className="mobile-record-date">
                            {intern.full_name ?? "Intern"}
                          </span>
                          <span className="muted mono" style={{ fontSize: 12 }}>
                            {intern.intern_id ?? "Pending"}
                          </span>
                        </div>
                        <div className="mobile-record-meta">{intern.email}</div>
                        <select
                          aria-label={`Assign verification building for ${intern.full_name ?? intern.email}`}
                          className="select-control admin-roster-select"
                          style={{ marginTop: 4 }}
                          value={intern.facility_id ?? ""}
                          disabled={
                            savingInternId === intern.id || facilities.length === 0
                          }
                          onChange={(e) =>
                            void handleAssignInternBuilding(
                              intern.id,
                              e.target.value
                            )
                          }
                        >
                          <option value="" disabled>
                            {facilities.length === 0
                              ? "Load stations first..."
                              : "Select ECG building..."}
                          </option>
                          {facilities.map((fac) => (
                            <option key={fac.id} value={fac.id}>
                              {fac.name}
                            </option>
                          ))}
                        </select>
                      </article>
                    ))}
                  </div>
                </>
              ) : (
                <p className="muted" style={{ margin: 0 }}>
                  No intern accounts registered yet. When interns sign up, assign individual buildings here or use Assign to All Interns above.
                </p>
              )}
            </div>
          </section>

          <section
            className="card"
            style={{ marginBottom: 0 }}
            aria-label="Attendance distribution chart"
          >
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                marginBottom: 10,
              }}
            >
              <h2 style={{ margin: 0 }}>Status Breakdown</h2>
              <span className="muted mono">{date}</span>
            </div>
            <div key={chartBatchKey}>
              {chartBars.map((bar) => (
                <div className="chart-row" key={bar.label}>
                  <span className="muted" style={{ fontSize: 13 }}>
                    {bar.label}
                  </span>
                  <div className="chart-track">
                    <div
                      className="chart-fill is-entering"
                      style={{
                        width: `${Math.round((bar.value / chartDenominator) * 100)}%`,
                        backgroundColor: bar.color,
                      }}
                    />
                  </div>
                  <span
                    className="mono"
                    style={{ textAlign: "right", fontSize: 13, fontWeight: 600 }}
                  >
                    {bar.value}
                  </span>
                </div>
              ))}
            </div>
          </section>

          <section
            className="card"
            style={{ marginBottom: 0 }}
            aria-label="Attendance records table"
          >
            <div className="toolbar">
              <h2 style={{ margin: 0 }}>Intern Records</h2>
              <div className="admin-search-wrap">
                <label className="sr-only" htmlFor="admin-search">
                  Search name or intern ID
                </label>
                <input
                  id="admin-search"
                  type="search"
                  className="input-control"
                  placeholder="Search name or intern ID"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </div>
            </div>

            {filteredRows.length ? (
              <>
                <div className="table-scroll desktop-only-table">
                  <table>
                    <thead>
                      <tr>
                        <th>Intern ID</th>
                        <th>Full Name</th>
                        <th>Status</th>
                        <th>Time</th>
                        <th>GPS</th>
                        <th style={{ textAlign: "right" }}>Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredRows.map((r, i) => (
                        <tr key={r.id ?? `${r.attendance_date}-${i}`}>
                          <td className="mono">{r.profiles?.intern_id ?? "—"}</td>
                          <td>{r.profiles?.full_name ?? "—"}</td>
                          <td>
                            <StatusBadge
                              status={r.attendance_status}
                              pulse={
                                r.attendance_date === todayIso &&
                                (r.attendance_status === "present" ||
                                  r.attendance_status === "absent")
                              }
                            />
                          </td>
                          <td className="mono">{fmtTime(r.recorded_at)}</td>
                          <td>{r.gps_verified ? "Verified" : "—"}</td>
                          <td style={{ textAlign: "right" }}>
                            <button
                              type="button"
                              className="btn btn-ghost btn-compact"
                              onClick={() => {
                                setEditingRow(r);
                                setEditStatus(r.attendance_status);
                                setEditReason(r.administrative_notes ?? "");
                              }}
                            >
                              Correct
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="mobile-record-list">
                  {filteredRows.map((r, i) => (
                    <article
                      key={r.id ?? `${r.attendance_date}-${i}`}
                      className="mobile-record-card"
                    >
                      <div className="mobile-record-top">
                        <span className="mobile-record-date">
                          {r.profiles?.full_name ?? "—"}
                        </span>
                        <StatusBadge
                          status={r.attendance_status}
                          pulse={
                            r.attendance_date === todayIso &&
                            (r.attendance_status === "present" ||
                              r.attendance_status === "absent")
                          }
                        />
                      </div>
                      <div className="mobile-record-meta">
                        <span className="mono">{r.profiles?.intern_id ?? "—"}</span>
                        <span>·</span>
                        <span className="mono">{fmtTime(r.recorded_at)}</span>
                        <span>·</span>
                        <span>{r.gps_verified ? "GPS Verified" : "Admin"}</span>
                      </div>
                      <div>
                        <button
                          type="button"
                          className="btn btn-secondary btn-compact"
                          onClick={() => {
                            setEditingRow(r);
                            setEditStatus(r.attendance_status);
                            setEditReason(r.administrative_notes ?? "");
                          }}
                        >
                          Correct record
                        </button>
                      </div>
                    </article>
                  ))}
                </div>
              </>
            ) : (
              <div className="empty-state">
                <CalendarEmptyIcon />
                <h2 style={{ marginBottom: 6 }}>No submissions for {date}</h2>
                <p className="muted" style={{ maxWidth: 420, margin: "0 auto" }}>
                  {search.trim()
                    ? "No intern records match your search query."
                    : "Verified intern check-ins for the selected date will appear here."}
                </p>
              </div>
            )}
          </section>
        </>
      )}

      <Modal
        open={Boolean(editingRow)}
        title="Attendance Correction"
        onClose={() => !editBusy && setEditingRow(null)}
      >
        {editingRow && (
          <>
            <p className="muted" style={{ marginBottom: 14 }}>
              Update attendance status for{" "}
              <strong>{editingRow.profiles?.full_name ?? "Intern"}</strong> on{" "}
              <span className="mono">{editingRow.attendance_date}</span>.
            </p>
            <div className="field-group">
              <label className="field-label" htmlFor="edit-att-status">
                Status
              </label>
              <select
                id="edit-att-status"
                className="select-control"
                value={editStatus}
                onChange={(e) => setEditStatus(e.target.value)}
              >
                {["present", "late", "absent", "excused"].map((s) => (
                  <option key={s} value={s}>
                    {s.charAt(0).toUpperCase() + s.slice(1)}
                  </option>
                ))}
              </select>
            </div>
            <div className="field-group">
              <label className="field-label" htmlFor="edit-att-reason">
                Audit Reason
              </label>
              <input
                id="edit-att-reason"
                type="text"
                className="input-control"
                placeholder="Reason for correction"
                value={editReason}
                onChange={(e) => setEditReason(e.target.value)}
              />
            </div>
            <div className="btn-row" style={{ marginTop: 20 }}>
              <button
                type="button"
                className="btn"
                disabled={editBusy}
                onClick={() => void handleSaveCorrection()}
              >
                {editBusy && <span className="spinner" aria-hidden="true" />}
                <span>{editBusy ? "Saving..." : "Save correction"}</span>
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={editBusy}
                onClick={() => setEditingRow(null)}
              >
                Cancel
              </button>
            </div>
          </>
        )}
      </Modal>

      <Modal
        open={holidayModalOpen}
        title="Add Holiday Notice"
        onClose={() => !holidayBusy && setHolidayModalOpen(false)}
      >
        <div className="field-group">
          <label className="field-label" htmlFor="hol-name">
            Holiday Name
          </label>
          <input
            id="hol-name"
            type="text"
            className="input-control"
            placeholder="e.g. Founders' Day"
            value={holidayName}
            onChange={(e) => setHolidayName(e.target.value)}
          />
        </div>
        <div className="field-group">
          <label className="field-label" htmlFor="hol-date">
            Date
          </label>
          <input
            id="hol-date"
            type="date"
            className="input-control"
            value={holidayDate}
            onChange={(e) => setHolidayDate(e.target.value)}
          />
        </div>
        <label
          style={{
            display: "flex",
            alignItems: "center",
            gap: 10,
            marginTop: 14,
            fontSize: 14,
            cursor: "pointer",
          }}
        >
          <input
            type="checkbox"
            checked={holidayReq}
            onChange={(e) => setHolidayReq(e.target.checked)}
          />
          <span>Attendance still required on this date</span>
        </label>
        <div className="btn-row" style={{ marginTop: 20 }}>
          <button
            type="button"
            className="btn"
            disabled={holidayBusy}
            onClick={() => void handleAddHoliday()}
          >
            {holidayBusy && <span className="spinner" aria-hidden="true" />}
            <span>{holidayBusy ? "Saving..." : "Add holiday"}</span>
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={holidayBusy}
            onClick={() => setHolidayModalOpen(false)}
          >
            Cancel
          </button>
        </div>
      </Modal>

      <Modal
        open={stationModalOpen}
        title="Add GPS Verification Station"
        onClose={() => !stationBusy && setStationModalOpen(false)}
      >
        <div className="field-group">
          <label className="field-label" htmlFor="st-name">
            Station Name
          </label>
          <input
            id="st-name"
            type="text"
            className="input-control"
            placeholder="e.g. ECG Accra Central District"
            value={stationName}
            onChange={(e) => setStationName(e.target.value)}
          />
        </div>
        <div className="field-group">
          <label className="field-label" htmlFor="st-addr">
            Address / Area
          </label>
          <input
            id="st-addr"
            type="text"
            className="input-control"
            placeholder="e.g. Makola, Accra"
            value={stationAddress}
            onChange={(e) => setStationAddress(e.target.value)}
          />
        </div>
        <div className="admin-coord-grid">
          <div className="field-group">
            <label className="field-label" htmlFor="st-lat">
              Latitude
            </label>
            <input
              id="st-lat"
              type="number"
              step="any"
              className="input-control mono"
              value={stationLat}
              onChange={(e) => setStationLat(e.target.value)}
            />
          </div>
          <div className="field-group">
            <label className="field-label" htmlFor="st-lng">
              Longitude
            </label>
            <input
              id="st-lng"
              type="number"
              step="any"
              className="input-control mono"
              value={stationLng}
              onChange={(e) => setStationLng(e.target.value)}
            />
          </div>
        </div>
        <div className="field-group">
          <label className="field-label" htmlFor="st-radius">
            Geofence Radius (meters)
          </label>
          <input
            id="st-radius"
            type="number"
            min={20}
            className="input-control mono"
            value={stationRadius}
            onChange={(e) => setStationRadius(e.target.value)}
          />
        </div>
        <div className="btn-row" style={{ marginTop: 20 }}>
          <button
            type="button"
            className="btn"
            disabled={stationBusy}
            onClick={() => void handleAddStation()}
          >
            {stationBusy && <span className="spinner" aria-hidden="true" />}
            <span>{stationBusy ? "Saving..." : "Add station"}</span>
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={stationBusy}
            onClick={() => setStationModalOpen(false)}
          >
            Cancel
          </button>
        </div>
      </Modal>
    </div>
  );
}
