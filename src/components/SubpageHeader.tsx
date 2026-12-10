import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import type { ThemeMode } from "../theme";
import type { Profile } from "../types";
import {
  AlertTriangleIcon,
  BuildingIcon,
  CalendarIcon,
  CloseIcon,
  MenuIcon,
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
  navItems,
  previewMode,
  theme,
  onToggleTheme,
  onSignOut,
}: {
  profile: Profile;
  initials: string;
  facilityName: string | null;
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
  const [menuOpen, setMenuOpen] = useState(false);
  const avatarMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 30000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    setMenuOpen(false);
    setAvatarOpen(false);
  }, [location.pathname]);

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

  useEffect(() => {
    if (!menuOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuOpen(false);
    };
    document.addEventListener("keydown", onEsc);
    return () => {
      document.body.style.overflow = prevOverflow;
      document.removeEventListener("keydown", onEsc);
    };
  }, [menuOpen]);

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
    <>
      <header className="ecg-subpage-header" aria-label="ECG portal header">
        <div className="ecg-subpage-bg" aria-hidden="true" />
        <div className="ecg-subpage-wave-wrap" aria-hidden="true">
          <svg
            className="ecg-subpage-wave-svg"
            viewBox="0 0 1200 100"
            preserveAspectRatio="none"
          >
            <defs>
              <linearGradient id="ecgSubpageBlueGrad" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="var(--ecg-wave-grad-start)" />
                <stop offset="52%" stopColor="var(--ecg-wave-grad-mid)" />
                <stop offset="100%" stopColor="var(--ecg-wave-grad-end)" />
              </linearGradient>
            </defs>
            <path
              d="M0,0 L1200,0 L1200,27 C1020,59 820,-1 600,33 C380,67 160,69 0,35 Z"
              fill="url(#ecgSubpageBlueGrad)"
            />
            <path
              d="M0,34 C160,68 380,66 600,32 C820,-2 1020,58 1200,26 L1200,62 C1020,94 820,34 600,68 C380,102 160,104 0,70 Z"
              fill="#FACC15"
            />
            <path
              d="M0,46 C160,80 380,78 600,44 C820,10 1020,70 1200,38 L1200,62 C1020,94 820,34 600,68 C380,102 160,104 0,70 Z"
              fill="#DC2626"
            />
            <path
              d="M0,58 C160,92 380,90 600,56 C820,22 1020,82 1200,50 L1200,62 C1020,94 820,34 600,68 C380,102 160,104 0,70 Z"
              fill="#16A34A"
            />
          </svg>
        </div>
        <div className="ecg-subpage-header-inner">
          {/* Top Row: Crest + Title + Desktop Nav + 3-Bar Menu + Theme + Avatar */}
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
                Intern Attendance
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
                      <span className="ecg-subpage-nav-count">
                        {item.count}
                      </span>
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
                  theme === "dark"
                    ? "Switch to light mode"
                    : "Switch to dark mode"
                }
                title={
                  theme === "dark"
                    ? "Switch to light mode"
                    : "Switch to dark mode"
                }
                onClick={onToggleTheme}
              >
                {theme === "dark" ? <SunIcon /> : <MoonIcon />}
              </button>

              <button
                type="button"
                className={`ecg-subpage-icon-btn ecg-subpage-menu-btn ${menuOpen ? "is-open" : ""}`}
                aria-label={
                  menuOpen ? "Close navigation menu" : "Open navigation menu"
                }
                aria-expanded={menuOpen}
                aria-controls="ecg-nav-menu"
                onClick={() => {
                  setAvatarOpen(false);
                  setMenuOpen((prev) => !prev);
                }}
              >
                {menuOpen ? <CloseIcon /> : <MenuIcon />}
              </button>

              <div className="ecg-subpage-avatar-wrap" ref={avatarMenuRef}>
                <button
                  type="button"
                  className="ecg-subpage-avatar-btn"
                  aria-label="Account menu"
                  aria-expanded={avatarOpen}
                  onClick={() => {
                    setMenuOpen(false);
                    setAvatarOpen((prev) => !prev);
                  }}
                >
                  <span className="ecg-subpage-avatar-initials">
                    {initials}
                  </span>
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
                      Home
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

          {/* Greeting & Identity Block */}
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

      {/* Full-Screen Video-Inspired 3-Bar Navigation Overlay (Accessible on all pages) */}
      {menuOpen && (
        <div
          id="ecg-nav-menu"
          className="ecg-fs-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="Portal navigation menu"
          onClick={(e) => {
            if (e.target === e.currentTarget) setMenuOpen(false);
          }}
        >
          <div className="ecg-fs-top">
            <button
              type="button"
              className="ecg-fs-close-btn"
              aria-label="Close navigation menu"
              onClick={() => setMenuOpen(false)}
            >
              <CloseIcon />
            </button>
          </div>

          <nav className="ecg-fs-nav-list" aria-label="Full screen menu">
            {navItems.map((item, idx) => {
              const active = location.pathname === item.path;
              return (
                <button
                  key={item.path}
                  type="button"
                  className={`ecg-fs-nav-link ${active ? "is-active" : ""}`}
                  style={{ animationDelay: `${idx * 55 + 40}ms` }}
                  onClick={() => {
                    setMenuOpen(false);
                    navigate(item.path);
                  }}
                >
                  <span>{item.label}</span>
                  {typeof item.count === "number" && item.count > 0 && (
                    <span className="ecg-fs-nav-badge">{item.count}</span>
                  )}
                </button>
              );
            })}
          </nav>

          <div className="ecg-fs-footer">
            <div className="ecg-fs-user">
              <strong>{profile.full_name ?? "Intern"}</strong>
              <span className="mono">{profile.intern_id ?? profile.role}</span>
            </div>
            <div className="ecg-fs-utility-row">
              <button
                type="button"
                className="ecg-fs-util-btn"
                onClick={onToggleTheme}
              >
                {theme === "dark" ? <SunIcon /> : <MoonIcon />}
                <span>{theme === "dark" ? "Light mode" : "Dark mode"}</span>
              </button>
              <button
                type="button"
                className="ecg-fs-util-btn is-signout"
                onClick={() => {
                  setMenuOpen(false);
                  onSignOut();
                }}
              >
                <span>{previewMode ? "Exit preview" : "Sign out"}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
