import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import api from "../utils/api";
import { resolveMediaUrl } from "../utils/media";

const AuthContext = createContext(null);
const GUEST_SESSION_KEY = "likeup_guest_profile";
const GUEST_FLAG_KEY = "likeup_guest";
let currentUserRequest;

function requestCurrentUser() {
  if (!currentUserRequest) {
    currentUserRequest = api.get("/auth/me").finally(() => {
      currentUserRequest = null;
    });
  }
  return currentUserRequest;
}

// eslint-disable-next-line react-refresh/only-export-components
export const useAuth = () => useContext(AuthContext);

function readGuestSession() {
  try {
    if (localStorage.getItem(GUEST_FLAG_KEY) !== "true") return null;
    const guest = JSON.parse(sessionStorage.getItem(GUEST_SESSION_KEY) || "null");
    return guest?.isGuest ? guest : { id: null, name: "Guest", username: "guest", profilePhoto: "", isGuest: true };
  } catch {
    return null;
  }
}

function clearLegacyAuth() {
  try {
    localStorage.removeItem("likeup_token");
    localStorage.removeItem("likeup_user");
  } catch {
    // Authentication is verified by the server cookie, never by these legacy values.
  }
}

function withResolvedProfilePhoto(user) {
  return { ...user, profilePhoto: user?.profilePhoto ? resolveMediaUrl(user.profilePhoto) : "" };
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(readGuestSession);
  const [isLoading, setIsLoading] = useState(true);
  const [loading, setLoading] = useState(false);
  const [loginPrompt, setLoginPrompt] = useState(null);

  const openLoginModal = useCallback((reason = "Sign in to continue", redirectTo = "") => {
    setLoginPrompt({ reason, redirectTo: redirectTo || `${window.location.pathname}${window.location.search}` });
  }, []);
  const closeLoginModal = useCallback(() => setLoginPrompt(null), []);

  useEffect(() => {
    const handleAuthRequired = (event) => {
      setUser(null);
      openLoginModal(event.detail?.reason || "Your session expired. Please sign in again.", event.detail?.redirectTo);
    };
    window.addEventListener("likeup-auth-required", handleAuthRequired);
    return () => window.removeEventListener("likeup-auth-required", handleAuthRequired);
  }, [openLoginModal]);

  const refreshUser = useCallback(async () => {
    clearLegacyAuth();
    try {
      const response = await requestCurrentUser();
      const currentUser = response.data?.user;
      if (!currentUser?.id) throw new Error("The server returned an invalid session.");
      setUser({ ...withResolvedProfilePhoto(currentUser), isGuest: false });
      try { sessionStorage.removeItem(GUEST_SESSION_KEY); localStorage.removeItem(GUEST_FLAG_KEY); } catch { /* optional guest state */ }
      return currentUser;
    } catch (error) {
      setUser(readGuestSession());
      throw error;
    }
  }, []);

  useEffect(() => {
    let active = true;
    const guest = readGuestSession();
    clearLegacyAuth();
    requestCurrentUser()
      .then(({ data }) => {
        if (active) {
          setUser({ ...withResolvedProfilePhoto(data.user), isGuest: false });
          try { sessionStorage.removeItem(GUEST_SESSION_KEY); localStorage.removeItem(GUEST_FLAG_KEY); } catch { /* optional guest state */ }
        }
      })
      .catch((error) => {
        if (!active) return;
        if (error.response?.status === 401) setUser(guest);
        else if (!guest) setUser(null);
      })
      .finally(() => { if (active) setIsLoading(false); });
    return () => { active = false; };
  }, []);

  const login = useCallback(async (identifier, password, rememberMe = true) => {
    setLoading(true);
    try {
      const response = await api.post("/auth/login", { identifier, password, rememberMe });
      const authenticatedUser = { ...withResolvedProfilePhoto(response.data.user), isGuest: false };
      setUser(authenticatedUser);
      try { sessionStorage.removeItem(GUEST_SESSION_KEY); localStorage.removeItem(GUEST_FLAG_KEY); } catch { /* optional guest state */ }
      return authenticatedUser;
    } finally {
      setLoading(false);
    }
  }, []);

  const register = useCallback(async (details) => {
    setLoading(true);
    try {
      const response = await api.post("/auth/register", {
        name: details.name,
        username: details.username,
        email: details.email,
        mobile: details.mobile || details.phone || "",
        password: details.password,
        profilePhoto: details.profilePhoto || "",
      });
      const authenticatedUser = { ...withResolvedProfilePhoto(response.data.user), isGuest: false };
      setUser(authenticatedUser);
      try { sessionStorage.removeItem(GUEST_SESSION_KEY); localStorage.removeItem(GUEST_FLAG_KEY); } catch { /* optional guest state */ }
      return authenticatedUser;
    } finally {
      setLoading(false);
    }
  }, []);

  const logout = useCallback(async () => {
    setLoading(true);
    let requestError;
    try {
      if (user && !user.isGuest) await api.post("/auth/logout");
    } catch (error) {
      requestError = error;
    } finally {
      try { sessionStorage.removeItem(GUEST_SESSION_KEY); localStorage.removeItem(GUEST_FLAG_KEY); } catch { /* optional guest state */ }
      clearLegacyAuth();
      setUser(null);
      setLoading(false);
    }
    if (requestError) throw requestError;
  }, [user]);

  const continueAsGuest = useCallback(() => {
    const guest = {
      id: null,
      name: "Guest",
      username: "guest",
      email: "",
      profilePhoto: "",
      isGuest: true,
    };
    clearLegacyAuth();
    try { localStorage.setItem(GUEST_FLAG_KEY, "true"); sessionStorage.setItem(GUEST_SESSION_KEY, JSON.stringify(guest)); } catch { /* in-memory access still works */ }
    setUser(guest);
    return guest;
  }, []);

  const updateProfile = useCallback(async (updates) => {
    const response = await api.patch("/auth/me", updates);
    setUser((current) => ({ ...current, ...response.data.user, isGuest: false }));
    return response.data.user;
  }, []);

  const isGuest = Boolean(user?.isGuest);
  const isAuthenticated = Boolean(user?.id && !isGuest);
  const value = useMemo(() => ({
    user,
    isAuthenticated,
    isLoading,
    loading,
    isGuest,
    openLoginModal,
    closeLoginModal,
    loginPrompt,
    register,
    login,
    logout,
    continueAsGuest,
    refreshUser,
    updateProfile,
  }), [user, isAuthenticated, isLoading, loading, isGuest, openLoginModal, closeLoginModal, loginPrompt, register, login, logout, continueAsGuest, refreshUser, updateProfile]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
