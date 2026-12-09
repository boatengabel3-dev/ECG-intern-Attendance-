import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import internsPhotoUrl from "../assets/images/ecg_interns_facility_1796788398394.jpg";
import { isSupabaseConfigured, sb } from "../supabase";
import {
  ArrowLeftIcon,
  EyeIcon,
  LockIcon,
  MailIcon,
} from "./Icons";

export function AuthView({
  onEnterPreview,
}: {
  onEnterPreview?: () => void;
}) {
  const navigate = useNavigate();
  const [mode, setMode] = useState<"signin" | "reset">("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [info, setInfo] = useState("");
  const [shakeCount, setShakeCount] = useState(0);

  const triggerShake = () => setShakeCount((c) => c + 1);

  const switchMode = (next: "signin" | "reset") => {
    setErr("");
    setInfo("");
    setMode(next);
  };

  const handleSignIn = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setErr("Please enter a valid official email address.");
      triggerShake();
      return;
    }
    if (!password) {
      setErr("Please enter your password.");
      triggerShake();
      return;
    }
    if (!isSupabaseConfigured || !sb) {
      setErr(
        "Backend connection is not configured yet. Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY to sign in."
      );
      triggerShake();
      return;
    }

    setErr("");
    setInfo("");
    setBusy(true);
    const { error } = await sb.auth.signInWithPassword({
      email: trimmedEmail,
      password,
    });
    setBusy(false);

    if (error) {
      const msg = (error.message ?? "").toLowerCase();
      setErr(
        msg.includes("email not confirmed")
          ? "Your email address is not confirmed yet. Please confirm it in your inbox or Supabase Auth Users, then sign in."
          : "Invalid email or password. Please verify your credentials."
      );
      triggerShake();
    }
  };

  const handleReset = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setErr("Enter your official email address first.");
      triggerShake();
      return;
    }
    if (!isSupabaseConfigured || !sb) {
      setErr(
        "Supabase connection is not configured. Password reset requires an active backend."
      );
      triggerShake();
      return;
    }

    setErr("");
    setInfo("");
    setBusy(true);
    await sb.auth.resetPasswordForEmail(trimmedEmail);
    setBusy(false);
    setInfo("If an account matches this email, a reset link has been sent.");
  };

  return (
    <div className="portal-auth-page">
      <main className="portal-auth-shell">
        {/* Left Visual Brand Panel */}
        <section className="portal-photo-panel" aria-label="ECG Intern Attendance">
          <img
            className="portal-panel-bg"
            src={internsPhotoUrl}
            alt="ECG engineering interns collaborating at an operations facility"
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

        {/* Right Form Panel with Welcome Link + Clean Sign In UI */}
        <section
          className="portal-white-panel"
          aria-label={mode === "signin" ? "Sign in form" : "Password reset form"}
        >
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
              <h2 className="portal-form-title">
                {mode === "signin" ? "Sign In" : "Reset Password"}
              </h2>
              <p className="portal-form-sub">
                {mode === "signin"
                  ? "Access your attendance dashboard with your internship credentials."
                  : "Enter your registered email to receive a password reset link."}
              </p>

              <div
                key={`${mode}-${shakeCount}`}
                className={shakeCount > 0 ? "signin-shake" : undefined}
              >
                {mode === "signin" ? (
                  <form onSubmit={(e) => void handleSignIn(e)} noValidate>
                    <div className="portal-field portal-stagger-1">
                      <label className="portal-label" htmlFor="auth-email">
                        Email
                      </label>
                      <div
                        className={`portal-input-wrap ${err && !email.trim() ? "has-error" : ""}`}
                      >
                        <span className="portal-input-icon">
                          <MailIcon />
                        </span>
                        <input
                          id="auth-email"
                          type="email"
                          className="portal-input"
                          autoComplete="username"
                          placeholder="intern@ecggh.com"
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          required
                        />
                      </div>
                    </div>

                    <div className="portal-field portal-stagger-2">
                      <label className="portal-label" htmlFor="auth-password">
                        Password
                      </label>
                      <div
                        className={`portal-input-wrap ${err && !password ? "has-error" : ""}`}
                      >
                        <span className="portal-input-icon">
                          <LockIcon />
                        </span>
                        <input
                          id="auth-password"
                          type={showPassword ? "text" : "password"}
                          className="portal-input has-eye"
                          autoComplete="current-password"
                          placeholder="Enter password"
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

                      <div className="portal-forgot-row">
                        <button
                          type="button"
                          className="portal-link-subtle"
                          onClick={() => switchMode("reset")}
                        >
                          Forgot password?
                        </button>
                      </div>
                    </div>

                    <div className="portal-submit-wrap portal-stagger-3">
                      <button
                        type="submit"
                        className="btn-forest-primary"
                        disabled={busy}
                      >
                        {busy && <span className="spinner" aria-hidden="true" />}
                        <span>{busy ? "Signing in..." : "Sign in"}</span>
                      </button>
                    </div>
                  </form>
                ) : (
                  <form onSubmit={(e) => void handleReset(e)} noValidate>
                    <div className="portal-field portal-stagger-1">
                      <label className="portal-label" htmlFor="reset-email">
                        Email
                      </label>
                      <div
                        className={`portal-input-wrap ${err ? "has-error" : ""}`}
                      >
                        <span className="portal-input-icon">
                          <MailIcon />
                        </span>
                        <input
                          id="reset-email"
                          type="email"
                          className="portal-input"
                          autoComplete="username"
                          placeholder="intern@ecggh.com"
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          required
                        />
                      </div>
                    </div>

                    <div className="portal-submit-wrap portal-stagger-2">
                      <button
                        type="submit"
                        className="btn-forest-primary"
                        disabled={busy}
                      >
                        {busy && <span className="spinner" aria-hidden="true" />}
                        <span>
                          {busy ? "Sending reset link..." : "Send reset link"}
                        </span>
                      </button>
                    </div>

                    <div className="portal-switch-row portal-stagger-3">
                      <button
                        type="button"
                        className="portal-link-subtle"
                        onClick={() => switchMode("signin")}
                      >
                        Back to sign in
                      </button>
                    </div>
                  </form>
                )}
              </div>

              <div role="status" aria-live="polite">
                {err && (
                  <div className="inline-alert is-error">
                    <span>{err}</span>
                  </div>
                )}
                {info && (
                  <div className="inline-alert is-success">
                    <span>{info}</span>
                  </div>
                )}
              </div>

              <p className="portal-switch-row portal-stagger-4">
                Don&apos;t have an account?{" "}
                <button
                  type="button"
                  className="portal-link-bold"
                  onClick={() => navigate("/signup")}
                >
                  Create account
                </button>
              </p>

              {!isSupabaseConfigured && onEnterPreview && (
                <div className="portal-switch-row portal-stagger-4">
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
