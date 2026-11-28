import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { LogIn, UserPlus, X } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import "../pages/Auth.css";

export default function LoginModal() {
  const { loginPrompt, closeLoginModal, login, loading, continueAsGuest } = useAuth();
  const navigate = useNavigate();
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const submitGuard = useRef(false);

  useEffect(() => {
    if (!loginPrompt) return undefined;
    const onKey = (event) => { if (event.key === "Escape") closeLoginModal(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [loginPrompt, closeLoginModal]);

  if (!loginPrompt) return null;
  const returnTo = loginPrompt.redirectTo || `${window.location.pathname}${window.location.search}`;

  async function submit(event) {
    event.preventDefault();

    // Never submit the same credentials twice (double click / Enter spam).
    if (submitGuard.current) return;

    submitGuard.current = true;
    setError("");

    try {
      await login(identifier, password);
      closeLoginModal();
      navigate(returnTo, { replace: false });
    } catch (loginError) {
      setError(loginError.message || "Login failed. Please try again.");
    } finally {
      submitGuard.current = false;
    }
  }

  function createAccount() {
    closeLoginModal();
    navigate("/register", { state: { from: { pathname: returnTo } } });
  }

  function keepBrowsing() {
    continueAsGuest();
    closeLoginModal();
  }

  return (
    <div className="likeup-login-backdrop" role="presentation" onMouseDown={(event) => {
      if (event.target === event.currentTarget) closeLoginModal();
    }}>
      <section className="likeup-login-modal auth-card" role="dialog" aria-modal="true" aria-labelledby="likeup-login-title">
        <button type="button" className="likeup-login-close" aria-label="Close sign in" onClick={closeLoginModal}><X size={20}/></button>
        <Link to="/" className="auth-brand" onClick={closeLoginModal}>Like<span>up</span></Link>
        <div className="auth-heading">
          <h2 id="likeup-login-title">{loginPrompt.reason}</h2>
          <p>Sign in to continue where you left off.</p>
        </div>
        <form className="auth-form" onSubmit={submit}>
          <label>Email, username, mobile or user ID<input value={identifier} onChange={(event) => setIdentifier(event.target.value)} autoComplete="username" required /></label>
          <label>Password<input type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="current-password" required /></label>
          {error && <div className="auth-message auth-error" role="alert">{error}</div>}
          <button className="auth-primary-button" disabled={loading}><LogIn size={18}/>{loading ? "Logging in…" : "Login"}</button>
        </form>
        <button type="button" className="auth-secondary-button" onClick={createAccount}><UserPlus size={18}/>Create account</button>
        <button type="button" className="likeup-guest-close" onClick={keepBrowsing}>Continue browsing as guest</button>
      </section>
    </div>
  );
}
