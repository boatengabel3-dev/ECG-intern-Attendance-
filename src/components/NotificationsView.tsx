import { useEffect, useMemo, useState } from "react";
import internsPhotoUrl from "../assets/images/ecg_interns_facility_1796788398394.jpg";
import { sb } from "../supabase";
import type { NotificationItem } from "../types";
import { BellIcon, CalendarEmptyIcon, CloseIcon } from "./Icons";
import { SkeletonCard } from "./MotionPrimitives";

function formatNoticeTimestamp(iso?: string): string {
  if (!iso) return "Official Notice";
  return new Date(iso).toLocaleDateString("en-GB", {
    timeZone: "Africa/Accra",
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

export function NotificationsView({
  previewMode = false,
  onCountChange,
}: {
  previewMode?: boolean;
  onCountChange: (count: number) => void;
}) {
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [removingIds, setRemovingIds] = useState<Record<string, boolean>>({});
  const [category, setCategory] = useState<"all" | "holiday" | "attendance">("all");
  const [loading, setLoading] = useState(!previewMode);

  useEffect(() => {
    if (!sb) {
      setItems([]);
      onCountChange(0);
      setLoading(false);
      return;
    }

    setLoading(true);
    sb.from("notifications")
      .select("id,title,message,notification_type,created_at")
      .order("created_at", { ascending: false })
      .limit(30)
      .then((res) => {
        const list = (res.data as NotificationItem[] | null) ?? [];
        setItems(list);
        onCountChange(list.length);
        setLoading(false);
      });
  }, [onCountChange]);

  const dismissNotification = (id: string) => {
    setRemovingIds((prev) => ({ ...prev, [id]: true }));
    setTimeout(() => {
      setItems((prev) => {
        const next = prev.filter((item) => item.id !== id);
        onCountChange(next.length);
        return next;
      });
      setRemovingIds((prev) => {
        const copy = { ...prev };
        delete copy[id];
        return copy;
      });
    }, 175);
  };

  const filteredItems = useMemo(() => {
    if (category === "all") return items;
    return items.filter((item) =>
      (item.notification_type ?? "").toLowerCase().includes(category)
    );
  }, [items, category]);

  return (
    <div className="dash-stagger formal-page-stack">
      {/* Formal Corporate Notices Banner */}
      <section className="formal-sub-banner" aria-label="Station notices header">
        <div className="formal-sub-banner-copy">
          <p className="formal-kicker">Official Station Communications</p>
          <h1>Notices &amp; Alerts</h1>
          <p className="muted" style={{ margin: 0 }}>
            Statutory holiday circulars, schedule updates, and attendance alerts
          </p>
        </div>

        <div className="formal-sub-banner-right">
          <div className="formal-mini-metrics">
            <div className="formal-mini-metric">
              <strong className="mono">{items.length}</strong>
              <span>Active Notices</span>
            </div>
          </div>
          <div className="formal-banner-thumb" aria-hidden="true">
            <img
              src={internsPhotoUrl}
              alt="ECG internship operations team"
              referrerPolicy="no-referrer"
            />
          </div>
        </div>
      </section>

      {loading ? (
        <SkeletonCard lines={4} />
      ) : (
        <section className="card" style={{ marginBottom: 0 }}>
          <div className="toolbar">
            <div className="segmented-bar" role="tablist" aria-label="Notice filter">
              {(["all", "holiday", "attendance"] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  role="tab"
                  aria-selected={category === tab}
                  className={`segmented-btn ${category === tab ? "is-active" : ""}`}
                  onClick={() => setCategory(tab)}
                >
                  {tab === "all"
                    ? "All Notices"
                    : tab === "holiday"
                      ? "Holidays"
                      : "Attendance"}
                </button>
              ))}
            </div>
            <span className="muted mono">
              {filteredItems.length} {filteredItems.length === 1 ? "alert" : "alerts"}
            </span>
          </div>

          {filteredItems.length ? (
            <div>
              {filteredItems.map((n) => (
                <article
                  key={n.id}
                  className={`notif-item formal-notif-card ${
                    removingIds[n.id] ? "is-removing" : ""
                  }`}
                >
                  <div className="formal-notif-lead">
                    <span className="formal-notif-icon" aria-hidden="true">
                      <BellIcon />
                    </span>
                    <div>
                      <div className="formal-notif-meta">
                        <span>{formatNoticeTimestamp(n.created_at)}</span>
                        {n.notification_type && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span style={{ textTransform: "capitalize" }}>
                              {n.notification_type.replace(/_/g, " ")}
                            </span>
                          </>
                        )}
                      </div>
                      <h2 className="formal-notif-title">{n.title}</h2>
                      <p className="muted" style={{ margin: 0, lineHeight: 1.55 }}>
                        {n.message}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    className="modal-close"
                    aria-label={`Dismiss ${n.title}`}
                    onClick={() => dismissNotification(n.id)}
                  >
                    <CloseIcon />
                  </button>
                </article>
              ))}
            </div>
          ) : (
            <div className="empty-state">
              <CalendarEmptyIcon />
              <h2 style={{ marginBottom: 6 }}>No active alerts</h2>
              <p className="muted" style={{ maxWidth: 400, margin: "0 auto" }}>
                Scheduled holiday reminders and station notices will appear here when issued.
              </p>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
