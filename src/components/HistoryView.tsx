import { useEffect, useMemo, useState } from "react";
import { sb } from "../supabase";
import type { AttendanceRecord } from "../types";
import { CalendarEmptyIcon } from "./Icons";
import { SkeletonTable, StatusBadge } from "./MotionPrimitives";

const fmtTime = (s: string) =>
  new Date(s).toLocaleTimeString("en-GB", {
    timeZone: "Africa/Accra",
    hour: "2-digit",
    minute: "2-digit",
  }) + " GMT";

const FILTERS = ["all", "present", "late", "absent", "excused"] as const;

export function HistoryView({ previewMode = false }: { previewMode?: boolean }) {
  const [month, setMonth] = useState(() => new Date().toISOString().slice(0, 7));
  const [rows, setRows] = useState<AttendanceRecord[]>([]);
  const [loading, setLoading] = useState(!previewMode);
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>("all");
  const [filtering, setFiltering] = useState(false);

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
      .select("attendance_date,attendance_status,recorded_at,gps_verified")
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

  const filteredRows = useMemo(() => {
    if (filter === "all") return rows;
    return rows.filter((r) => r.attendance_status === filter);
  }, [rows, filter]);

  return (
    <div className="dash-stagger">
      <div className="page-header">
        <div>
          <h1 key={monthHeading} className="status-transition-box">
            {monthHeading}
          </h1>
          <p className="muted" style={{ margin: 0 }}>
            Monthly verified attendance log
          </p>
        </div>

        <div style={{ minWidth: 190 }}>
          <label className="sr-only" htmlFor="history-month">
            Select month
          </label>
          <input
            id="history-month"
            type="month"
            className="input-control"
            value={month}
            onChange={(e) => setMonth(e.target.value)}
          />
        </div>
      </div>

      <section className="card">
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
          <div
            className={`table-scroll table-fade rows-enter ${
              filtering ? "is-updating" : ""
            }`}
          >
            <table>
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Status</th>
                  <th>Recorded Time</th>
                  <th>Location</th>
                </tr>
              </thead>
              <tbody>
                {filteredRows.map((r) => (
                  <tr key={r.attendance_date}>
                    <td className="mono">{r.attendance_date}</td>
                    <td>
                      <StatusBadge status={r.attendance_status} />
                    </td>
                    <td className="mono">{fmtTime(r.recorded_at)}</td>
                    <td>{r.gps_verified ? "GPS verified" : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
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
