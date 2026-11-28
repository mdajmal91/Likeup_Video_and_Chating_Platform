import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import api from "../utils/api";
import { resolveMediaUrl } from "../utils/media";
import { authLog, describeApiError } from "../utils/authDiagnostics";

const AuthContext = createContext(null);

const GUEST_SESSION_KEY = "likeup_guest_profile";
const GUEST_FLAG_KEY = "likeup_guest";

export const AUTH_REQUIRED_EVENT = "likeup-auth-required";

// Returned by verifySession when a login/logout/guest action happened while the
// request was in flight. The answer is stale, so callers must ignore it.
const IGNORED_VERIFICATION = Symbol("ignored-verification");

// Returned when the re-check itself could not complete (offline, database down).
const UNVERIFIED_SESSION = Symbol("unverified-session");

// Both the initial session check and the "is this really gone?" re-check share
// one in-flight request so a burst of 401s cannot stampede /auth/me.
let currentUserRequest = null;

function requestCurrentUser() {
  if (!currentUserRequest) {
    currentUserRequest = api
      .get("/auth/me")
      .finally(() => {
        currentUserRequest = null;
      });
  }

  return currentUserRequest;
}

// eslint-disable-next-line react-refresh/only-export-components
export const useAuth = () => useContext(AuthContext);

function readGuestSession() {
  try {
    if (localStorage.getItem(GUEST_FLAG_KEY) !== "true") {
      return null;
    }

    const guest = JSON.parse(
      sessionStorage.getItem(GUEST_SESSION_KEY) || "null"
    );

    return guest?.isGuest
      ? guest
      : {
          id: null,
          name: "Guest",
          username: "guest",
          profilePhoto: "",
          isGuest: true,
        };
  } catch {
    return null;
  }
}

function clearLegacyAuth() {
  try {
    localStorage.removeItem("likeup_token");
    localStorage.removeItem("likeup_user");
  } catch {
    // Server cookie authentication is used.
  }
}

function withResolvedProfilePhoto(user) {
  return {
    ...user,
    profilePhoto: user?.profilePhoto
      ? resolveMediaUrl(user.profilePhoto)
      : "",
  };
}

