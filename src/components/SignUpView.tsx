import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import stationPhotoUrl from "../assets/images/ecg_station_spotlight_1796850961305.jpg";
import { isSupabaseConfigured, sb } from "../supabase";
import {
  ArrowLeftIcon,
  EyeIcon,
  LockIcon,
  MailIcon,
  UserIcon,
} from "./Icons";

export function SignUpView({
  onEnterPreview,
}: {
  onEnterPreview?: () => void;
}) {
  const navigate = useNavigate();
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [success, setSuccess] = useState("");
  const [shakeCount, setShakeCount] = useState(0);

  const triggerShake = () => setShakeCount((c) => c + 1);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setErr("");
    setSuccess("");

    const trimmedName = fullName.trim();
    const trimmedEmail = email.trim();

    if (!trimmedName) {
      setErr("Please enter your full name.");
      triggerShake();
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setErr("Please enter a valid official email address.");
      triggerShake();
      return;
    }
    if (password.length < 8) {
      setErr("Password must be at least 8 characters long.");
      triggerShake();
      return;
    }
    if (password !== confirmPassword) {
      setErr(
        "Passwords do not match. Please re-enter your confirmation password."
      );
      triggerShake();
      return;
    }

    if (!isSupabaseConfigured || !sb) {
      setErr(
        "Backend connection is not configured yet. Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY to create accounts."
      );
      triggerShake();
      return;
    }

    setBusy(true);
    const { data, error } = await sb.auth.signUp({
      email: trimmedEmail,
      password,
      options: {
        data: {
          full_name: trimmedName,
        },
      },
    });
    setBusy(false);

    if (error) {
      setErr(error.message || "Could not create account. Please try again.");
      triggerShake();
      return;
    }

    if (!data.session) {
      setSuccess(
        "Account created. Please confirm your email if prompted, then sign in to open your attendance portal."
      );
    }
    setPassword("");
    setConfirmPassword("");
  };

  return (
    <div className="portal-auth-page">
      <main className="portal-auth-shell">
        {/* Left Visual Brand Panel */}
        <section className="portal-photo-panel" aria-label="ECG Intern Attendance">
          <img
            className="portal-panel-bg"
            src={stationPhotoUrl}
            alt="Electricity Company of Ghana substation and operations center"
            referrerPolicy="no-referrer"
          />
          <div className="portal-panel-scrim" aria-hidden="true" />

          <a
            href="/"
            className="portal-photo-brand"
            onClick={(e) => {
              e.preventDefault();
              navigate("/");
            }}
            aria-label="Go to ECG Intern Attendance welcome page"
          >
            <span className="ecg-logo-frame ecg-logo-lg portal-emblem-anim">
              <img
                className="ecg-logo-img"
                src="/ecg-logo.jpg"
                alt="Electricity Company of Ghana official emblem"
                referrerPolicy="no-referrer"
              />
            </span>
            <h1 className="portal-brand-heading">ECG Intern Attendance</h1>
          </a>
        </section>

        {/* Right Form Panel with Welcome Link + Clean Sign Up UI */}
        <section className="portal-white-panel" aria-label="Create account form">
          <div className="portal-white-inner">
            <div className="portal-right-top">
              <a
                href="/"
                className="portal-welcome-link-light"
                onClick={(e) => {
                  e.preventDefault();
                  navigate("/");
                }}
              >
                <ArrowLeftIcon />
                <span>Welcome page</span>
              </a>
            </div>

            <div className="portal-form-card">
              <h2 className="portal-form-title">Create Account</h2>
              <p className="portal-form-sub">
                Register your details for immediate access to the intern portal.
              </p>

              <div
                key={shakeCount}
                className={shakeCount > 0 ? "signin-shake" : undefined}
              >
                <form onSubmit={(e) => void handleSubmit(e)} noValidate>
                  <div className="portal-field portal-stagger-1">
                    <label className="portal-label" htmlFor="signup-full-name">
                      Full Name
                    </label>
                    <div
                      className={`portal-input-wrap ${err && !fullName.trim() ? "has-error" : ""}`}
                    >
                      <span className="portal-input-icon">
                        <UserIcon />
                      </span>
                      <input
                        id="signup-full-name"
                        type="text"
                        className="portal-input"
                        autoComplete="name"
                        placeholder="Abel Kwadwo Boateng"
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        required
                      />
                    </div>
                  </div>

                  <div className="portal-field portal-stagger-2">
                    <label className="portal-label" htmlFor="signup-email">
                      Official Email
                    </label>
                    <div
                      className={`portal-input-wrap ${err && !email.trim() ? "has-error" : ""}`}
                    >
                      <span className="portal-input-icon">
                        <MailIcon />
                      </span>
                      <input
                        id="signup-email"
                        type="email"
                        className="portal-input"
                        autoComplete="email"
                        placeholder="intern@ecggh.com"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        required
                      />
                    </div>
                  </div>

                  <div className="portal-field portal-stagger-3">
                    <label className="portal-label" htmlFor="signup-password">
                      Password
                    </label>
                    <div
                      className={`portal-input-wrap ${err && password.length < 8 ? "has-error" : ""}`}
                    >
                      <span className="portal-input-icon">
                        <LockIcon />
                      </span>
                      <input
                        id="signup-password"
                        type={showPassword ? "text" : "password"}
                        className="portal-input has-eye"
                        autoComplete="new-password"
                        placeholder="Enter password (min. 8 characters)"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        required
                      />
                      <button
                        type="button"
                        className="portal-eye-btn"
                        aria-label={
                          showPassword ? "Hide password" : "Show password"
                        }
                        aria-pressed={showPassword}
                        onClick={() => setShowPassword((prev) => !prev)}
                      >
                        <EyeIcon visible={showPassword} />
                      </button>
                    </div>
                  </div>

                  <div className="portal-field portal-stagger-4">
                    <label className="portal-label" htmlFor="signup-confirm">
                      Confirm Password
                    </label>
                    <div
                      className={`portal-input-wrap ${err && confirmPassword !== password ? "has-error" : ""}`}
                    >
                      <span className="portal-input-icon">
                        <LockIcon />
                      </span>
                      <input
                        id="signup-confirm"
                        type={showConfirm ? "text" : "password"}
                        className="portal-input has-eye"
                        autoComplete="new-password"
                        placeholder="Re-enter password"
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        required
                      />
                      <button
                        type="button"
                        className="portal-eye-btn"
                        aria-label={
                          showConfirm
                            ? "Hide confirm password"
                            : "Show confirm password"
                        }
                        aria-pressed={showConfirm}
                        onClick={() => setShowConfirm((prev) => !prev)}
                      >
                        <EyeIcon visible={showConfirm} />
                      </button>
                    </div>
                  </div>

                  <div className="portal-submit-wrap portal-stagger-5">
                    <button
                      type="submit"
                      className="btn-forest-primary"
                      disabled={busy}
                    >
                      {busy && <span className="spinner" aria-hidden="true" />}
                      <span>
                        {busy ? "Creating Account..." : "Create Account"}
                      </span>
                    </button>
                  </div>
                </form>
              </div>

              <div role="status" aria-live="polite">
                {err && (
                  <div className="inline-alert is-error">
                    <span>{err}</span>
                  </div>
                )}
                {success && (
                  <div className="inline-alert is-success">
                    <span>{success}</span>
                  </div>
                )}
              </div>

              <p className="portal-switch-row portal-stagger-5">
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
                <div className="portal-switch-row portal-stagger-5">
                  <button
                    type="button"
                    className="portal-link-subtle"
                    onClick={onEnterPreview}
                  >
                    Open Interface Preview
                  </button>
                </div>
              )}
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}
