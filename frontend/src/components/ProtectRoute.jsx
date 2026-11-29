import { useCallback, useEffect } from "react";
import { Outlet, useLocation } from "react-router-dom";
import { useAuth } from "../context/AuthContext";

export default function ProtectRoute({ reason = "Sign in to continue" }) {
  const {
    isAuthenticated,
    isLoading,
    sessionUnavailable,
    openLoginModal,
    refreshUser,
  } = useAuth();
  const location = useLocation();

  const retry = useCallback(() => {
    void refreshUser().catch(() => {});
  }, [refreshUser]);

  useEffect(() => {
    if (isLoading || isAuthenticated) return undefined;

    const timer = window.setInterval(retry, 8000);

    window.addEventListener("likeup-backend-recovered", retry);

    return () => {
      window.clearInterval(timer);
      window.removeEventListener("likeup-backend-recovered", retry);
    };
  }, [isAuthenticated, isLoading, retry]);

  useEffect(() => {
    if (!isLoading && !sessionUnavailable && !isAuthenticated) {
      openLoginModal(reason, `${location.pathname}${location.search}`);
    }
  }, [
    isAuthenticated,
    isLoading,
    sessionUnavailable,
    location.pathname,
    location.search,
    openLoginModal,
    reason,
  ]);

  if (isLoading) return null;

  if (isAuthenticated) return <Outlet />;

  if (sessionUnavailable) {
    return (
      <section className="card">
        <h1>Session unavailable</h1>
        <p className="muted">
          We couldn’t verify your session. Check your connection and try again.
        </p>
        <button type="button" className="primary-button" onClick={retry}>
          Retry
        </button>
      </section>
    );
  }

  return <Outlet />;
}
