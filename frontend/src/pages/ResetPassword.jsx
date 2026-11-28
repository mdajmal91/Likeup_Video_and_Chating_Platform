import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Eye, EyeOff, KeyRound } from "lucide-react";
import api from "../utils/api";
import "./Auth.css";

export default function ResetPassword() {
  const [searchParams] = useSearchParams();
  const token = searchParams.get("token") || "";
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  async function submit(event) {
    event.preventDefault();
    setError("");
    setSuccess("");
    if (password.length < 8) return setError("Password must contain at least 8 characters.");
    if (password !== confirmPassword) return setError("Passwords do not match.");
    setLoading(true);
    try {
      const { data } = await api.post("/auth/reset-password", { token, password });
      setSuccess(data.message || "Password updated. You can now sign in.");
      setPassword("");
      setConfirmPassword("");
    } catch (requestError) {
      setError(requestError.response?.data?.message || "Password could not be reset. Request a new link.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="auth-page">
      <div className="auth-card">
        <Link to="/" className="auth-brand">Like<span>up</span></Link>
        <div className="auth-icon-large"><KeyRound size={30} /></div>
        <div className="auth-heading">
          <h1>Choose a new password</h1>
          <p>Reset links expire after 15 minutes and can only be used once.</p>
        </div>
        {!token ? (
          <div className="auth-message auth-error" role="alert">This reset link is missing its token. Request a new link.</div>
        ) : (
          <form className="auth-form" onSubmit={submit}>
            <label htmlFor="new-password">New Password</label>
            <div className="auth-password-wrap">
              <input id="new-password" type={showPassword ? "text" : "password"} value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="new-password" minLength={8} required />
              <button type="button" onClick={() => setShowPassword((value) => !value)} aria-label={showPassword ? "Hide password" : "Show password"}>{showPassword ? <EyeOff size={18} /> : <Eye size={18} />}</button>
            </div>
            <label htmlFor="confirm-password">Confirm Password</label>
            <input id="confirm-password" type="password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} autoComplete="new-password" minLength={8} required />
            {error && <div className="auth-message auth-error" role="alert">{error}</div>}
            {success && <div className="auth-message auth-success" role="status">{success} <Link to="/login">Login</Link></div>}
            <button className="auth-primary-button" disabled={loading || Boolean(success)}>{loading ? "Updating..." : "Update Password"}</button>
          </form>
        )}
        <p className="auth-footer"><Link to="/forgot-password">Request another reset link</Link></p>
      </div>
    </div>
  );
}
