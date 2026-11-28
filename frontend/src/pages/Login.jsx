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
  const backendReady = backend.db === "connected" && !backend.backendDown;

  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [error, setError] = useState("");

  const enterAsGuest = () => {
    setError("");

    try {
      continueAsGuest();
      navigate(location.state?.from?.pathname || "/", { replace: true });
    } catch (guestError) {
      setError(guestError.message || "Could not continue as guest.");
    }
  };

  const submit = async (e) => {
    e.preventDefault();
    setError("");
    if (!backendReady) {
      setError("Login is temporarily unavailable because the database is not ready. Retry the connection in a moment.");
      return;
    }

    try {
      await login(identifier, password, rememberMe);

      const destination = location.state?.from?.pathname || "/";
      navigate(destination, { replace: true });
    } catch (err) {
      setError(err.message || "Login failed.");
    }
  };

  return (
    <div className="auth-page">
      <div className="auth-card">
        <Link to="/" className="auth-brand">Like<span>up</span></Link>

        <div className="auth-heading">
          <h1>Welcome back!</h1>
          <p>Login to continue to your Likeup account.</p>
        </div>

        <form onSubmit={submit} className="auth-form">
          <label>
            Email, Username, Mobile or User ID
            <input
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
              placeholder="Enter email, username, mobile or user ID"
              autoComplete="username"
              aria-invalid={Boolean(error)}
              required
            />
          </label>

          <label>
            Password
            <div className="auth-password-wrap">
              <input
                type={showPassword ? "text" : "password"}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter your password"
                autoComplete="current-password"
                aria-invalid={Boolean(error)}
                required
              />
              <button
                type="button"
                onClick={() => setShowPassword((visible) => !visible)}
                aria-label={showPassword ? "Hide password" : "Show password"}
                aria-pressed={showPassword}
              >
                {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>
          </label>

          <div className="auth-forgot-row">
            <Link to="/forgot-password">Forgot Password?</Link>
          </div>

          <label className="auth-remember-row">
            <input
              type="checkbox"
              checked={rememberMe}
              onChange={(event) => setRememberMe(event.target.checked)}
            />
            <span>Remember me on this device</span>
          </label>

          {error && <div className="auth-message auth-error" role="alert">{error}</div>}

          {!backendReady && (
            <div className="auth-message auth-error" role="status">
              <span>{backend.error || "Checking database availability…"}</span>
              <button type="button" className="secondary-button" onClick={backend.retry}>Retry connection</button>
            </div>
          )}

          <button className="auth-primary-button" disabled={loading || !backendReady}>
            <LogIn size={18} />
            {loading ? "Logging in..." : "Login"}
          </button>
        </form>

        <div className="auth-divider"><span>or</span></div>

        <button
          type="button"
          className="auth-secondary-button"
          onClick={enterAsGuest}
          disabled={loading}
        >
          <UserRound size={18} />
          Continue as Guest
        </button>

        <p className="auth-demo-note">
          Account not found? Guest access lets you enter now. Guest activity is saved separately from registered accounts.
        </p>

        <p className="auth-footer">
          Don't have an account? <Link to="/register">Create Account</Link>
        </p>
      </div>
    </div>
  );
}
