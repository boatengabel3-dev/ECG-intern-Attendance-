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

const ADMIN_BOOTSTRAP_SQL = `-- Run in Supabase SQL Editor to activate admin permissions for mrkojo6957@gmail.com and configure the 2 GPS locations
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
    update public.profiles
    set auth_user_id = v_user.id, role = 'system_admin'::app_role, account_status = 'active'
    where auth_user_id = v_user.id or lower(email) = 'mrkojo6957@gmail.com'
    returning id into v_profile_id;

    if v_profile_id is null then
      insert into public.profiles (auth_user_id, email, full_name, role, account_status)
      values (v_user.id, v_user.email, 'System Administrator', 'system_admin'::app_role, 'active')
      returning id into v_profile_id;
    end if;
  end loop;
end $$;

update public.facilities set status = 'inactive'
where name not in ('ECG Bortianor Office', 'UENR LT BLOCK');

insert into public.facilities (name, address, latitude, longitude, geofence_radius, gps_accuracy_threshold, status)
select 'ECG Bortianor Office', 'Bortianor, Ga South Municipal, Accra', 5.5407, -0.3424, 200, 60, 'active'
where not exists (select 1 from public.facilities where name = 'ECG Bortianor Office');

insert into public.facilities (name, address, latitude, longitude, geofence_radius, gps_accuracy_threshold, status)
select 'UENR LT BLOCK', 'University of Energy and Natural Resources, Sunyani', 7.3511897, -2.3416943, 180, 60, 'active'
where not exists (select 1 from public.facilities where name = 'UENR LT BLOCK');`;

