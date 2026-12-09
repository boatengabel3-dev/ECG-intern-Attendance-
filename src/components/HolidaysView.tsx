import { useEffect, useState } from "react";
import { sb } from "../supabase";
import type { Holiday } from "../types";
import { CalendarEmptyIcon } from "./Icons";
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

    setLoading(true);
    sb.from("holidays")
      .select(
        "id,holiday_date,name,description,holiday_type,is_confirmed,attendance_required,notification_message"
      )
      .gte("holiday_date", new Date().toISOString().slice(0, 10))
      .order("holiday_date")
      .then((res) => {
        const list = (res.data as Holiday[] | null) ?? [];
        setHolidays(list);
        setSelectedId(list[0]?.id ?? null);
        setLoading(false);
      });
  }, []);

  const selected = holidays.find((h) => h.id === selectedId) ?? holidays[0] ?? null;

  return (
    <div className="dash-stagger">
      <div className="page-header">
        <div>
          <h1>Upcoming Holidays</h1>
          <p className="muted" style={{ margin: 0 }}>
            Ghana statutory holidays and intern attendance requirements
          </p>
        </div>
      </div>

      {loading ? (
        <SkeletonCard lines={5} />
      ) : holidays.length ? (
        <div className="holiday-grid">
          <section className="card" style={{ padding: 0, overflow: "hidden" }}>
            <div style={{ padding: "18px 20px", borderBottom: "1px solid var(--border-hairline)" }}>
              <h2 style={{ margin: 0 }}>Scheduled Dates</h2>
            </div>
            <div>
              {holidays.map((h) => (
                <button
                  key={h.id}
                  type="button"
                  className={`holiday-row-btn ${selected?.id === h.id ? "is-selected" : ""}`}
                  onClick={() => setSelectedId(h.id)}
                >
                  <div>
                    <div style={{ fontWeight: 600, color: "var(--text-primary)" }}>
                      {h.name}
                    </div>
                    <div className="muted" style={{ fontSize: 12.5 }}>
                      {formatHolidayDate(h.holiday_date)}
                      {!h.is_confirmed && " · Date to be confirmed"}
                    </div>
                  </div>
                  <span className="muted" style={{ fontSize: 12.5, whiteSpace: "nowrap" }}>
                    {h.attendance_required ? "Attendance required" : "Off day"}
                  </span>
                </button>
              ))}
            </div>
          </section>

          {selected && (
            <aside
              key={selected.id}
              className="card holiday-detail-panel"
              aria-label="Selected holiday details"
            >
              <div className="muted" style={{ fontSize: 12.5, marginBottom: 6 }}>
                {formatHolidayDate(selected.holiday_date)}
              </div>
              <h2 style={{ fontSize: "1.2rem", marginBottom: 10 }}>
                {selected.name}
              </h2>
              <p className="muted" style={{ marginBottom: 14 }}>
                {selected.description ||
                  "Official statutory holiday observed across ECG internship stations."}
              </p>

              <div
                style={{
                  paddingTop: 14,
                  borderTop: "1px solid var(--border-hairline)",
                  display: "grid",
                  gap: 10,
                  fontSize: 13.5,
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
                  <span className="muted">Attendance</span>
                  <span style={{ fontWeight: 600 }}>
                    {selected.attendance_required ? "Required" : "Not required"}
                  </span>
                </div>
                <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
                  <span className="muted">Confirmation</span>
                  <span style={{ fontWeight: 600 }}>
                    {selected.is_confirmed
                      ? "Confirmed date"
                      : "Pending official announcement"}
                  </span>
                </div>
              </div>
            </aside>
          )}
        </div>
      ) : (
        <section className="card">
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
