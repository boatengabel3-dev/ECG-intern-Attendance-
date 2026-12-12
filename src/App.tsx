import { Component, useCallback, useEffect, useMemo, useState, type ErrorInfo, type ReactNode } from "react";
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
import {
  BellIcon,
  CalendarIcon,
  HistoryIcon,
  HomeIcon,
  ShieldIcon,
} from "./components/Icons";
import { InternDashboard } from "./components/InternDashboard";
import {
  AuraBackground,
  PageTransition,
  SkeletonCard,
  ToastViewport,
} from "./components/MotionPrimitives";
import { NotificationsView } from "./components/NotificationsView";
import { OfflineIndicator } from "./components/OfflineIndicator";
import { SignUpView } from "./components/SignUpView";
import { SubpageHeader } from "./components/SubpageHeader";
import { WelcomeView } from "./components/WelcomeView";
import {
  loadCachedProfile,
  saveCachedProfile,
  syncAttendanceQueue,
} from "./offlineQueue";
import {
  NOTIFICATIONS_UPDATED_EVENT,
  buildHolidayWishCopy,
  fetchMergedNotifications,
  getGhanaTodayIso,
  hasShownHolidayToast,
  markHolidayToastShown,
  syncTodayHolidayAutoAlerts,
} from "./holidayAlerts";
import { isSupabaseConfigured, sb } from "./supabase";
import { useTheme, type ThemeMode } from "./theme";
import type { Profile, ToastMessage } from "./types";

const ADMIN_EMAILS = new Set(["mrkojo6957@gmail.com"]);

const PREVIEW_PROFILE: Profile = {
  id: "preview",
  full_name: "Preview User",
  intern_id: "ECG-PREVIEW",
  role: "coordinator",
  account_status: "active",
  facility_id: null,
};

const PREVIEW_FACILITY_NAMES: Record<string, string> = {
  "fac-bortianor": "ECG Bortianor Office",
  "fac-uenr-lt": "UENR LT BLOCK",
};

