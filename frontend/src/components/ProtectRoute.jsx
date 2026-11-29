import { useEffect } from "react";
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

  useEffect(() => {
    if (isLoading || sessionUnavailable || isAuthenticated) return undefined;

    const retry = () => {
      void refreshUser().catch(() => {});
    };
    const timer = window.setTimeout(retry, 8000);

    window.addEventListener("likeup-backend-recovered", retry);

    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("likeup-backend-recovered", retry);
    };
  }, [isAuthenticated, isLoading, sessionUnavailable, refreshUser]);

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

  if (isLoading || sessionUnavailable) return null;
  return <Outlet />;
}
