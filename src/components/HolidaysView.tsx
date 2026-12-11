import { useEffect, useMemo, useState } from "react";
import ghanaHolidayPhotoUrl from "../assets/images/ghana_holiday_flag_1797026538911.jpg";
import { loadCachedHolidays, saveCachedHolidays } from "../offlineQueue";
import { sb } from "../supabase";
import type { Holiday } from "../types";
import { CalendarEmptyIcon, CalendarIcon } from "./Icons";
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

function getDateBadgeParts(iso: string): { day: string; month: string } {
  const d = new Date(`${iso}T00:00:00Z`);
  return {
    day: d.toLocaleDateString("en-GB", { timeZone: "UTC", day: "2-digit" }),
    month: d.toLocaleDateString("en-GB", { timeZone: "UTC", month: "short" }),
  };
}

export function HolidaysView({ previewMode = false }: { previewMode?: boolean }) {
  const [holidays, setHolidays] = useState<Holiday[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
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
          setSelectedId(list[0]?.id ?? null);
          saveCachedHolidays(list);
        }
        setLoading(false);
      });
  }, []);

  const selected = holidays.find((h) => h.id === selectedId) ?? holidays[0] ?? null;
  const stats = useMemo(
    () => ({
      total: holidays.length,
      exempt: holidays.filter((h) => !h.attendance_required).length,
      confirmed: holidays.filter((h) => h.is_confirmed).length,
    }),
    [holidays]
  );

  return (
    <div className="dash-stagger formal-page-stack">
      {/* Formal Corporate Holiday Header */}
      <section className="formal-sub-banner" aria-label="Ghana statutory holiday schedule">
        <div className="formal-sub-banner-copy">
          <p className="formal-kicker">Public Holidays</p>
          <h1>Upcoming Public Holidays</h1>
          <p className="muted" style={{ margin: 0 }}>
            Scheduled public holidays and attendance requirements
          </p>
        </div>

        <div className="formal-sub-banner-right">
          <div className="formal-mini-metrics">
            <div className="formal-mini-metric">
              <strong className="mono">{stats.total}</strong>
              <span>Scheduled</span>
            </div>
            <div className="formal-mini-metric">
              <strong className="mono">{stats.exempt}</strong>
              <span>Exempt Days</span>
            </div>
            <div className="formal-mini-metric">
              <strong className="mono">{stats.confirmed}</strong>
              <span>Confirmed</span>
            </div>
          </div>
          <div className="formal-banner-thumb" aria-hidden="true">
            <img
              src={ghanaHolidayPhotoUrl}
              alt="Ghana national flag flying at a sunlit civic plaza in Accra"
              referrerPolicy="no-referrer"
            />
          </div>
        </div>
      </section>

      {loading ? (
        <SkeletonCard lines={5} />
      ) : holidays.length ? (
        <div className="holiday-grid">
          <section className="card" style={{ padding: 0, overflow: "hidden", marginBottom: 0 }}>
            <div className="formal-card-subheader">
              <h2 style={{ margin: 0 }}>Observance Schedule</h2>
              <span className="muted mono">{holidays.length} listed</span>
            </div>
            <div>
              {holidays.map((h) => {
                const { day, month } = getDateBadgeParts(h.holiday_date);
                return (
                  <button
                    key={h.id}
                    type="button"
                    className={`holiday-row-btn ${
                      selected?.id === h.id ? "is-selected" : ""
                    }`}
                    onClick={() => setSelectedId(h.id)}
                  >
                    <div className="holiday-row-main">
                      <div className="holiday-date-box" aria-hidden="true">
                        <span className="holiday-date-day mono">{day}</span>
                        <span className="holiday-date-mon">{month}</span>
                      </div>
                      <div style={{ minWidth: 0 }}>
                        <div className="holiday-row-title">{h.name}</div>
                        <div className="muted" style={{ fontSize: 13 }}>
                          {formatHolidayDate(h.holiday_date)}
                          {!h.is_confirmed && " · Subject to confirmation"}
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
          </section>

          {selected && (
            <aside
              key={selected.id}
              className="card holiday-detail-panel"
              style={{ marginBottom: 0 }}
              aria-label="Selected holiday details"
            >
              <div className="formal-detail-kicker">
                <CalendarIcon />
                <span>{formatHolidayDate(selected.holiday_date)}</span>
              </div>
              <h2 style={{ fontSize: "1.3rem", marginBottom: 10 }}>
                {selected.name}
              </h2>
              <p className="muted" style={{ marginBottom: 18, lineHeight: 1.6 }}>
                {selected.description ||
                  "Official statutory holiday observed across all Electricity Company of Ghana internship stations."}
              </p>

              <div className="formal-detail-table">
                <div className="formal-detail-row">
                  <span className="muted">Duty Status</span>
                  <strong>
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
