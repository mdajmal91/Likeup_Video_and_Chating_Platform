import { useEffect, useState } from "react";
import { Bell, ChevronRight, LogOut, Moon, Shield, Sun, UserRound } from "lucide-react";
import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import "./Settings.css";

function Settings() {
  const { logout } = useAuth();
  const navigate = useNavigate();
  const [theme, setTheme] = useState(() => {
    try { return localStorage.getItem("likeup_theme") === "light" ? "light" : "dark"; }
    catch { return "dark"; }
  });

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try { localStorage.setItem("likeup_theme", theme); } catch { /* Theme still applies for this session. */ }
    window.dispatchEvent(new CustomEvent("likeup-theme-change", { detail: theme }));
  }, [theme]);

  async function signOut() {
    try { await logout(); } catch { /* The login route remains the local signed-out destination. */ }
    navigate("/login", { replace: true });
  }

  return (
    <section className="page-section settings-page">
      <p className="eyebrow">YOUR ACCOUNT</p><h1>Settings</h1>
      <p className="muted">Manage the account options currently supported by LikeUp.</p>
      <div className="settings-grid">
        <section className="settings-card"><span className="settings-icon"><UserRound size={20} /></span><div><h2>Profile and privacy</h2><p>Edit your name, username, bio, profile photo, and private-account setting.</p></div><Link to="/profile?settings=1" className="settings-action">Edit profile <ChevronRight size={17} /></Link></section>
        <section className="settings-card"><span className="settings-icon">{theme === "dark" ? <Moon size={20} /> : <Sun size={20} />}</span><div><h2>Appearance</h2><p>Choose a theme. Your selection is saved in this browser.</p></div><div className="settings-theme-toggle" role="group" aria-label="Theme"><button type="button" aria-pressed={theme === "dark"} className={theme === "dark" ? "active" : ""} onClick={() => setTheme("dark")}><Moon size={15} /> Dark</button><button type="button" aria-pressed={theme === "light"} className={theme === "light" ? "active" : ""} onClick={() => setTheme("light")}><Sun size={15} /> Light</button></div></section>
        <section className="settings-card settings-unavailable"><span className="settings-icon"><Bell size={20} /></span><div><h2>Notification preferences</h2><p>Per-type notification controls are coming soon. Activity alerts are available on the Notifications page.</p></div><Link to="/notifications" className="settings-action">View notifications <ChevronRight size={17} /></Link></section>
        <section className="settings-card settings-unavailable"><span className="settings-icon"><Shield size={20} /></span><div><h2>Security</h2><p>Password reset is available through the sign-in recovery flow. Session and device management are coming soon.</p></div><Link to="/forgot-password" className="settings-action">Reset password <ChevronRight size={17} /></Link></section>
      </div>
      <button type="button" className="settings-logout" onClick={signOut}><LogOut size={18} /> Log out</button>
    </section>
  );
}

export default Settings;
