import { useEffect, useMemo, useState } from "react";
import stationPhotoUrl from "../assets/images/ecg_station_spotlight_1796850961305.jpg";
import { sb } from "../supabase";
import type { AttendanceRecord } from "../types";
import { CalendarEmptyIcon } from "./Icons";
import { SkeletonTable, StatusBadge } from "./MotionPrimitives";

const fmtTime = (s: string) =>
  new Date(s).toLocaleTimeString("en-US", {
    timeZone: "Africa/Accra",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  }) + " GMT";

const fmtReadableDate = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", {
    timeZone: "UTC",
    weekday: "short",
    day: "2-digit",
    month: "short",
    year: "numeric",
  });

const FILTERS = ["all", "present", "late", "absent", "excused"] as const;

export function HistoryView({ previewMode = false }: { previewMode?: boolean }) {
  const [month, setMonth] = useState(() => new Date().toISOString().slice(0, 7));
  const [rows, setRows] = useState<AttendanceRecord[]>([]);
  const [loading, setLoading] = useState(!previewMode);
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>("all");
  const [filtering, setFiltering] = useState(false);
  const todayIso = useMemo(() => new Date().toISOString().slice(0, 10), []);

  useEffect(() => {
    if (!sb) {
      setRows([]);
      setLoading(false);
      return;
    }
    const year = Number(month.slice(0, 4));
    const mon = Number(month.slice(5, 7));
    if (!year || !mon) return;

    setLoading(true);
    const start = `${month}-01`;
    const end = new Date(Date.UTC(year, mon, 1)).toISOString().slice(0, 10);

    sb.from("attendance_records")
      .select(
        "attendance_date,attendance_status,recorded_at,gps_verified,absence_reason,administrative_notes"
      )
      .gte("attendance_date", start)
      .lt("attendance_date", end)
      .order("attendance_date", { ascending: false })
      .then((res) => {
        setRows((res.data as AttendanceRecord[] | null) ?? []);
        setLoading(false);
      });
  }, [month]);

  const handleFilterChange = (next: (typeof FILTERS)[number]) => {
    if (next === filter) return;
    setFiltering(true);
    setTimeout(() => {
      setFilter(next);
      setFiltering(false);
    }, 150);
  };

  const monthHeading = useMemo(() => {
    const year = Number(month.slice(0, 4));
    const mon = Number(month.slice(5, 7));
    if (!year || !mon) return month;
    return new Date(Date.UTC(year, mon - 1, 1)).toLocaleDateString("en-GB", {
      timeZone: "UTC",
      month: "long",
      year: "numeric",
    });
  }, [month]);

  const counts = useMemo(
    () => ({
      present: rows.filter((r) => r.attendance_status === "present").length,
      late: rows.filter((r) => r.attendance_status === "late").length,
      absent: rows.filter((r) => r.attendance_status === "absent").length,
      excused: rows.filter((r) => r.attendance_status === "excused").length,
    }),
    [rows]
  );

  const filteredRows = useMemo(() => {
    if (filter === "all") return rows;
    return rows.filter((r) => r.attendance_status === filter);
  }, [rows, filter]);

  return (
    <div className="dash-stagger formal-page-stack">
      {/* Formal Subpage Banner */}
      <section className="formal-sub-banner" aria-label="Attendance ledger header">
        <div className="formal-sub-banner-copy">
          <p className="formal-kicker">Attendance</p>
          <h1 key={monthHeading} className="status-transition-box">
            {monthHeading}
          </h1>
          <p className="muted" style={{ margin: 0 }}>
            Daily check-in records and monthly totals
          </p>
        </div>

        <div className="formal-sub-banner-right">
          <div className="formal-month-picker">
            <label className="field-label" htmlFor="history-month">
              Reporting Month
            </label>
            <input
              id="history-month"
              type="month"
              className="input-control"
              value={month}
              onChange={(e) => setMonth(e.target.value)}
            />
          </div>
          <div className="formal-banner-thumb" aria-hidden="true">
            <img
              src={stationPhotoUrl}
              alt="Electricity Company of Ghana operations facility"
              referrerPolicy="no-referrer"
            />
          </div>
        </div>
      </section>

      {/* Formal 4-Column Monthly Summary */}
      <section className="formal-summary-4" aria-label="Monthly status breakdown">
        <div className="stat-card">
          <div className="stat-label">Present</div>
          <div className="stat-value">{counts.present}</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Late</div>
          <div className="stat-value">{counts.late}</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Absent</div>
          <div className="stat-value">{counts.absent}</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Excused</div>
          <div className="stat-value">{counts.excused}</div>
        </div>
      </section>

      {/* Ledger Card */}
      <section className="card" style={{ marginBottom: 0 }}>
        <div className="toolbar">
          <div className="segmented-bar" role="tablist" aria-label="Status filter">
            {FILTERS.map((f) => (
              <button
                key={f}
                type="button"
                role="tab"
                aria-selected={filter === f}
                className={`segmented-btn ${filter === f ? "is-active" : ""}`}
                onClick={() => handleFilterChange(f)}
              >
                {f.charAt(0).toUpperCase() + f.slice(1)}
              </button>
            ))}
          </div>
          <span className="muted mono">
            {filteredRows.length} {filteredRows.length === 1 ? "record" : "records"}
          </span>
        </div>

        {loading ? (
          <SkeletonTable rows={5} />
        ) : filteredRows.length ? (
          <>
            {/* Desktop Table */}
            <div
              className={`table-scroll table-fade rows-enter desktop-only-table ${
                filtering ? "is-updating" : ""
              }`}
            >
              <table>
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Status</th>
                    <th>Recorded Time</th>
                    <th>Verification</th>
                    <th>Remarks</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredRows.map((r) => (
                    <tr key={r.attendance_date}>
                      <td style={{ fontWeight: 600 }}>
                        {fmtReadableDate(r.attendance_date)}
                      </td>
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
                      <td>{r.gps_verified ? "GPS Verified" : "Administrative"}</td>
                      <td className="muted">
                        {r.administrative_notes || r.absence_reason || "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Mobile Stacked Cards */}
            <div
              className={`mobile-record-list table-fade ${
                filtering ? "is-updating" : ""
              }`}
            >
              {filteredRows.map((r) => (
                <article key={r.attendance_date} className="mobile-record-card">
                  <div className="mobile-record-top">
                    <span className="mobile-record-date">
                      {fmtReadableDate(r.attendance_date)}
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
                    <span className="mono">{fmtTime(r.recorded_at)}</span>
                    <span>·</span>
                    <span>{r.gps_verified ? "GPS Verified" : "Administrative"}</span>
                  </div>
                  {(r.administrative_notes || r.absence_reason) && (
                    <p className="mobile-record-note">
                      {r.administrative_notes || r.absence_reason}
                    </p>
                  )}
                </article>
              ))}
            </div>
          </>
        ) : (
          <div className="empty-state">
            <CalendarEmptyIcon />
            <h2 style={{ marginBottom: 6 }}>No attendance records found</h2>
            <p className="muted" style={{ maxWidth: 420, margin: "0 auto" }}>
              {filter === "all"
                ? `No submissions were recorded for ${monthHeading}.`
                : `No "${filter}" entries match the current filter for ${monthHeading}.`}
            </p>
          </div>
        )}
      </section>
    </div>
  );
}
