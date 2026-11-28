import { useEffect } from "react";
import { Outlet, useLocation } from "react-router-dom";
import { useAuth } from "../context/AuthContext";

export default function ProtectRoute({ reason = "Sign in to continue" }) {
  const { isAuthenticated, isLoading, openLoginModal } = useAuth();
  const location = useLocation();

  useEffect(() => {
    if (!isLoading && !isAuthenticated) {
      openLoginModal(reason, `${location.pathname}${location.search}`);
    }
  }, [isAuthenticated, isLoading, location.pathname, location.search, openLoginModal, reason]);

  if (isLoading || !isAuthenticated) return null;
  return <Outlet />;
}