const PREVIEW_FACILITIES: Facility[] = [
  {
    id: "fac-bortianor",
    name: "ECG Bortianor Office",
    address: "Bortianor, Ga South Municipal, Accra",
    geofence_radius: 200,
    status: "active",
  },
  {
    id: "fac-uenr-lt",
    name: "UENR LT BLOCK",
    address: "University of Energy and Natural Resources, Sunyani",
    geofence_radius: 180,
    status: "active",
  },
];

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
  onToast,
}: {
  adminProfileId: string;
  previewMode?: boolean;
  dbAdminSynced?: boolean;
  previewFacilityId?: string | null;
  onPreviewFacilityChange?: (facilityId: string) => void;
  onToast: (kind: "success" | "error" | "info", text: string) => void;
}) {
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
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
    previewFacilityId ?? "fac-bortianor"
  );
  const [bulkAssignBusy, setBulkAssignBusy] = useState(false);
  const [savingInternId, setSavingInternId] = useState<string | null>(null);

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

  const fetchDay = useCallback(async () => {
    if (!sb) {
      setRows([]);
      setFacilities(PREVIEW_FACILITIES);
      setTotalInterns(1);
      setLoading(false);
      return;
    }

    setLoading(true);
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
        .eq("account_status", "active")
        .order("full_name"),
      sb
        .from("facilities")
        .select("id,name,address,geofence_radius,status")
        .eq("status", "active")
        .order("name"),
    ]);

    const internList = (internsRes.data as InternRosterItem[] | null) ?? [];
    const facList = (facRes.data as Facility[] | null) ?? [];

    setRows((recordsRes.data as unknown as AttendanceRecord[] | null) ?? []);
    setInterns(internList);
    setTotalInterns(internList.length);
    setFacilities(facList);
    if (facList.length > 0) {
      setBulkFacilityId((prev) =>
        facList.some((f) => f.id === prev) ? prev : facList[0].id
      );
    }
    setLoading(false);
    setChartBatchKey((k) => k + 1);
  }, [date]);

  useEffect(() => {
    void fetchDay();
  }, [fetchDay]);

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

  const handleAssignAllInterns = async () => {
    if (!bulkFacilityId || bulkAssignBusy) return;
    const chosen = facilities.find((f) => f.id === bulkFacilityId);

    if (previewMode || !sb) {
      setInterns((prev) =>
        prev.map((item) => ({ ...item, facility_id: bulkFacilityId }))
      );
      onPreviewFacilityChange?.(bulkFacilityId);
      onToast(
        "success",
        `Verification building set to ${chosen?.name ?? "selected ECG building"} for all interns.`
      );
      return;
    }

    setBulkAssignBusy(true);
    const { error } = await sb
      .from("profiles")
      .update({ facility_id: bulkFacilityId })
      .eq("role", "intern")
      .eq("account_status", "active");
    setBulkAssignBusy(false);

    if (error) {
      onToast("error", "Could not assign verification building to interns.");
      return;
    }

    setInterns((prev) =>
      prev.map((item) => ({ ...item, facility_id: bulkFacilityId }))
    );
    onToast(
      "success",
      `All active interns assigned to ${chosen?.name ?? "selected ECG building"}.`
    );
  };

  const handleAssignInternBuilding = async (
    internProfileId: string,
    facilityId: string
  ) => {
    if (!facilityId || savingInternId) return;
    const chosen = facilities.find((f) => f.id === facilityId);

    if (previewMode || !sb) {
      setInterns((prev) =>
        prev.map((item) =>
          item.id === internProfileId ? { ...item, facility_id: facilityId } : item
        )
      );
      onPreviewFacilityChange?.(facilityId);
      onToast(
        "success",
        `Updated verification building to ${chosen?.name ?? "selected building"}.`
      );
      return;
    }

    setSavingInternId(internProfileId);
    const { error } = await sb
      .from("profiles")
      .update({ facility_id: facilityId })
      .eq("id", internProfileId);
    setSavingInternId(null);

    if (error) {
      onToast("error", "Unable to update intern's verification building.");
      return;
    }

    setInterns((prev) =>
      prev.map((item) =>
        item.id === internProfileId ? { ...item, facility_id: facilityId } : item
      )
    );
    onToast(
      "success",
      `Assigned ${chosen?.name ?? "selected building"} for GPS verification.`
    );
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
          <p className="formal-kicker">Coordinator Administration</p>
          <h1>Daily Attendance Overview</h1>
          <p className="muted" style={{ margin: 0 }}>
            Station building verification, daily attendance register, and export console
          </p>
        </div>

        <div className="toolbar-group">
          <div style={{ minWidth: 168 }}>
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

      {!previewMode && !dbAdminSynced && (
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
          <span>
            Database admin permissions are not yet active in Supabase. Paste and run the setup SQL in your Supabase SQL Editor, then refresh this page.
          </span>
          <button
            type="button"
            className="btn btn-secondary btn-compact"
            onClick={() => {
              void navigator.clipboard
                ?.writeText(ADMIN_BOOTSTRAP_SQL)
                .then(() =>
                  onToast("success", "Admin & GPS SQL copied to clipboard.")
                )
                .catch(() =>
                  onToast("error", "Could not copy SQL automatically.")
                );
            }}
          >
            Copy Setup SQL
          </button>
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
                  Choose the approved ECG building used for intern GPS check-in verification
                </p>
              </div>
              {selectedBulkFacility && (
                <span className="building-radius-meta mono">
                  {selectedBulkFacility.geofence_radius}m perimeter
                </span>
              )}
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
                  onChange={(e) => setBulkFacilityId(e.target.value)}
                >
                  {facilities.map((fac) => (
                    <option key={fac.id} value={fac.id}>
                      {fac.name}
                    </option>
                  ))}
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

            {interns.length > 0 && (
              <div style={{ marginTop: 18 }}>
                <div className="toolbar" style={{ marginBottom: 10 }}>
                  <span className="field-label" style={{ margin: 0 }}>
                    Individual Intern Assignments
                  </span>
                  <span className="muted mono">
                    {interns.length} {interns.length === 1 ? "intern" : "interns"}
                  </span>
                </div>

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
                              disabled={savingInternId === intern.id}
                              onChange={(e) =>
                                void handleAssignInternBuilding(
                                  intern.id,
                                  e.target.value
                                )
                              }
                            >
                              <option value="" disabled>
                                Select ECG building...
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
                        disabled={savingInternId === intern.id}
                        onChange={(e) =>
                          void handleAssignInternBuilding(
                            intern.id,
                            e.target.value
                          )
                        }
                      >
                        <option value="" disabled>
                          Select ECG building...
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
              </div>
            )}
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
              <div style={{ minWidth: 220, flex: "0 1 320px" }}>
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
                            <StatusBadge status={r.attendance_status} />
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
                        <StatusBadge status={r.attendance_status} />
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
    </div>
  );
}
