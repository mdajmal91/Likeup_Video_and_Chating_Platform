import { useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { LogIn, Eye, EyeOff, UserRound } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import useBackendHealth from "../hooks/useBackendHealth";
import "./Auth.css";

export default function Login() {
  const navigate = useNavigate();
  const location = useLocation();

  const { login, continueAsGuest, loading } = useAuth();
  const backend = useBackendHealth();

  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const busy = loading || submitting;

  const destination = location.state?.from?.pathname || "/";

  const enterAsGuest = () => {
    if (busy) return;

    setError("");

    try {
      continueAsGuest();
      navigate(destination, { replace: true });
    } catch (err) {
      setError(err?.message || "Could not continue as guest.");
    }
  };

  const submit = async (e) => {
    e.preventDefault();

    if (submitting) return;

    setError("");

    const cleanIdentifier = identifier.trim();

    if (!cleanIdentifier || !password) {
      setError("Please enter your login details.");
      return;
    }

    setSubmitting(true);

    try {
      await login(cleanIdentifier, password, rememberMe);

      navigate(destination, { replace: true });
    } catch (err) {
      setError(
        err?.response?.data?.message ||
        err?.message ||
        "Login failed. Please try again."
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="auth-page">
      <div className="auth-card">

        <Link to="/" className="auth-brand">
          Like<span>up</span>
        </Link>

        <div className="auth-heading">
          <h1>Welcome back!</h1>
          <p>Login to continue to your Likeup account.</p>
        </div>

        <form onSubmit={submit} className="auth-form">

          <label>
            Email, Username, Mobile or User ID

            <input
              type="text"
              value={identifier}
              onChange={(e) => {
                setIdentifier(e.target.value);
                setError("");
              }}
              placeholder="Enter email, username, mobile or user ID"
              autoComplete="username"
              required
              disabled={busy}
            />
          </label>

          <label>
            Password

            <div className="auth-password-wrap">
              <input
                type={showPassword ? "text" : "password"}
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  setError("");
                }}
                placeholder="Enter your password"
                autoComplete="current-password"
                required
                disabled={busy}
              />

              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={
                  showPassword ? "Hide password" : "Show password"
                }
                aria-pressed={showPassword}
                disabled={busy}
              >
                {showPassword ? (
                  <EyeOff size={18} />
                ) : (
                  <Eye size={18} />
                )}
              </button>
            </div>
          </label>

          <div className="auth-forgot-row">
            <Link to="/forgot-password">
              Forgot Password?
            </Link>
          </div>

          <label className="auth-remember-row">
            <input
              type="checkbox"
              checked={rememberMe}
              onChange={(e) => setRememberMe(e.target.checked)}
              disabled={busy}
            />

            <span>Remember me on this device</span>
          </label>

          {error && (
            <div
              className="auth-message auth-error"
              role="alert"
            >
              {error}
            </div>
          )}

          <button
            type="submit"
            className="auth-primary-button"
            disabled={busy}
          >
            <LogIn size={18} />

            {busy ? "Logging in..." : "Login"}
          </button>

        </form>

        <div className="auth-divider">
          <span>or</span>
        </div>

        <button
          type="button"
          className="auth-secondary-button"
          onClick={enterAsGuest}
          disabled={busy}
        >
          <UserRound size={18} />
          Continue as Guest
        </button>

        <p className="auth-demo-note">
          Account not found? Guest access lets you enter now.
          Guest activity is saved separately from registered accounts.
        </p>

        <p className="auth-footer">
          Don't have an account?{" "}
          <Link to="/register">Create Account</Link>
        </p>

        {backend.backendDown && (
          <p className="auth-demo-note">
            Server connection may be temporarily unavailable.
            You can retry your login.
          </p>
        )}

      </div>
    </div>
  );
}