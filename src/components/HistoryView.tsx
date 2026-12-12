import { useCallback, useEffect, useMemo, useState } from "react";
import historyDatabasePhotoUrl from "../assets/images/attendance_database_servers_1797027227454.jpg";
import {
  OFFLINE_QUEUE_EVENT,
  OFFLINE_SYNCED_EVENT,
  loadAttendanceQueue,
  loadCachedHistory,
  saveCachedHistory,
} from "../offlineQueue";
import { sb } from "../supabase";
import type { AttendanceRecord } from "../types";
import {
  CalendarEmptyIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  DownloadIcon,
  SearchIcon,
} from "./Icons";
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

function shiftMonth(ym: string, delta: number): string {
  const year = Number(ym.slice(0, 4));
  const mon = Number(ym.slice(5, 7));
  if (!year || !mon) return ym;
  const d = new Date(Date.UTC(year, mon - 1 + delta, 1));
  return d.toISOString().slice(0, 7);
}

function csvCell(val: string): string {
  const safe = val.replace(/"/g, '""');
  return `"${safe}"`;
}

export function HistoryView({ previewMode = false }: { previewMode?: boolean }) {
  const currentMonth = useMemo(() => new Date().toISOString().slice(0, 7), []);
  const [month, setMonth] = useState(currentMonth);
  const [rows, setRows] = useState<AttendanceRecord[]>([]);
  const [loading, setLoading] = useState(!previewMode);
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>("all");
  const [search, setSearch] = useState("");
  const [filtering, setFiltering] = useState(false);
  const [queuedItems, setQueuedItems] = useState(() => loadAttendanceQueue());
  const todayIso = useMemo(() => new Date().toISOString().slice(0, 10), []);

  const fetchHistory = useCallback(async () => {
    if (!sb) {
      setRows([]);
      setLoading(false);
      return;
    }
    const year = Number(month.slice(0, 4));
    const mon = Number(month.slice(5, 7));
    if (!year || !mon) return;

    const cached = loadCachedHistory(month);
    if (cached) {
      setRows(cached);
    }
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      setLoading(false);
      return;
    }

    setLoading(!cached);
    const start = `${month}-01`;
    const end = new Date(Date.UTC(year, mon, 1)).toISOString().slice(0, 10);

    try {
      const res = await sb
        .from("attendance_records")
        .select(
          "attendance_date,attendance_status,recorded_at,gps_verified,absence_reason,administrative_notes"
        )
        .gte("attendance_date", start)
        .lt("attendance_date", end)
        .order("attendance_date", { ascending: false });

      if (!res.error && res.data) {
        const list = res.data as AttendanceRecord[];
        setRows(list);
        saveCachedHistory(month, list);
      }
    } catch {
      // Retain cached records when offline
    } finally {
      setLoading(false);
    }
  }, [month]);

  useEffect(() => {
    void fetchHistory();
  }, [fetchHistory]);

  useEffect(() => {
    const onQueueChange = () => setQueuedItems(loadAttendanceQueue());
    const onSynced = () => {
      setQueuedItems(loadAttendanceQueue());
      void fetchHistory();
    };
    window.addEventListener(OFFLINE_QUEUE_EVENT, onQueueChange);
    window.addEventListener(OFFLINE_SYNCED_EVENT, onSynced);
    return () => {
      window.removeEventListener(OFFLINE_QUEUE_EVENT, onQueueChange);
      window.removeEventListener(OFFLINE_SYNCED_EVENT, onSynced);
    };
  }, [fetchHistory]);

  const mergedRows = useMemo(() => {
    const pendingForMonth: AttendanceRecord[] = queuedItems
      .filter(
        (q) =>
          q.attendanceDate.startsWith(month) &&
          !rows.some((r) => r.attendance_date === q.attendanceDate)
      )
      .map((q) => ({
        id: `queued-${q.id}`,
        attendance_date: q.attendanceDate,
        attendance_status: q.status,
        recorded_at: q.capturedAtIso,
        gps_verified: q.status === "present",
        absence_reason: q.reason,
        administrative_notes: "Queued offline — pending sync",
      }));

    return [...pendingForMonth, ...rows].sort((a, b) =>
      b.attendance_date.localeCompare(a.attendance_date)
    );
  }, [queuedItems, rows, month]);

  const handleFilterChange = (next: (typeof FILTERS)[number]) => {
    if (next === filter) return;
    setFiltering(true);
    setTimeout(() => {
      setFilter(next);
      setFiltering(false);
    }, 140);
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
      present: mergedRows.filter((r) => r.attendance_status === "present").length,
      late: mergedRows.filter((r) => r.attendance_status === "late").length,
      absent: mergedRows.filter((r) => r.attendance_status === "absent").length,
      excused: mergedRows.filter((r) => r.attendance_status === "excused").length,
    }),
    [mergedRows]
  );

  const totalDays = mergedRows.length;
  const attendedCount = counts.present + counts.late;
  const attendancePct =
    totalDays > 0 ? Math.round((attendedCount / totalDays) * 100) : 0;

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return mergedRows.filter((r) => {
      if (filter !== "all" && r.attendance_status !== filter) return false;
      if (!q) return true;
      const readable = fmtReadableDate(r.attendance_date).toLowerCase();
      const status = (r.attendance_status ?? "").toLowerCase();
      const note = (r.administrative_notes || r.absence_reason || "").toLowerCase();
      const ver = r.id?.startsWith("queued-")
        ? "offline queued"
        : r.gps_verified
          ? "gps verified"
          : "administrative";
      return (
        readable.includes(q) ||
        r.attendance_date.includes(q) ||
        status.includes(q) ||
        note.includes(q) ||
        ver.includes(q)
      );
    });
  }, [mergedRows, filter, search]);

  const handleExportCsv = () => {
    const header = ["Date", "Status", "Recorded Time", "Verification", "Remarks"];
    const lines = filteredRows.map((r) => {
      const isQueued = r.id?.startsWith("queued-");
      const verification = isQueued
        ? "Offline Queued"
        : r.gps_verified
          ? "GPS Verified"
          : "Administrative";
      const remarks = r.administrative_notes || r.absence_reason || "";
      return [
        csvCell(r.attendance_date),
        csvCell(r.attendance_status),
        csvCell(fmtTime(r.recorded_at)),
        csvCell(verification),
        csvCell(remarks),
      ].join(",");
    });
    const csv = [header.map(csvCell).join(","), ...lines].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `ecg-attendance-${month}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const pendingSyncCount = useMemo(
    () => mergedRows.filter((r) => r.id?.startsWith("queued-")).length,
    [mergedRows]
  );

  return (
    <div className="dash-stagger formal-page-stack">
      {/* Split Editorial Subpage Hero */}
      <section className="subpage-hero-card" aria-label="Attendance ledger header">
        <div className="subpage-hero-copy">
          <div>
            <p className="formal-kicker">Attendance Archive</p>
            <h1 key={monthHeading} className="subpage-hero-title status-transition-box">
              {monthHeading}
            </h1>
            <p className="subpage-hero-sub">
              Verified daily timestamps, station GPS logs, and monthly totals
              {pendingSyncCount > 0 && (
                <>
                  {" · "}
                  <span className="mono">{pendingSyncCount} pending sync</span>
                </>
              )}
            </p>
          </div>

          <div className="subpage-hero-controls">
            <div className="month-stepper-group" aria-label="Reporting month selector">
              <button
                type="button"
                className="month-step-btn"
                aria-label="Previous month"
                onClick={() => setMonth((m) => shiftMonth(m, -1))}
              >
                <ChevronLeftIcon />
              </button>
              <input
                id="history-month"
                type="month"
                aria-label="Reporting month"
                className="month-step-input mono"
                value={month}
                onChange={(e) => setMonth(e.target.value)}
              />
              <button
                type="button"
                className="month-step-btn"
                aria-label="Next month"
                onClick={() => setMonth((m) => shiftMonth(m, 1))}
              >
                <ChevronRightIcon />
              </button>
            </div>

            {month !== currentMonth && (
              <button
                type="button"
                className="btn btn-secondary btn-compact"
                onClick={() => setMonth(currentMonth)}
              >
                Current Month
              </button>
            )}

            <button
              type="button"
              className="btn btn-secondary btn-compact"
              disabled={filteredRows.length === 0}
              onClick={handleExportCsv}
            >
              <DownloadIcon />
              <span>Export CSV</span>
            </button>
          </div>
        </div>

        <div className="subpage-hero-media">
          <img
            src={historyDatabasePhotoUrl}
            alt="Enterprise attendance database servers and structured network racks"
            referrerPolicy="no-referrer"
          />
          <div className="subpage-hero-scrim" aria-hidden="true" />
          <div className="subpage-hero-caption">
            <span className="subpage-caption-kicker">Database Records</span>
            <strong>Synced Attendance Ledger</strong>
            <span className="mono tabular">Africa/Accra · GMT</span>
          </div>
        </div>
      </section>

      {/* Unified 4-Column Summary Strip */}
      <section className="subpage-kpi-card" aria-label="Monthly status breakdown">
        <div className="subpage-kpi-grid is-4">
          <div className="subpage-kpi-cell">
            <span className="subpage-kpi-label">Present</span>
            <strong className="subpage-kpi-value mono tabular is-ok">
              {counts.present}
            </strong>
            <span className="subpage-kpi-meta mono tabular">
              {totalDays ? `${Math.round((counts.present / totalDays) * 100)}% of logged` : "0% of logged"}
            </span>
          </div>
          <div className="subpage-kpi-cell">
            <span className="subpage-kpi-label">Late</span>
            <strong className="subpage-kpi-value mono tabular is-warn">
              {counts.late}
            </strong>
            <span className="subpage-kpi-meta mono tabular">
              {totalDays ? `${Math.round((counts.late / totalDays) * 100)}% of logged` : "0% of logged"}
            </span>
          </div>
          <div className="subpage-kpi-cell">
            <span className="subpage-kpi-label">Absent</span>
            <strong className="subpage-kpi-value mono tabular is-err">
              {counts.absent}
            </strong>
            <span className="subpage-kpi-meta mono tabular">
              {totalDays ? `${Math.round((counts.absent / totalDays) * 100)}% of logged` : "0% of logged"}
            </span>
          </div>
          <div className="subpage-kpi-cell">
            <span className="subpage-kpi-label">Excused</span>
            <strong className="subpage-kpi-value mono tabular is-info">
              {counts.excused}
            </strong>
            <span className="subpage-kpi-meta mono tabular">
              {totalDays ? `${attendancePct}% on-duty rate` : "No entries"}
            </span>
          </div>
        </div>

        {totalDays > 0 && (
          <div className="subpage-ratio-bar" aria-hidden="true">
            {counts.present > 0 && (
              <span
                className="is-ok"
                style={{ width: `${(counts.present / totalDays) * 100}%` }}
              />
            )}
            {counts.late > 0 && (
              <span
                className="is-warn"
                style={{ width: `${(counts.late / totalDays) * 100}%` }}
              />
            )}
            {counts.excused > 0 && (
              <span
                className="is-info"
                style={{ width: `${(counts.excused / totalDays) * 100}%` }}
              />
            )}
            {counts.absent > 0 && (
              <span
                className="is-err"
                style={{ width: `${(counts.absent / totalDays) * 100}%` }}
              />
            )}
          </div>
        )}
      </section>

      {/* Ledger Surface */}
      <section className="card ledger-card" style={{ marginBottom: 0 }}>
        <div className="ledger-toolbar">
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

          <div className="ledger-toolbar-right">
            <label className="search-input-wrap" aria-label="Search attendance records">
              <SearchIcon />
              <input
                type="search"
                className="search-input-field"
                placeholder="Search date or remarks..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </label>
            <span className="muted mono tabular ledger-count">
              {filteredRows.length} {filteredRows.length === 1 ? "record" : "records"}
            </span>
          </div>
        </div>

        {loading ? (
          <SkeletonTable rows={5} />
        ) : filteredRows.length ? (
          <>
            {/* Desktop High-Density Table */}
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
                  {filteredRows.map((r) => {
                    const isQueued = r.id?.startsWith("queued-");
                    return (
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
                        <td className="mono tabular">{fmtTime(r.recorded_at)}</td>
                        <td className={isQueued ? "ledger-ver-queued" : ""}>
                          {isQueued
                            ? "Offline Queued"
                            : r.gps_verified
                              ? "GPS Verified"
                              : "Administrative"}
                        </td>
                        <td className="muted ledger-remarks-cell">
                          {r.administrative_notes || r.absence_reason || "—"}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Hairline List */}
            <div
              className={`mobile-ledger-list table-fade ${
                filtering ? "is-updating" : ""
              }`}
            >
              {filteredRows.map((r) => {
                const isQueued = r.id?.startsWith("queued-");
                return (
                  <article key={r.attendance_date} className="mobile-ledger-row">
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
                      <span className="mono tabular">{fmtTime(r.recorded_at)}</span>
                      <span aria-hidden="true">·</span>
                      <span className={isQueued ? "ledger-ver-queued" : ""}>
                        {isQueued
                          ? "Offline Queued"
                          : r.gps_verified
                            ? "GPS Verified"
                            : "Administrative"}
                      </span>
                    </div>
                    {(r.administrative_notes || r.absence_reason) && (
                      <p className="mobile-record-note">
                        {r.administrative_notes || r.absence_reason}
                      </p>
                    )}
                  </article>
                );
              })}
            </div>
          </>
        ) : (
          <div className="empty-state">
            <CalendarEmptyIcon />
            <h2 style={{ marginBottom: 6 }}>No attendance records found</h2>
            <p className="muted" style={{ maxWidth: 420, margin: "0 auto 16px" }}>
              {filter === "all" && !search.trim()
                ? `No submissions were recorded for ${monthHeading}.`
                : `No entries match your current filter or search in ${monthHeading}.`}
            </p>
            {(filter !== "all" || search.trim()) ? (
              <button
                type="button"
                className="btn btn-secondary btn-compact"
                onClick={() => {
                  setFilter("all");
                  setSearch("");
                }}
              >
                Reset Filters
              </button>
            ) : month !== currentMonth ? (
              <button
                type="button"
                className="btn btn-secondary btn-compact"
                onClick={() => setMonth(currentMonth)}
              >
                Jump to Current Month
              </button>
            ) : null}
          </div>
        )}
      </section>
    </div>
  );
}
