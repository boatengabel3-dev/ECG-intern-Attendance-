import { useState, type FormEvent } from "react";
import { isSupabaseConfigured, sb } from "../supabase";
import {
  EyeIcon,
  InfoCircleIcon,
  LockIcon,
  MailIcon,
} from "./Icons";
import { SignUpModal } from "./SignUpModal";

export function AuthView({
  onEnterPreview,
  initialSignUpOpen = false,
}: {
  onEnterPreview?: () => void;
  initialSignUpOpen?: boolean;
}) {
  const [mode, setMode] = useState<"signin" | "reset">("signin");
  const [signUpOpen, setSignUpOpen] = useState(initialSignUpOpen);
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
      setErr("Invalid email or password. Please verify your credentials.");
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
    <>
      <main className="signin-viewport">
        <div className="signin-orb-canvas" aria-hidden="true">
          <div className="signin-orb signin-orb-one" />
          <div className="signin-orb signin-orb-two" />
          <div className="signin-orb signin-orb-three" />
        </div>

        <div className="signin-shell">
          <div className="signin-device-card">
            <header className="signin-hero">
              <div className="signin-hero-zoom">
                <img
                  className="signin-hero-photo"
                  src="/assets/aistudio/image_4a244adf.png"
                  alt=""
                  aria-hidden="true"
                  referrerPolicy="no-referrer"
                />
              </div>
              <div className="signin-hero-vignette" aria-hidden="true" />

              <div className="signin-hero-content">
                <img
                  className="signin-emblem"
                  src="/ecg-logo.jpg"
                  alt="Electricity Company of Ghana emblem"
                  referrerPolicy="no-referrer"
                />
                <span className="signin-welcome">Welcome</span>
                <h1 className="signin-title">ECG Intern Attendance</h1>
                <p className="signin-subtitle">
                  {mode === "signin"
                    ? "Sign in with your official internship account"
                    : "Reset your internship account password"}
                </p>
              </div>
            </header>

            <section
              className="signin-glass-card"
              aria-label={mode === "signin" ? "Sign in form" : "Password reset form"}
            >
              <div
                key={`${mode}-${shakeCount}`}
                className={shakeCount > 0 ? "signin-shake" : undefined}
              >
                {mode === "signin" ? (
                  <form onSubmit={(e) => void handleSignIn(e)} noValidate>
                    <div className="field-group signin-stagger-1">
                      <label className="glass-label" htmlFor="auth-email">
                        Email
                      </label>
                      <div
                        className={`glass-input-wrap ${err && !email.trim() ? "has-error" : ""}`}
                      >
                        <span className="glass-input-icon">
                          <MailIcon />
                        </span>
                        <input
                          id="auth-email"
                          type="email"
                          className="glass-input"
                          autoComplete="username"
                          placeholder="intern@ecggh.com"
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          required
                        />
                      </div>
                    </div>

                    <div className="field-group signin-stagger-2">
                      <label className="glass-label" htmlFor="auth-password">
                        Password
                      </label>
                      <div
                        className={`glass-input-wrap ${err && !password ? "has-error" : ""}`}
                      >
                        <span className="glass-input-icon">
                          <LockIcon />
                        </span>
                        <input
                          id="auth-password"
                          type={showPassword ? "text" : "password"}
                          className="glass-input has-eye"
                          autoComplete="current-password"
                          placeholder="Enter password"
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          required
                        />
                        <button
                          type="button"
                          className="glass-eye-btn"
                          aria-label={
                            showPassword ? "Hide password" : "Show password"
                          }
                          aria-pressed={showPassword}
                          onClick={() => setShowPassword((prev) => !prev)}
                        >
                          <EyeIcon visible={showPassword} />
                        </button>
                      </div>

                      <div
                        style={{
                          display: "flex",
                          justifyContent: "flex-end",
                          marginTop: 8,
                        }}
                      >
                        <button
                          type="button"
                          className="glass-link-muted"
                          onClick={() => switchMode("reset")}
                        >
                          Forgot password?
                        </button>
                      </div>
                    </div>

                    <div className="signin-stagger-3" style={{ marginTop: 18 }}>
                      <button
                        type="submit"
                        className="btn-sapphire"
                        disabled={busy}
                      >
                        {busy && <span className="spinner" aria-hidden="true" />}
                        <span>{busy ? "Signing in..." : "Sign in"}</span>
                      </button>
                    </div>
                  </form>
                ) : (
                  <form onSubmit={(e) => void handleReset(e)} noValidate>
                    <div className="field-group signin-stagger-1">
                      <label className="glass-label" htmlFor="reset-email">
                        Official Email
                      </label>
                      <div
                        className={`glass-input-wrap ${err ? "has-error" : ""}`}
                      >
                        <span className="glass-input-icon">
                          <MailIcon />
                        </span>
                        <input
                          id="reset-email"
                          type="email"
                          className="glass-input"
                          autoComplete="username"
                          placeholder="intern@ecggh.com"
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          required
                        />
                      </div>
                    </div>

                    <div className="signin-stagger-2" style={{ marginTop: 18 }}>
                      <button
                        type="submit"
                        className="btn-sapphire"
                        disabled={busy}
                      >
                        {busy && <span className="spinner" aria-hidden="true" />}
                        <span>
                          {busy ? "Sending link..." : "Send reset link"}
                        </span>
                      </button>
                    </div>

                    <div
                      className="signin-stagger-3"
                      style={{ textAlign: "center", marginTop: 14 }}
                    >
                      <button
                        type="button"
                        className="glass-link-muted"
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
                  <div className="glass-alert is-error">
                    <span>{err}</span>
                  </div>
                )}
                {info && (
                  <div className="glass-alert is-success">
                    <span>{info}</span>
                  </div>
                )}
              </div>

              <div className="signin-secondary-row signin-stagger-4">
                <span>Don&apos;t have an account? </span>
                <button
                  type="button"
                  className="glass-link-accent"
                  onClick={() => setSignUpOpen(true)}
                >
                  Create account
                </button>
              </div>

              {!isSupabaseConfigured && onEnterPreview && (
                <div
                  className="signin-stagger-4"
                  style={{ textAlign: "center", marginTop: 12 }}
                >
                  <button
                    type="button"
                    className="glass-link-muted"
                    onClick={onEnterPreview}
                  >
                    Open Interface Preview
                  </button>
                </div>
              )}

              <footer className="signin-footer-helper signin-stagger-5">
                <InfoCircleIcon />
                <span>
                  Accounts are provisioned and activated by your internship
                  coordinator.
                </span>
              </footer>
            </section>
          </div>
        </div>
      </main>

      <SignUpModal open={signUpOpen} onClose={() => setSignUpOpen(false)} />
    </>
  );
}
