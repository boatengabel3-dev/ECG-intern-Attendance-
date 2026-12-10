import { useNavigate } from "react-router-dom";
import stationPhotoUrl from "../assets/images/ecg_station_spotlight_1796850961305.jpg";
import { isSupabaseConfigured } from "../supabase";
import {
  ArrowRightIcon,
  BellIcon,
  CalendarClockIcon,
  VerifiedSealIcon,
} from "./Icons";
import { PWAInstallButton } from "./PWAInstallButton";

const CAPABILITIES = [
  {
    title: "Daily Check-In & Check-Out",
    description: "Log attendance with location-verified check-ins",
    Icon: CalendarClockIcon,
  },
  {
    title: "Verified Internship Hours",
    description: "Real-time tracking for coordinator review",
    Icon: VerifiedSealIcon,
  },
  {
    title: "Schedules & Announcements",
    description: "Stay updated with departmental updates",
    Icon: BellIcon,
  },
];

export function WelcomeView({
  onEnterPreview,
}: {
  onEnterPreview?: () => void;
}) {
  const navigate = useNavigate();

  return (
    <div className="welcome-portal-page">
      <main className="welcome-portal-shell">
        {/* Deep Forest Green Brand Panel (with subtle campus background photo) */}
        <section
          className="welcome-brand-panel"
          aria-label="ECG Intern Attendance overview"
        >
          <img
            className="welcome-brand-bg"
            src={stationPhotoUrl}
            alt="Electricity Company of Ghana substation and operations center"
            referrerPolicy="no-referrer"
          />
          <div className="welcome-brand-scrim" aria-hidden="true" />

          <div className="welcome-brand-content">
            <div className="ecg-logo-frame ecg-logo-lg portal-emblem-anim">
              <img
                className="ecg-logo-img"
                src="/ecg-logo.jpg"
                alt="Electricity Company of Ghana official emblem"
                referrerPolicy="no-referrer"
              />
            </div>

            <p className="welcome-kicker-gold">OFFICIAL INTERNSHIP PORTAL</p>
            <p className="welcome-kicker-soft">Welcome</p>
            <h1 className="welcome-main-title">ECG Intern Attendance</h1>
            <p className="welcome-main-sub">
              Track your attendance, manage schedules, and coordinate official
              internship activities.
            </p>
          </div>
        </section>

        {/* Crisp White Action & Capabilities Panel */}
        <section
          className="welcome-action-panel"
          aria-label="Portal highlights and getting started"
        >
          <div className="welcome-action-inner">
            <div className="welcome-feature-list">
              {CAPABILITIES.map(({ title, description, Icon }, idx) => (
                <article
                  key={title}
                  className={`welcome-feature-card portal-stagger-${idx + 1}`}
                >
                  <span className="welcome-feature-icon" aria-hidden="true">
                    <Icon />
                  </span>
                  <div className="welcome-feature-copy">
                    <h2>{title}</h2>
                    <p>{description}</p>
                  </div>
                </article>
              ))}
            </div>

            <div className="welcome-cta-stack portal-stagger-4">
              <button
                type="button"
                className="btn-forest-primary"
                onClick={() => navigate("/signup")}
              >
                <span>Get Started</span>
                <ArrowRightIcon />
              </button>

              <p className="portal-switch-row">
                Already have an account?{" "}
                <button
                  type="button"
                  className="portal-link-bold"
                  onClick={() => navigate("/signin")}
                >
                  Sign in
                </button>
              </p>

              {!isSupabaseConfigured && onEnterPreview && (
                <div className="portal-switch-row">
                  <button
                    type="button"
                    className="portal-link-subtle"
                    onClick={onEnterPreview}
                  >
                    Open Interface Preview
                  </button>
                </div>
              )}

              <PWAInstallButton variant="welcome" />
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}
