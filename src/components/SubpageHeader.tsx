import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import type { ThemeMode } from "../theme";
import type { Profile } from "../types";
import {
  AlertTriangleIcon,
  BellIcon,
  BuildingIcon,
  CalendarIcon,
  MoonIcon,
  SunIcon,
} from "./Icons";
import { PWAInstallButton } from "./PWAInstallButton";

interface NavItem {
  path: string;
  label: string;
  count?: number;
}

export function SubpageHeader({
  profile,
  initials,
  facilityName,
  alertCount,
  navItems,
  previewMode,
  theme,
  onToggleTheme,
  onSignOut,
}: {
  profile: Profile;
  initials: string;
  facilityName: string | null;
  alertCount: number;
  navItems: NavItem[];
  previewMode: boolean;
  theme: ThemeMode;
  onToggleTheme: () => void;
  onSignOut: () => void;
}) {
  const navigate = useNavigate();
  const location = useLocation();
  const [now, setNow] = useState(() => new Date());
  const [avatarOpen, setAvatarOpen] = useState(false);
  const avatarMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 30000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!avatarOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (
        avatarMenuRef.current &&
        !avatarMenuRef.current.contains(e.target as Node)
      ) {
        setAvatarOpen(false);
      }
    };
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setAvatarOpen(false);
    };
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onEsc);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onEsc);
    };
  }, [avatarOpen]);

  const hour = now.getUTCHours();
  const greeting =
    hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  const firstName = (profile.full_name ?? "Intern").trim().split(/\s+/)[0];

  const roleText =
    profile.role === "intern"
      ? profile.intern_id
        ? `IT Intern · ${profile.intern_id}`
        : "ECG Intern"
      : "Station Coordinator";

  const formattedDate = now.toLocaleDateString("en-GB", {
    timeZone: "Africa/Accra",
    weekday: "long",
    day: "2-digit",
    month: "short",
    year: "numeric",
  });

  const formattedTime = now.toLocaleTimeString("en-US", {
    timeZone: "Africa/Accra",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });

  const isAdmin = profile.role !== "intern";

  return (
    <header className="ecg-subpage-header" aria-label="ECG portal header">
      <div className="ecg-subpage-header-inner">
        {/* Top Row: Crest + Title + Desktop Nav + Theme + Bell + Avatar */}
        <div className="ecg-subpage-top">
          <a
            href="/"
            className="ecg-subpage-brand"
            onClick={(e) => {
              e.preventDefault();
              navigate("/");
            }}
          >
            <span className="ecg-subpage-logo">
              <img
                src="/ecg-logo.jpg"
                alt="Electricity Company of Ghana crest"
                referrerPolicy="no-referrer"
              />
            </span>
            <span className="ecg-subpage-brand-title">
              ECG Intern Attendance
            </span>
          </a>

          <nav className="ecg-subpage-nav" aria-label="Primary navigation">
            {navItems.map((item) => {
              const active = location.pathname === item.path;
              return (
                <button
                  key={item.path}
                  type="button"
                  className={`ecg-subpage-nav-link ${active ? "is-active" : ""}`}
                  onClick={() => navigate(item.path)}
                >
                  <span>{item.label}</span>
                  {typeof item.count === "number" && item.count > 0 && (
                    <span className="ecg-subpage-nav-count">{item.count}</span>
                  )}
                </button>
              );
            })}
          </nav>

          <div className="ecg-subpage-tools">
            <button
              type="button"
              className="ecg-subpage-icon-btn"
              aria-label={
                theme === "dark" ? "Switch to light mode" : "Switch to dark mode"
              }
              title={
                theme === "dark" ? "Switch to light mode" : "Switch to dark mode"
              }
              onClick={onToggleTheme}
            >
              {theme === "dark" ? <SunIcon /> : <MoonIcon />}
            </button>

            <button
              type="button"
              className="ecg-subpage-icon-btn ecg-subpage-bell"
              aria-label="Open alerts and notifications"
              onClick={() => navigate("/alerts")}
            >
              <BellIcon />
              {alertCount > 0 && (
                <span className="ecg-subpage-bell-dot" aria-hidden="true" />
              )}
            </button>

            <div className="ecg-subpage-avatar-wrap" ref={avatarMenuRef}>
              <button
                type="button"
                className="ecg-subpage-avatar-btn"
                aria-label="Account menu"
                aria-expanded={avatarOpen}
                onClick={() => setAvatarOpen((prev) => !prev)}
              >
                <span className="ecg-subpage-avatar-initials">{initials}</span>
                <span
                  className="ecg-subpage-online-dot"
                  aria-hidden="true"
                />
              </button>

              {avatarOpen && (
                <div className="ecg-subpage-popover" role="menu">
                  <div className="ecg-subpage-popover-head">
                    <strong>{profile.full_name ?? "Intern"}</strong>
                    <span className="mono">
                      {profile.intern_id ?? profile.role}
                    </span>
                  </div>
                  <div className="ecg-subpage-popover-pwa">
                    <PWAInstallButton variant="topbar" />
                  </div>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setAvatarOpen(false);
                      onToggleTheme();
                    }}
                  >
                    {theme === "dark" ? "Use Light Mode" : "Use Dark Mode"}
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setAvatarOpen(false);
                      navigate("/");
                    }}
                  >
                    Back to Home
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="is-danger"
                    onClick={() => {
                      setAvatarOpen(false);
                      onSignOut();
                    }}
                  >
                    {previewMode ? "Exit preview" : "Sign out"}
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="ecg-subpage-divider" aria-hidden="true" />

        {/* Greeting & Identity Block matching sample header */}
        <div className="ecg-subpage-hero">
          <h1 className="ecg-subpage-greeting">
            {greeting}, {firstName}
          </h1>
          <p className="ecg-subpage-meta">
            {profile.full_name ?? "Intern"} · {roleText} ·{" "}
            {facilityName ?? "Accra Head Office"}
          </p>
          <p className="ecg-subpage-date">
            <CalendarIcon />
            <span>
              {formattedDate} · {formattedTime}
            </span>
          </p>

          <div className="ecg-subpage-status-row">
            {facilityName ? (
              <div className="ecg-subpage-status-pill is-assigned">
                <BuildingIcon />
                <span>{facilityName}</span>
              </div>
            ) : (
              <button
                type="button"
                className="ecg-subpage-status-pill is-pending"
                onClick={() => navigate(isAdmin ? "/admin" : "/")}
              >
                <AlertTriangleIcon />
                <span>Awaiting Administrator Station Assignment</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </header>
  );
}