function saveAuthenticatedUser(user) {
  try {
    sessionStorage.removeItem(GUEST_SESSION_KEY);
    localStorage.removeItem(GUEST_FLAG_KEY);
  } catch {
    // Optional storage cleanup.
  }

  clearLegacyAuth();

  return {
    ...withResolvedProfilePhoto(user),
    isGuest: false,
  };
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(readGuestSession);
  const [isLoading, setIsLoading] = useState(true);
  const [loading, setLoading] = useState(false);
  const [loginPrompt, setLoginPrompt] = useState(null);

  // Bumped on every deliberate credential change (login, register, logout,
  // guest). Any in-flight session check compares against it and discards its
  // result when the revision moved, so a slow /auth/me can never undo a login.
  const sessionRevision = useRef(0);
  const verifyRequest = useRef(null);
  const loginRequest = useRef(null);

  const bumpRevision = useCallback(() => {
    sessionRevision.current += 1;
    return sessionRevision.current;
  }, []);

  const openLoginModal = useCallback(
    (reason = "Sign in to continue", redirectTo = "") => {
      setLoginPrompt({
        reason,
        redirectTo:
          redirectTo ||
          `${window.location.pathname}${window.location.search}`,
      });
    },
    []
  );

  const closeLoginModal = useCallback(() => {
    setLoginPrompt(null);
  }, []);

  // Re-validate the session with the server. Returns the authenticated user,
  // or null when the server confirms nobody is signed in.
  const verifySession = useCallback(async () => {
    if (verifyRequest.current) return verifyRequest.current;

    const revision = sessionRevision.current;

    const request = requestCurrentUser()
      .then(({ data }) => {
        if (sessionRevision.current !== revision) return IGNORED_VERIFICATION;

        if (!data?.user?.id) {
          return null;
        }

        const authenticatedUser = saveAuthenticatedUser(data.user);
        setUser(authenticatedUser);

        return authenticatedUser;
      })
      .catch((error) => {
        if (sessionRevision.current !== revision) return IGNORED_VERIFICATION;

        if (error.response?.status === 401) {
          authLog("session_verify_rejected", describeApiError(error));
          return null;
        }

        // Network failure or database outage: the session is unknown, not dead.
        throw error;
      })
      .finally(() => {
        verifyRequest.current = null;
      });

    verifyRequest.current = request;

    return request;
  }, []);

  // A protected request reported 401. That is a *suspicion*: confirm it before
  // touching the user, otherwise one unrelated failure signs the user out.
  useEffect(() => {
    const handleAuthRequired = async (event) => {
      const detail = event.detail || {};

      authLog("auth_required_event", {
        suspect: Boolean(detail.suspect),
        serverReason: detail.serverReason || "",
        path: window.location.pathname,
      });

      const verified = await verifySession().catch((error) => {
        // Offline or the database is down: the session is unknown, not dead.
        authLog("session_unverified", describeApiError(error));
        return UNVERIFIED_SESSION;
      });

      if (verified === UNVERIFIED_SESSION) return;

      if (verified === IGNORED_VERIFICATION || verified) {
        // The session is healthy, or a newer credential action already decided
        // the outcome; the 401 came from something else.
        setLoginPrompt(null);
        return;
      }

      setUser(readGuestSession());
      openLoginModal(
        detail.reason || "Your session expired. Please sign in again.",
        detail.redirectTo
      );
    };

    window.addEventListener(AUTH_REQUIRED_EVENT, handleAuthRequired);

    return () => {
      window.removeEventListener(AUTH_REQUIRED_EVENT, handleAuthRequired);
    };
  }, [openLoginModal, verifySession]);

  // Initial session check (runs once, survives StrictMode double-mount).
  useEffect(() => {
    let active = true;
    const revision = sessionRevision.current;
    const guest = readGuestSession();

    clearLegacyAuth();

    authLog("session_check_started", {
      origin: window.location.origin,
      hasGuestProfile: Boolean(guest),
    });

    requestCurrentUser()
      .then(({ data }) => {
        if (!active || sessionRevision.current !== revision) return;

        if (!data?.user?.id) {
          authLog("session_check_anonymous", {});
          setUser(guest);
          return;
        }

        authLog("session_check_authenticated", {});
        setUser(saveAuthenticatedUser(data.user));
      })
      .catch((error) => {
        if (!active || sessionRevision.current !== revision) return;

        if (error.response?.status === 401) {
          authLog("session_check_rejected", describeApiError(error));
          setUser(guest);
          return;
        }

        // Server or database hiccup: keep whatever in-memory state we have
        // instead of flashing the login modal.
        authLog("session_check_unavailable", describeApiError(error));
        setUser((current) => current || guest);
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  // Login (duplicate submissions are collapsed into one request)
  const login = useCallback(
    async (identifier, password, rememberMe = true) => {
      if (loginRequest.current) return loginRequest.current;

      setLoading(true);

      const request = (async () => {
        try {
          const response = await api.post("/auth/login", {
            identifier,
            password,
            rememberMe,
          });

          if (!response.data?.user) {
            throw new Error("Login response did not contain user data.");
          }

          bumpRevision();

          const authenticatedUser = saveAuthenticatedUser(response.data.user);

          authLog("login_succeeded", { userId: authenticatedUser.id });
          setUser(authenticatedUser);
          setLoginPrompt(null);

          return authenticatedUser;
        } catch (error) {
          authLog("login_failed", describeApiError(error));
          throw error;
        } finally {
          loginRequest.current = null;
          setLoading(false);
        }
      })();

      loginRequest.current = request;

      return request;
    },
    [bumpRevision]
  );

  // Register
  const register = useCallback(
    async (details) => {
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

        if (!response.data?.user) {
          throw new Error("Registration response did not contain user data.");
        }

        bumpRevision();

        const authenticatedUser = saveAuthenticatedUser(response.data.user);

        authLog("register_succeeded", { userId: authenticatedUser.id });
        setUser(authenticatedUser);
        setLoginPrompt(null);

        return authenticatedUser;
      } catch (error) {
        authLog("register_failed", describeApiError(error));
        throw error;
      } finally {
        setLoading(false);
      }
    },
    [bumpRevision]
  );

  // Logout
  const logout = useCallback(async () => {
    setLoading(true);

    let requestError;

    try {
      if (user && !user.isGuest) {
        await api.post("/auth/logout");
      }
    } catch (error) {
      requestError = error;
    } finally {
      bumpRevision();

      try {
        sessionStorage.removeItem(GUEST_SESSION_KEY);
        localStorage.removeItem(GUEST_FLAG_KEY);
      } catch {
        // Optional storage cleanup.
      }

      clearLegacyAuth();
      authLog("logout", { serverConfirmed: !requestError });
      setUser(null);
      setLoginPrompt(null);
      setLoading(false);
    }

    if (requestError) {
      throw requestError;
    }
  }, [bumpRevision, user]);

  // Guest mode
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

    try {
      localStorage.setItem(GUEST_FLAG_KEY, "true");

      sessionStorage.setItem(
        GUEST_SESSION_KEY,
        JSON.stringify(guest)
      );
    } catch {
      // In-memory guest session is still usable.
    }

    bumpRevision();
    setUser(guest);
    setLoginPrompt(null);

    return guest;
  }, [bumpRevision]);

  // Update profile
  const updateProfile = useCallback(async (updates) => {
    const response = await api.patch("/auth/me", updates);

    if (!response.data?.user) {
      throw new Error("Profile update response is invalid.");
    }

    setUser((current) => ({
      ...current,
      ...withResolvedProfilePhoto(response.data.user),
      isGuest: false,
    }));

    return response.data.user;
  }, []);

  // Refresh current user on demand
  const refreshUser = useCallback(async () => {
    clearLegacyAuth();

    const authenticatedUser = await verifySession();

    if (
      !authenticatedUser ||
      authenticatedUser === IGNORED_VERIFICATION ||
      authenticatedUser === UNVERIFIED_SESSION
    ) {
      setUser(readGuestSession());
      throw new Error("You are not signed in.");
    }

    return authenticatedUser;
  }, [verifySession]);

  const isGuest = Boolean(user?.isGuest);

  const isAuthenticated = Boolean(user?.id && !isGuest);

  const value = useMemo(
    () => ({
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
    }),
    [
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
    ]
  );

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  );
}
