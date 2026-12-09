import { useCallback, useEffect, useMemo, useState } from "react";
import {
  BrowserRouter,
  Navigate,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from "react-router-dom";
import type { Session } from "@supabase/supabase-js";
import { AdminDashboard } from "./components/AdminDashboard";
import { AuthView } from "./components/AuthView";
import { HistoryView } from "./components/HistoryView";
import { HolidaysView } from "./components/HolidaysView";
import { InternDashboard } from "./components/InternDashboard";
import {
  AuraBackground,
  PageTransition,
  SkeletonCard,
  ToastViewport,
} from "./components/MotionPrimitives";
import { NotificationsView } from "./components/NotificationsView";
import { isSupabaseConfigured, sb } from "./supabase";
import type { Profile, ToastMessage } from "./types";

const PREVIEW_PROFILE: Profile = {
  id: "preview",
  full_name: "Preview User",
  intern_id: "ECG-PREVIEW",
  role: "coordinator",
  account_status: "active",
  facility_id: null,
};

function AuthenticatedShell({
  profile,
  previewMode,
  onSignOut,
}: {
  profile: Profile;
  previewMode: boolean;
  onSignOut: () => void;
}) {
  const location = useLocation();
  const navigate = useNavigate();
  const [alertCount, setAlertCount] = useState(0);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const pushToast = useCallback(
    (kind: ToastMessage["kind"], text: string) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => [...prev, { id, kind, text }]);
      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 4200);
    },
    []
  );

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const isAdmin = profile.role !== "intern";
  const isQuietRoute = location.pathname === "/admin" || location.pathname === "/history";

  const navItems = useMemo(
    () => [
      { path: "/", label: "Home" },
      { path: "/history", label: "History" },
      { path: "/holidays", label: "Holidays" },
      { path: "/alerts", label: "Alerts", count: alertCount },
      ...(isAdmin ? [{ path: "/admin", label: "Admin" }] : []),
    ],
    [isAdmin, alertCount]
  );

  return (
    <>
      <AuraBackground quiet={isQuietRoute} />
      <div className="app-shell">
        <header className="topbar">
          <div className="topbar-inner">
            <a
              href="/"
              className="brand-lockup"
              onClick={(e) => {
                e.preventDefault();
                navigate("/");
              }}
            >
              <img
                className="brand-logo"
                src="/ecg-logo.jpg"
                alt="ECG logo"
                referrerPolicy="no-referrer"
              />
              <span className="brand-title">ECG Intern Attendance</span>
            </a>

            <nav className="desktop-nav" aria-label="Primary navigation">
              {navItems.map((item) => {
                const active = location.pathname === item.path;
                return (
                  <button
                    key={item.path}
                    type="button"
                    className={`nav-link ${active ? "is-active" : ""}`}
                    onClick={() => navigate(item.path)}
                  >
                    <span>{item.label}</span>
                    {typeof item.count === "number" && item.count > 0 && (
                      <span className="nav-count">{item.count}</span>
                    )}
                  </button>
                );
              })}
            </nav>

            <div className="topbar-actions">
              <span className="user-meta">
                {profile.full_name ?? "User"} ·{" "}
                <span className="mono">{profile.intern_id ?? profile.role}</span>
              </span>
              <button
                type="button"
                className="btn btn-secondary btn-compact"
                onClick={onSignOut}
              >
                {previewMode ? "Exit preview" : "Sign out"}
              </button>
            </div>
          </div>
        </header>

        <main className="main-viewport">
          <PageTransition routeKey={location.pathname}>
            <Routes location={location}>
              <Route
                path="/"
                element={
                  <InternDashboard
                    profile={profile}
                    previewMode={previewMode}
                    onToast={pushToast}
                  />
                }
              />
              <Route
                path="/history"
                element={<HistoryView previewMode={previewMode} />}
              />
              <Route
                path="/holidays"
                element={<HolidaysView previewMode={previewMode} />}
              />
              <Route
                path="/alerts"
                element={
                  <NotificationsView
                    previewMode={previewMode}
                    onCountChange={setAlertCount}
                  />
                }
              />
              <Route
                path="/admin"
                element={
                  isAdmin ? (
                    <AdminDashboard
                      adminProfileId={profile.id}
                      previewMode={previewMode}
                      onToast={pushToast}
                    />
                  ) : (
                    <Navigate to="/" replace />
                  )
                }
              />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </PageTransition>
        </main>

        <nav className="mobile-nav" aria-label="Mobile navigation">
          {navItems.map((item) => {
            const active = location.pathname === item.path;
            return (
              <button
                key={item.path}
                type="button"
                className={`mobile-nav-btn ${active ? "is-active" : ""}`}
                onClick={() => navigate(item.path)}
              >
                <span>{item.label}</span>
                {typeof item.count === "number" && item.count > 0 && (
                  <span className="nav-count">{item.count}</span>
                )}
              </button>
            );
          })}
        </nav>

        <ToastViewport toasts={toasts} onDismiss={dismissToast} />
      </div>
    </>
  );
}

function SessionGate() {
  const location = useLocation();
  const [session, setSession] = useState<Session | null>(null);
  const [sessionReady, setSessionReady] = useState(!sb);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [profileLoading, setProfileLoading] = useState(false);
  const [previewMode, setPreviewMode] = useState(false);

  useEffect(() => {
    if (!sb) return;
    sb.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setSessionReady(true);
    });
    const { data } = sb.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession);
    });
    return () => data.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!sb || !session) {
      setProfile(null);
      return;
    }
    setProfileLoading(true);
    sb.from("profiles")
      .select("id,full_name,intern_id,role,account_status,facility_id")
      .eq("auth_user_id", session.user.id)
      .maybeSingle()
      .then((res) => {
        setProfile((res.data as Profile | null) ?? null);
        setProfileLoading(false);
      });
  }, [session]);

  if (!sessionReady || (session && profileLoading)) {
    return (
      <>
        <AuraBackground />
        <main className="main-viewport" style={{ paddingTop: 56 }}>
          <div style={{ maxWidth: 640, margin: "0 auto" }}>
            <SkeletonCard lines={4} />
          </div>
        </main>
      </>
    );
  }

  if (!session && !(previewMode && !isSupabaseConfigured)) {
    return (
      <AuthView
        initialSignUpOpen={location.pathname === "/signup"}
        onEnterPreview={
          !isSupabaseConfigured ? () => setPreviewMode(true) : undefined
        }
      />
    );
  }

  if (session && (!profile || profile.account_status !== "active")) {
    return (
      <>
        <AuraBackground />
        <main className="auth-viewport">
          <div className="auth-shell">
            <div className="auth-card" style={{ textAlign: "center" }}>
              <img
                className="auth-logo"
                src="/ecg-logo.jpg"
                alt="ECG logo"
                referrerPolicy="no-referrer"
              />
              <h2>Account access pending</h2>
              <p className="muted" style={{ marginBottom: 20 }}>
                Your account has not been activated yet. Please contact your
                internship coordinator.
              </p>
              <button
                type="button"
                className="btn btn-secondary"
                style={{ width: "100%" }}
                onClick={() => void sb?.auth.signOut()}
              >
                Sign out
              </button>
            </div>
          </div>
        </main>
      </>
    );
  }

  return (
    <AuthenticatedShell
      profile={profile ?? PREVIEW_PROFILE}
      previewMode={!session && previewMode}
      onSignOut={() => {
        if (session && sb) {
          void sb.auth.signOut();
        } else {
          setPreviewMode(false);
        }
      }}
    />
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <SessionGate />
    </BrowserRouter>
  );
}
