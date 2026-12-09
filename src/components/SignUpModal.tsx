import { useEffect, useState, type FormEvent } from "react";
import { isSupabaseConfigured, sb } from "../supabase";
import { CloseIcon, EyeIcon } from "./Icons";

export function SignUpModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const [rendered, setRendered] = useState(open);
  const [closing, setClosing] = useState(false);

  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [success, setSuccess] = useState("");

  useEffect(() => {
    if (open) {
      setRendered(true);
      setClosing(false);
      return;
    }
    if (rendered) {
      setClosing(true);
      const timer = setTimeout(() => {
        setRendered(false);
        setClosing(false);
      }, 175);
      return () => clearTimeout(timer);
    }
  }, [open, rendered]);

  useEffect(() => {
    if (!rendered) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [rendered, busy, onClose]);

  if (!rendered) return null;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setErr("");
    setSuccess("");

    const trimmedName = fullName.trim();
    const trimmedEmail = email.trim();

    if (!trimmedName) {
      setErr("Please enter your full name.");
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setErr("Please enter a valid email address.");
      return;
    }
    if (password.length < 8) {
      setErr("Password must be at least 8 characters long.");
      return;
    }

    if (!isSupabaseConfigured || !sb) {
      setErr(
        "Backend connection is not configured yet. Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY to create accounts."
      );
      return;
    }

    setBusy(true);
    const { error } = await sb.auth.signUp({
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
      return;
    }

    setSuccess(
      "Account created. Check your email to confirm registration, then wait for coordinator activation."
    );
    setPassword("");
  };

  return (
    <div
      className={`signup-aura-backdrop ${closing ? "is-closing" : "is-open"}`}
      role="dialog"
      aria-modal="true"
      aria-labelledby="signup-aura-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <div className="signup-aura-glow" aria-hidden="true" />

      <div className="signup-aura-card">
        <button
          type="button"
          className="modal-close signup-aura-close"
          aria-label="Close sign-up modal"
          disabled={busy}
          onClick={onClose}
        >
          <CloseIcon />
        </button>

        <div className="signup-aura-header">
          <h2 id="signup-aura-title" className="signup-aura-title">
            Join the Intern Program
          </h2>
          <p className="signup-aura-subtitle">
            Create your attendance account
          </p>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} noValidate>
          <div className="floating-field">
            <input
              id="signup-full-name"
              type="text"
              className="floating-input"
              placeholder=" "
              autoComplete="name"
              required
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
            />
            <label className="floating-label" htmlFor="signup-full-name">
              Full Name
            </label>
          </div>

          <div className="floating-field">
            <input
              id="signup-email"
              type="email"
              className="floating-input"
              placeholder=" "
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
            <label className="floating-label" htmlFor="signup-email">
              Email Address
            </label>
          </div>

          <div className="floating-field">
            <input
              id="signup-password"
              type={showPassword ? "text" : "password"}
              className="floating-input has-toggle"
              placeholder=" "
              autoComplete="new-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            <label className="floating-label" htmlFor="signup-password">
              Password
            </label>
            <button
              type="button"
              className="password-toggle"
              aria-label={showPassword ? "Hide password" : "Show password"}
              aria-pressed={showPassword}
              onClick={() => setShowPassword((prev) => !prev)}
            >
              <EyeIcon visible={showPassword} />
            </button>
          </div>

          <button
            type="submit"
            className="btn-teal-gradient"
            disabled={busy}
          >
            {busy && <span className="spinner" aria-hidden="true" />}
            <span>{busy ? "Creating Account..." : "Create Account"}</span>
          </button>
        </form>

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

        <p className="signup-aura-footer">
          Already have an account?{" "}
          <button
            type="button"
            className="signup-aura-link"
            disabled={busy}
            onClick={onClose}
          >
            Sign in
          </button>
        </p>
      </div>
    </div>
  );
}
