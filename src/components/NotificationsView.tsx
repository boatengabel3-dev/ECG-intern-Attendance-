import { useCallback, useEffect, useMemo, useState } from "react";
import internsPhotoUrl from "../assets/images/ecg_interns_facility_1796788398394.jpg";
import {
  NOTIFICATIONS_UPDATED_EVENT,
  emitNotificationsUpdated,
  fetchMergedNotifications,
  persistDismissedAlertKey,
  syncTodayHolidayAutoAlerts,
} from "../holidayAlerts";
import { sb } from "../supabase";
import type { Holiday, NotificationItem, Profile } from "../types";
import { CalendarEmptyIcon, CloseIcon } from "./Icons";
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
  profile,
  previewMode = false,
  onCountChange,
}: {
  profile: Profile;
  previewMode?: boolean;
  onCountChange: (count: number) => void;
}) {
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [todayHolidays, setTodayHolidays] = useState<Holiday[]>([]);
  const [removingIds, setRemovingIds] = useState<Record<string, boolean>>({});
  const [category, setCategory] = useState<"all" | "holiday" | "attendance">("all");
  const [loading, setLoading] = useState(!previewMode);

  const loadNotices = useCallback(async () => {
    if (!previewMode) {
      await syncTodayHolidayAutoAlerts(sb, profile);
    }
    const res = await fetchMergedNotifications(sb, profile);
    setItems(res.items);
    setTodayHolidays(res.todayHolidays);
    onCountChange(res.items.length);
    setLoading(false);
  }, [onCountChange, previewMode, profile]);

  useEffect(() => {
    setLoading(!previewMode);
    void loadNotices();

    const onUpdated = () => {
      void fetchMergedNotifications(sb, profile).then((res) => {
        setItems(res.items);
        setTodayHolidays(res.todayHolidays);
        onCountChange(res.items.length);
      });
    };

    window.addEventListener(NOTIFICATIONS_UPDATED_EVENT, onUpdated);
    return () => {
      window.removeEventListener(NOTIFICATIONS_UPDATED_EVENT, onUpdated);
    };
  }, [loadNotices, onCountChange, previewMode, profile]);

  const dismissNotification = (item: NotificationItem) => {
    setRemovingIds((prev) => ({ ...prev, [item.id]: true }));
    persistDismissedAlertKey(profile.id, item);
    setTimeout(() => {
      setItems((prev) => {
        const next = prev.filter((x) => x.id !== item.id);
        onCountChange(next.length);
        return next;
      });
      setRemovingIds((prev) => {
        const copy = { ...prev };
        delete copy[item.id];
        return copy;
      });
      emitNotificationsUpdated();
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
      {/* Split Subpage Hero */}
      <section className="subpage-hero-card" aria-label="Station notices header">
        <div className="subpage-hero-copy">
          <div>
            <p className="formal-kicker">Station Bulletin</p>
            <h1 className="subpage-hero-title">Notices &amp; Alerts</h1>
            <p className="subpage-hero-sub">
              Official station bulletins, automatic holiday wishes, and attendance notices
            </p>
          </div>
          <div className="holiday-next-strip">
            <span className="holiday-next-label">Active Bulletins</span>
            <span className="holiday-next-sep" aria-hidden="true">·</span>
            <strong className="mono tabular">{items.length}</strong>
            {todayHolidays.length > 0 && (
              <>
                <span className="holiday-next-sep" aria-hidden="true">·</span>
                <span className="holiday-next-when">
                  Today: {todayHolidays.map((h) => h.name).join(", ")}
                </span>
              </>
            )}
          </div>
        </div>

        <div className="subpage-hero-media">
          <img
            src={internsPhotoUrl}
            alt="ECG internship operations team"
            referrerPolicy="no-referrer"
          />
          <div className="subpage-hero-scrim" aria-hidden="true" />
          <div className="subpage-hero-caption">
            <span className="subpage-caption-kicker">Operations Desk</span>
            <strong>Station Communications</strong>
            <span>Electricity Company of Ghana</span>
          </div>
        </div>
      </section>

      {loading ? (
        <SkeletonCard lines={4} />
      ) : (
        <section className="card ledger-card" style={{ marginBottom: 0 }}>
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
            <span className="muted mono tabular">
              {filteredItems.length} {filteredItems.length === 1 ? "alert" : "alerts"}
            </span>
          </div>

          {filteredItems.length ? (
            <div className="notice-ledger-list">
              {filteredItems.map((n) => (
                <article
                  key={n.id}
                  className={`notif-item formal-notif-card ${
                    removingIds[n.id] ? "is-removing" : ""
                  }`}
                >
                  <div className="formal-notif-lead">
                    <div>
                      <div className="formal-notif-meta">
                        <span className="mono tabular">
                          {formatNoticeTimestamp(n.created_at)}
                        </span>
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
                    onClick={() => dismissNotification(n)}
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
                Scheduled holiday greetings and station notices will appear here automatically.
              </p>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
