import { useEffect, useState } from "react";
import { sb } from "../supabase";
import type { NotificationItem } from "../types";
import { CalendarEmptyIcon, CloseIcon } from "./Icons";
import { SkeletonCard } from "./MotionPrimitives";

export function NotificationsView({
  previewMode = false,
  onCountChange,
}: {
  previewMode?: boolean;
  onCountChange: (count: number) => void;
}) {
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [removingIds, setRemovingIds] = useState<Record<string, boolean>>({});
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

  return (
    <div className="dash-stagger">
      <div className="page-header">
        <div>
          <h1>Notifications</h1>
          <p className="muted" style={{ margin: 0 }}>
            Holiday notices and attendance alerts
          </p>
        </div>
      </div>

      {loading ? (
        <SkeletonCard lines={4} />
      ) : (
        <section className="card">
          {items.length ? (
            <div>
              {items.map((n) => (
                <div
                  key={n.id}
                  className={`notif-item ${removingIds[n.id] ? "is-removing" : ""}`}
                >
                  <div>
                    <div style={{ fontWeight: 600, marginBottom: 4 }}>
                      {n.title}
                    </div>
                    <p className="muted" style={{ margin: 0 }}>
                      {n.message}
                    </p>
                  </div>
                  <button
                    type="button"
                    className="modal-close"
                    aria-label={`Dismiss ${n.title}`}
                    onClick={() => dismissNotification(n.id)}
                  >
                    <CloseIcon />
                  </button>
                </div>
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
