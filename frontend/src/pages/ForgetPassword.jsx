import { useState } from "react";
import { Link } from "react-router-dom";
import { KeyRound, LockKeyhole } from "lucide-react";
import api from "../utils/api";
import "./Auth.css";

export default function ForgotPassword() {
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [devResetUrl, setDevResetUrl] = useState("");

  async function submit(event) {
    event.preventDefault();
    setLoading(true);
    setError("");
    setMessage("");
    setDevResetUrl("");
    try {
      const { data } = await api.post("/auth/forgot-password", { email: email.trim() });
      setMessage(data.message || "If an account uses that email, reset instructions are available.");
      if (data.devOnly && data.devResetToken) {
        const url = new URL("/reset-password", window.location.origin);
        url.searchParams.set("token", data.devResetToken);
        setDevResetUrl(url.toString());
      }
    } catch (requestError) {
      setError(requestError.response?.data?.message || "Password recovery is unavailable. Try again later.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="auth-page">
      <div className="auth-card auth-forgot-card">
        <Link to="/" className="auth-brand">Like<span>up</span></Link>
        <div className="auth-icon-large"><LockKeyhole size={30} /></div>
        <div className="auth-heading">
          <h1>Forgot Password?</h1>
          <p>Enter the email address on your Likeup account to request a password reset.</p>
        </div>
        <form onSubmit={submit} className="auth-form">
          <label htmlFor="recovery-email">Email Address</label>
          <input id="recovery-email" type="email" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="email" required />
          {error && <div className="auth-message auth-error" role="alert">{error}</div>}
          {message && <div className="auth-message auth-success" role="status">{message}</div>}
          {devResetUrl && (
            <div className="auth-message" role="status">
              Development-only reset link (not sent by email): <Link to={devResetUrl.replace(window.location.origin, "")}>Reset password</Link>
            </div>
          )}
          <button type="submit" className="auth-primary-button" disabled={loading}>
            <KeyRound size={18} /> {loading ? "Requesting..." : "Request Reset Link"}
          </button>
        </form>
        <p className="auth-footer">Remember your password? <Link to="/login">Login</Link></p>
      </div>
    </div>
  );
}
