import { useEffect, useMemo, useState } from "react";
import ghanaHolidayPhotoUrl from "../assets/images/ghana_holiday_flag_1797026538911.jpg";
import { loadCachedHolidays, saveCachedHolidays } from "../offlineQueue";
import { sb } from "../supabase";
import type { Holiday } from "../types";
import {
  CalendarEmptyIcon,
  CalendarIcon,
  DownloadIcon,
  SearchIcon,
} from "./Icons";
import { SkeletonCard } from "./MotionPrimitives";

function formatHolidayDate(iso: string) {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", {
    timeZone: "UTC",
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function formatLongHolidayDate(iso: string) {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", {
    timeZone: "UTC",
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

function getDateBadgeParts(iso: string): { day: string; month: string } {
  const d = new Date(`${iso}T00:00:00Z`);
  return {
    day: d.toLocaleDateString("en-GB", { timeZone: "UTC", day: "2-digit" }),
    month: d.toLocaleDateString("en-GB", { timeZone: "UTC", month: "short" }),
  };
}

function getRelativeDayLabel(iso: string): string {
  const now = new Date();
  const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const targetUtc = Date.parse(`${iso}T00:00:00Z`);
  const diffDays = Math.round((targetUtc - todayUtc) / 86400000);
  if (diffDays <= 0) return "Today";
  if (diffDays === 1) return "Tomorrow";
  if (diffDays < 30) return `In ${diffDays} days`;
  const months = Math.round(diffDays / 30);
  return months === 1 ? "In 1 month" : `In ${months} months`;
}

function downloadHolidayIcs(holiday: Holiday) {
  const ymd = holiday.holiday_date.replace(/-/g, "");
  const nextDate = new Date(`${holiday.holiday_date}T00:00:00Z`);
  nextDate.setUTCDate(nextDate.getUTCDate() + 1);
  const nextYmd = nextDate.toISOString().slice(0, 10).replace(/-/g, "");
  const summary = holiday.name.replace(/[,;\\]/g, " ");
  const desc = (
    holiday.description ||
    (holiday.attendance_required
      ? "ECG Intern reporting required."
      : "Statutory public holiday — attendance exempt.")
  ).replace(/\r?\n/g, " ");

  const ics = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//ECG Intern Attendance//Holidays//EN",
    "BEGIN:VEVENT",
    `UID:${holiday.id}@ecg-intern-portal`,
    `DTSTART;VALUE=DATE:${ymd}`,
    `DTEND;VALUE=DATE:${nextYmd}`,
    `SUMMARY:${summary}`,
    `DESCRIPTION:${desc}`,
    "END:VEVENT",
    "END:VCALENDAR",
  ].join("\r\n");

  const blob = new Blob([ics], { type: "text/calendar;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${holiday.holiday_date}-${holiday.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.ics`;
  a.click();
  URL.revokeObjectURL(url);
}

type DutyFilter = "all" | "exempt" | "required";

export function HolidaysView({ previewMode = false }: { previewMode?: boolean }) {
  const [holidays, setHolidays] = useState<Holiday[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [dutyFilter, setDutyFilter] = useState<DutyFilter>("all");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(!previewMode);

  useEffect(() => {
    if (!sb) {
      setHolidays([]);
      setLoading(false);
      return;
    }

    const cached = loadCachedHolidays();
    if (cached && cached.length > 0) {
      setHolidays(cached);
      setSelectedId(cached[0]?.id ?? null);
    }

    if (typeof navigator !== "undefined" && !navigator.onLine) {
      setLoading(false);
      return;
    }

    setLoading(!cached);
    sb.from("holidays")
      .select(
        "id,holiday_date,name,description,holiday_type,is_confirmed,attendance_required,notification_message"
      )
      .gte("holiday_date", new Date().toISOString().slice(0, 10))
      .order("holiday_date")
      .then((res) => {
        if (!res.error && res.data) {
          const list = res.data as Holiday[];
          setHolidays(list);
          setSelectedId((prev) =>
            prev && list.some((h) => h.id === prev) ? prev : list[0]?.id ?? null
          );
          saveCachedHolidays(list);
        }
        setLoading(false);
      });
  }, []);

  const stats = useMemo(
    () => ({
      total: holidays.length,
      exempt: holidays.filter((h) => !h.attendance_required).length,
      confirmed: holidays.filter((h) => h.is_confirmed).length,
    }),
    [holidays]
  );

  const filteredHolidays = useMemo(() => {
    const q = search.trim().toLowerCase();
    return holidays.filter((h) => {
      if (dutyFilter === "exempt" && h.attendance_required) return false;
      if (dutyFilter === "required" && !h.attendance_required) return false;
      if (!q) return true;
      return (
        h.name.toLowerCase().includes(q) ||
        formatHolidayDate(h.holiday_date).toLowerCase().includes(q) ||
        (h.holiday_type ?? "").toLowerCase().includes(q)
      );
    });
  }, [holidays, dutyFilter, search]);

  const selected =
    filteredHolidays.find((h) => h.id === selectedId) ??
    filteredHolidays[0] ??
    null;

  const nextHoliday = holidays[0] ?? null;

  return (
    <div className="dash-stagger formal-page-stack">
      {/* Split Editorial Holiday Hero */}
      <section className="subpage-hero-card" aria-label="Ghana statutory holiday schedule">
        <div className="subpage-hero-copy">
          <div>
            <p className="formal-kicker">Statutory Calendar</p>
            <h1 className="subpage-hero-title">Ghana Public Holidays</h1>
            <p className="subpage-hero-sub">
              Official observance dates, station duty rules, and attendance exemptions
            </p>
          </div>

          {nextHoliday && (
            <div className="holiday-next-strip">
              <span className="holiday-next-label">Next Observance</span>
              <span className="holiday-next-sep" aria-hidden="true">·</span>
              <strong className="holiday-next-name">{nextHoliday.name}</strong>
              <span className="holiday-next-sep" aria-hidden="true">·</span>
              <span className="mono tabular holiday-next-when">
                {getRelativeDayLabel(nextHoliday.holiday_date)}
              </span>
            </div>
          )}
        </div>

        <div className="subpage-hero-media">
          <img
            src={ghanaHolidayPhotoUrl}
            alt="Ghana national flag flying at a sunlit civic plaza in Accra"
            referrerPolicy="no-referrer"
          />
          <div className="subpage-hero-scrim" aria-hidden="true" />
          <div className="subpage-hero-caption">
            <span className="subpage-caption-kicker">Republic of Ghana</span>
            <strong>Statutory Observance Schedule</strong>
            <span>Electricity Company of Ghana Stations</span>
          </div>
        </div>
      </section>

      {/* Unified 3-Metric Summary Strip */}
      <section className="subpage-kpi-card" aria-label="Holiday summary">
        <div className="subpage-kpi-grid is-3">
          <div className="subpage-kpi-cell">
            <span className="subpage-kpi-label">Scheduled</span>
            <strong className="subpage-kpi-value mono tabular">{stats.total}</strong>
            <span className="subpage-kpi-meta">Upcoming observances</span>
          </div>
          <div className="subpage-kpi-cell">
            <span className="subpage-kpi-label">Attendance Exempt</span>
            <strong className="subpage-kpi-value mono tabular is-ok">
              {stats.exempt}
            </strong>
            <span className="subpage-kpi-meta">Non-reporting days</span>
          </div>
          <div className="subpage-kpi-cell">
            <span className="subpage-kpi-label">Confirmed</span>
            <strong className="subpage-kpi-value mono tabular is-info">
              {stats.confirmed}
            </strong>
            <span className="subpage-kpi-meta">Gazetted statutory dates</span>
          </div>
        </div>
      </section>

      {loading ? (
        <SkeletonCard lines={5} />
      ) : holidays.length ? (
        <div className="holiday-grid">
          {/* Left: Observance Schedule List */}
          <section className="card holiday-list-card" style={{ padding: 0, overflow: "hidden", marginBottom: 0 }}>
            <div className="holiday-list-toolbar">
              <div className="holiday-list-head">
                <h2 style={{ margin: 0 }}>Observance Schedule</h2>
                <span className="muted mono tabular">
                  {filteredHolidays.length} {filteredHolidays.length === 1 ? "date" : "dates"}
                </span>
              </div>

              <div className="holiday-filter-row">
                <div className="segmented-bar" role="tablist" aria-label="Duty status filter">
                  {(
                    [
                      { id: "all", label: "All" },
                      { id: "exempt", label: "Exempt" },
                      { id: "required", label: "Required" },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={dutyFilter === tab.id}
                      className={`segmented-btn ${dutyFilter === tab.id ? "is-active" : ""}`}
                      onClick={() => setDutyFilter(tab.id)}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>

                <label className="search-input-wrap is-compact" aria-label="Search holidays">
                  <SearchIcon />
                  <input
                    type="search"
                    className="search-input-field"
                    placeholder="Find holiday..."
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                  />
                </label>
              </div>
            </div>

            {filteredHolidays.length > 0 ? (
              <div className="holiday-rows-list">
                {filteredHolidays.map((h) => {
                  const { day, month } = getDateBadgeParts(h.holiday_date);
                  const isSelected = selected?.id === h.id;
                  return (
                    <button
                      key={h.id}
                      type="button"
                      className={`holiday-row-btn ${isSelected ? "is-selected" : ""}`}
                      onClick={() => setSelectedId(h.id)}
                    >
                      <div className="holiday-row-main">
                        <div className="holiday-date-box" aria-hidden="true">
                          <span className="holiday-date-day mono tabular">{day}</span>
                          <span className="holiday-date-mon">{month}</span>
                        </div>
                        <div style={{ minWidth: 0 }}>
                          <div className="holiday-row-title">{h.name}</div>
                          <div className="holiday-row-meta">
                            <span>{formatHolidayDate(h.holiday_date)}</span>
                            <span aria-hidden="true">·</span>
                            <span className="mono tabular">
                              {getRelativeDayLabel(h.holiday_date)}
                            </span>
                            {!h.is_confirmed && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>Unconfirmed</span>
                              </>
                            )}
                          </div>
                        </div>
                      </div>
                      <span
                        className={`formal-status-tag ${
                          h.attendance_required ? "is-warn" : "is-exempt"
                        }`}
                      >
                        {h.attendance_required ? "Required" : "Exempt"}
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="empty-state" style={{ padding: "28px 18px" }}>
                <p className="muted" style={{ marginBottom: 12 }}>
                  No holidays match the current filter.
                </p>
                <button
                  type="button"
                  className="btn btn-secondary btn-compact"
                  onClick={() => {
                    setDutyFilter("all");
                    setSearch("");
                  }}
                >
                  Show All Holidays
                </button>
              </div>
            )}
          </section>

          {/* Right: Sticky Inspector Panel */}
          {selected && (
            <aside
              key={selected.id}
              className="card holiday-detail-panel holiday-inspector"
              style={{ marginBottom: 0 }}
              aria-label="Selected holiday details"
            >
              <div className="formal-detail-kicker">
                <CalendarIcon />
                <span>{formatLongHolidayDate(selected.holiday_date)}</span>
                <span aria-hidden="true">·</span>
                <span className="mono tabular">
                  {getRelativeDayLabel(selected.holiday_date)}
                </span>
              </div>

              <h2 className="holiday-inspector-title">{selected.name}</h2>

              <p className="holiday-inspector-desc">
                {selected.description ||
                  "Official statutory holiday observed across all Electricity Company of Ghana internship stations."}
              </p>

              {selected.notification_message && (
                <p className="holiday-inspector-notice">
                  {selected.notification_message}
                </p>
              )}

              <div className="formal-detail-table">
                <div className="formal-detail-row">
                  <span className="muted">Duty Status</span>
                  <strong className={selected.attendance_required ? "is-warn-text" : "is-ok-text"}>
                    {selected.attendance_required
                      ? "Reporting required"
                      : "Attendance exempt"}
                  </strong>
                </div>
                <div className="formal-detail-row">
                  <span className="muted">Verification</span>
                  <strong>
                    {selected.is_confirmed
                      ? "Confirmed statutory date"
                      : "Pending official notice"}
                  </strong>
                </div>
                <div className="formal-detail-row">
                  <span className="muted">Category</span>
                  <strong style={{ textTransform: "capitalize" }}>
                    {selected.holiday_type || "Public Holiday"}
                  </strong>
                </div>
              </div>

              <div className="holiday-inspector-actions">
                <button
                  type="button"
                  className="btn btn-secondary btn-compact"
                  onClick={() => downloadHolidayIcs(selected)}
                >
                  <DownloadIcon />
                  <span>Add to Calendar (.ics)</span>
                </button>
              </div>
            </aside>
          )}
        </div>
      ) : (
        <section className="card" style={{ marginBottom: 0 }}>
          <div className="empty-state">
            <CalendarEmptyIcon />
            <h2 style={{ marginBottom: 6 }}>No upcoming holidays listed</h2>
            <p className="muted" style={{ maxWidth: 420, margin: "0 auto" }}>
              Upcoming statutory holidays and observance notices will appear here once published in the database.
            </p>
          </div>
        </section>
      )}
    </div>
  );
}