function getInitials(name: string | null | undefined): string {
  const parts = (name ?? "Intern").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "IN";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function AuthenticatedShell({
  profile,
  previewMode,
  dbAdminSynced,
  theme,
  onToggleTheme,
  onFacilityChange,
  onRefreshProfile,
  onSignOut,
}: {
  profile: Profile;
  previewMode: boolean;
  dbAdminSynced: boolean;
  theme: ThemeMode;
  onToggleTheme: () => void;
  onFacilityChange: (facilityId: string) => void;
  onRefreshProfile: () => Promise<void>;
  onSignOut: () => void;
}) {
  const location = useLocation();
  const navigate = useNavigate();
  const [alertCount, setAlertCount] = useState(0);
  const [facilityName, setFacilityName] = useState<string | null>(null);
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

  useEffect(() => {
    if (!profile.facility_id) {
      setFacilityName(null);
      return;
    }
    if (!sb) {
      setFacilityName(PREVIEW_FACILITY_NAMES[profile.facility_id] ?? null);
      return;
    }
    sb.from("facilities")
      .select("name")
      .eq("id", profile.facility_id)
      .maybeSingle()
      .then((res) => {
        const row = res.data as { name?: string } | null;
        setFacilityName(row?.name ?? null);
      });
  }, [profile.facility_id]);

  useEffect(() => {
    let active = true;

    const refreshHolidayAlerts = async () => {
      try {
        if (!previewMode) {
          await syncTodayHolidayAutoAlerts(sb, profile);
        }
        const { items, todayHolidays } = await fetchMergedNotifications(
          sb,
          profile
        );
        if (!active) return;
        setAlertCount(items.length);

        const todayIso = getGhanaTodayIso();
        for (const holiday of todayHolidays) {
          if (!hasShownHolidayToast(profile.id, holiday.id, todayIso)) {
            const { title, message } = buildHolidayWishCopy(holiday);
            pushToast("info", `${title} ${message}`);
            markHolidayToastShown(profile.id, holiday.id, todayIso);
          }
        }
      } catch {
        // Keep current count if temporary failure occurs
      }
    };

    void refreshHolidayAlerts();

    const onUpdated = () => {
      void fetchMergedNotifications(sb, profile).then(({ items }) => {
        if (active) setAlertCount(items.length);
      });
    };
    const onOnline = () => {
      void refreshHolidayAlerts();
    };
    const interval = setInterval(() => {
      void refreshHolidayAlerts();
    }, 60_000);

    window.addEventListener(NOTIFICATIONS_UPDATED_EVENT, onUpdated);
    window.addEventListener("online", onOnline);
    return () => {
      active = false;
      clearInterval(interval);
      window.removeEventListener(NOTIFICATIONS_UPDATED_EVENT, onUpdated);
      window.removeEventListener("online", onOnline);
    };
  }, [previewMode, profile, pushToast]);

  useEffect(() => {
    if (!sb || previewMode) return;
    const runSync = async () => {
      if (typeof navigator !== "undefined" && !navigator.onLine) return;
      const result = await syncAttendanceQueue(sb);
      if (result.synced > 0) {
        pushToast(
          "success",
          `Synced ${result.synced} offline attendance ${result.synced === 1 ? "record" : "records"}.`
        );
      }
    };
    void runSync();
    const onOnline = () => {
      void runSync();
    };
    window.addEventListener("online", onOnline);
    return () => {
      window.removeEventListener("online", onOnline);
    };
  }, [previewMode, pushToast]);

  const isAdmin = profile.role !== "intern";
  const isHomeRoute = location.pathname === "/";
  const isQuietRoute =
    location.pathname === "/admin" || location.pathname === "/history";
  const initials = getInitials(profile.full_name);

  useEffect(() => {
    if (
      isAdmin &&
      (location.pathname === "/signin" ||
        location.pathname === "/login" ||
        location.pathname === "/signup")
    ) {
      navigate("/admin", { replace: true });
    }
  }, [isAdmin, location.pathname, navigate]);

  const navItems = useMemo(
    () => [
      { path: "/", label: "Home", Icon: HomeIcon },
      { path: "/history", label: "History", Icon: HistoryIcon },
      { path: "/holidays", label: "Holidays", Icon: CalendarIcon },
      { path: "/alerts", label: "Alerts", count: alertCount, Icon: BellIcon },
      ...(isAdmin ? [{ path: "/admin", label: "Admin", Icon: ShieldIcon }] : []),
    ],
    [isAdmin, alertCount]
  );

  return (
    <>
      <AuraBackground quiet={isQuietRoute || isHomeRoute} authenticated />
      <div className="app-shell is-signedin">
        <SubpageHeader
          profile={profile}
          initials={initials}
          facilityName={facilityName}
          navItems={navItems}
          previewMode={previewMode}
          theme={theme}
          onToggleTheme={onToggleTheme}
          onSignOut={onSignOut}
        />

        <main className="main-viewport">
          <PageTransition routeKey={location.pathname}>
            <Routes location={location}>
              <Route
                path="/"
                element={
                  <InternDashboard
                    profile={profile}
                    previewMode={previewMode}
                    onRefreshProfile={onRefreshProfile}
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
                    profile={profile}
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
                      dbAdminSynced={dbAdminSynced}
                      previewFacilityId={profile.facility_id}
                      onPreviewFacilityChange={onFacilityChange}
                      onRefreshProfile={onRefreshProfile}
                      onToast={pushToast}
                    />
                  ) : (
                    <Navigate to="/" replace />
                  )
                }
              />
              <Route
                path="*"
                element={
                  <Navigate
                    to={
                      isAdmin &&
                      (location.pathname === "/signin" ||
                        location.pathname === "/login" ||
                        location.pathname === "/signup")
                        ? "/admin"
                        : "/"
                    }
                    replace
                  />
                }
              />
            </Routes>
          </PageTransition>
        </main>

        <nav className="mobile-nav" aria-label="Mobile navigation">
          {navItems.map((item) => {
            const active = location.pathname === item.path;
            const NavIcon = item.Icon;
            return (
              <button
                key={item.path}
                type="button"
                className={`mobile-nav-btn ${active ? "is-active" : ""}`}
                onClick={() => navigate(item.path)}
              >
                <span className="mobile-nav-icon">
                  <NavIcon />
                  {typeof item.count === "number" && item.count > 0 && (
                    <span className="mobile-nav-dot" aria-hidden="true" />
                  )}
                </span>
                <span>{item.label}</span>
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
  const { theme, toggleTheme } = useTheme();
  const [session, setSession] = useState<Session | null>(null);
  const [sessionReady, setSessionReady] = useState(!sb);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [profileLoading, setProfileLoading] = useState(false);
  const [previewMode, setPreviewMode] = useState(false);
  const [previewFacilityId, setPreviewFacilityId] = useState<string | null>(
    "fac-bortianor"
  );

  useEffect(() => {
    if (!sb) return;
    let settled = false;
    const guardTimer = setTimeout(() => {
      if (!settled) {
        setSessionReady(true);
      }
    }, 5000);

    sb.auth
      .getSession()
      .then(({ data }) => {
        settled = true;
        clearTimeout(guardTimer);
        setSession(data.session);
        setSessionReady(true);
      })
      .catch(() => {
        settled = true;
        clearTimeout(guardTimer);
        setSession(null);
        setSessionReady(true);
      });

    const { data } = sb.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession);
    });
    return () => {
      clearTimeout(guardTimer);
      data.subscription.unsubscribe();
    };
  }, []);

  const fetchMyProfile = useCallback(
    async (activeSession: Session): Promise<Profile | null> => {
      if (!sb) return null;
      const uid = activeSession.user.id;
      const emailLower = activeSession.user.email?.trim().toLowerCase() ?? "";

      if (typeof navigator !== "undefined" && !navigator.onLine) {
        return loadCachedProfile(uid);
      }

      try {
        const byUid = await sb
          .from("profiles")
          .select("id,full_name,intern_id,role,account_status,facility_id")
          .eq("auth_user_id", uid)
          .maybeSingle();

        if (byUid.data) {
          const row = byUid.data as Profile;
          if (ADMIN_EMAILS.has(emailLower) && row.role === "intern") {
            const ensured = await sb.rpc("ensure_my_profile").maybeSingle();
            const finalProf = (ensured.data as Profile | null) ?? row;
            saveCachedProfile(uid, finalProf);
            return finalProf;
          }
          saveCachedProfile(uid, row);
          return row;
        }

        const ensured = await sb.rpc("ensure_my_profile").maybeSingle();
        if (ensured.data) {
          const prof = ensured.data as Profile;
          saveCachedProfile(uid, prof);
          return prof;
        }

        if (emailLower) {
          const byEmail = await sb
            .from("profiles")
            .select("id,full_name,intern_id,role,account_status,facility_id")
            .ilike("email", emailLower)
            .maybeSingle();
          if (byEmail.data) {
            const prof = byEmail.data as Profile;
            saveCachedProfile(uid, prof);
            return prof;
          }
        }
      } catch {
        return loadCachedProfile(uid);
      }
      return loadCachedProfile(uid);
    },
    []
  );

  const refreshProfile = useCallback(async () => {
    if (!session) return;
    const next = await fetchMyProfile(session);
    if (next) setProfile(next);
  }, [fetchMyProfile, session]);

  useEffect(() => {
    if (!sb || !session) {
      setProfile(null);
      return;
    }
    let cancelled = false;
    setProfileLoading(true);

    void fetchMyProfile(session)
      .then((next) => {
        if (!cancelled) {
          setProfile(next);
          setProfileLoading(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setProfile(null);
          setProfileLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [fetchMyProfile, session]);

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
    const enterPreview = !isSupabaseConfigured
      ? () => setPreviewMode(true)
      : undefined;
    const unauthKey =
      location.pathname === "/login" ? "/signin" : location.pathname;

    return (
      <PageTransition routeKey={unauthKey}>
        <Routes location={location}>
          <Route
            path="/"
            element={<WelcomeView onEnterPreview={enterPreview} />}
          />
          <Route
            path="/signin"
            element={<AuthView onEnterPreview={enterPreview} />}
          />
          <Route
            path="/login"
            element={<AuthView onEnterPreview={enterPreview} />}
          />
          <Route
            path="/signup"
            element={<SignUpView onEnterPreview={enterPreview} />}
          />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </PageTransition>
    );
  }

  const sessionEmail = session?.user.email?.trim().toLowerCase() ?? "";
  const isAdminEmail = ADMIN_EMAILS.has(sessionEmail);
  const dbAdminSynced = Boolean(profile && profile.role !== "intern");

  const baseProfile: Profile = profile ?? {
    id: session?.user.id ?? PREVIEW_PROFILE.id,
    full_name:
      (session?.user.user_metadata?.full_name as string | undefined) ??
      session?.user.email ??
      PREVIEW_PROFILE.full_name,
    intern_id: null,
    role: isAdminEmail ? "system_admin" : "intern",
    account_status: "active",
    facility_id: null,
  };

  const effectiveProfile: Profile =
    isAdminEmail && baseProfile.role === "intern"
      ? { ...baseProfile, role: "system_admin", account_status: "active" }
      : baseProfile;

  const activeProfile: Profile = session
    ? effectiveProfile
    : { ...PREVIEW_PROFILE, facility_id: previewFacilityId };

  return (
    <AuthenticatedShell
      profile={activeProfile}
      previewMode={!session && previewMode}
      dbAdminSynced={!session || dbAdminSynced}
      theme={theme}
      onToggleTheme={toggleTheme}
      onFacilityChange={(facilityId) => {
        if (session) {
          setProfile((prev) =>
            prev
              ? { ...prev, facility_id: facilityId }
              : { ...effectiveProfile, facility_id: facilityId }
          );
        } else {
          setPreviewFacilityId(facilityId);
        }
      }}
      onRefreshProfile={refreshProfile}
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

class AppErrorBoundary extends Component<
  { children: ReactNode },
  { hasError: boolean }
> {
  state = { hasError: false };

  static getDerivedStateFromError(): { hasError: boolean } {
    return { hasError: true };
  }

  componentDidCatch(_error: Error, _info: ErrorInfo) {
    // Handled via fallback UI
  }

  render() {
    if (this.state.hasError) {
      return (
        <main className="main-viewport" style={{ paddingTop: 64, textAlign: "center" }}>
          <div className="card" style={{ maxWidth: 460, margin: "0 auto" }}>
            <h1 style={{ fontSize: "1.35rem", marginBottom: 8 }}>
              Unable to render portal view
            </h1>
            <p className="muted" style={{ marginBottom: 18 }}>
              A temporary browser state error occurred. Reload the page to restore your session.
            </p>
            <button
              type="button"
              className="btn"
              onClick={() => window.location.reload()}
            >
              Reload Portal
            </button>
          </div>
        </main>
      );
    }
    return this.props.children;
  }
}

export default function App() {
  return (
    <AppErrorBoundary>
      <BrowserRouter>
        <SessionGate />
        <OfflineIndicator />
      </BrowserRouter>
    </AppErrorBoundary>
  );
}
