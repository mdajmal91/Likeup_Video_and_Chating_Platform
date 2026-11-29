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
import {
  clearGuestSession,
  clearLegacyAuth,
  isStaleAuthRequiredEvent,
  isStaleSessionResult,
  readGuestSession,
  saveGuestSession,
} from "../utils/authSession";

const AuthContext = createContext(null);

export const AUTH_REQUIRED_EVENT = "likeup-auth-required";

// Returned by verifySession when a login/logout/guest action happened while the
// request was in flight. The answer is stale, so callers must ignore it.
const IGNORED_VERIFICATION = Symbol("ignored-verification");

// Returned when the re-check itself could not complete (offline, database down).
const UNVERIFIED_SESSION = Symbol("unverified-session");

// A session request is tagged with the credential revision that started it.
// A login, register, logout or guest action moves the revision forward, so a
// stale response can never overwrite the newer credential state.
let credentialRevision = 0;
let lastCredentialChangeAt = 0;
let currentUserRequest = null;

function bumpCredentialRevision() {
  credentialRevision += 1;
  lastCredentialChangeAt = Date.now();
  return credentialRevision;
}

function requestCurrentUser() {
  if (!currentUserRequest) {
    const revision = credentialRevision;

    currentUserRequest = api
      .get("/auth/me")
      .then((response) => ({ response, revision }))
      .catch((error) => {
        error.authRevision = revision;
        throw error;
      })
      .finally(() => {
        currentUserRequest = null;
      });
  }

  return currentUserRequest;
}

function staleResult(expectedRevision, resultRevision) {
  return isStaleSessionResult({
    expectedRevision,
    resultRevision,
    currentRevision: credentialRevision,
  });
}

// eslint-disable-next-line react-refresh/only-export-components
export const useAuth = () => useContext(AuthContext);

function withResolvedProfilePhoto(user) {
  return {
    ...user,
    profilePhoto: user?.profilePhoto
      ? resolveMediaUrl(user.profilePhoto)
      : "",
  };
}

function saveAuthenticatedUser(user) {
  clearGuestSession();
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
  const [sessionUnavailable, setSessionUnavailable] = useState(false);

  const verifyRequest = useRef(null);
  const loginRequest = useRef(null);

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

    const revision = credentialRevision;

    const request = requestCurrentUser()
      .then(({ response, revision: resultRevision }) => {
        if (staleResult(revision, resultRevision))
          return IGNORED_VERIFICATION;

        setSessionUnavailable(false);

        if (!response.data?.user?.id) {
          return null;
        }

        const authenticatedUser = saveAuthenticatedUser(response.data.user);
        setUser(authenticatedUser);

        return authenticatedUser;
      })
      .catch((error) => {
        if (staleResult(revision, error.authRevision))
          return IGNORED_VERIFICATION;

        if (error.response?.status === 401) {
          authLog("session_verify_rejected", describeApiError(error));
          setSessionUnavailable(false);
          return null;
        }

        // Network failure or database outage: the session is unknown, not dead.
        setSessionUnavailable(true);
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

      if (
        isStaleAuthRequiredEvent({
          startedAt: detail.startedAt,
          credentialChangedAt: lastCredentialChangeAt,
        })
      ) {
        authLog("stale_auth_required_ignored", {
          serverReason: detail.serverReason || "",
        });
        return;
      }

      const verified = await verifySession().catch((error) => {
        // Offline or the database is down: the session is unknown, not dead.
        authLog("session_unverified", describeApiError(error));
        return UNVERIFIED_SESSION;
      });

      if (verified === UNVERIFIED_SESSION) {
        setSessionUnavailable(true);
        return;
      }

      if (verified === IGNORED_VERIFICATION || verified) {
        // The session is healthy, or a newer credential action already decided
        // the outcome. Do not touch a prompt the user may have opened since.
        return;
      }

      setSessionUnavailable(false);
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
    const revision = credentialRevision;
    const guest = readGuestSession();

    clearLegacyAuth();

    authLog("session_check_started", {
      origin: window.location.origin,
      hasGuestProfile: Boolean(guest),
    });

    requestCurrentUser()
      .then(({ response, revision: resultRevision }) => {
        if (!active || staleResult(revision, resultRevision)) return;

        setSessionUnavailable(false);

        if (!response.data?.user?.id) {
          authLog("session_check_anonymous", {});
          setUser(guest);
          return;
        }

        authLog("session_check_authenticated", {});
        setUser(saveAuthenticatedUser(response.data.user));
      })
      .catch((error) => {
        if (!active || staleResult(revision, error.authRevision)) return;

        if (error.response?.status === 401) {
          authLog("session_check_rejected", describeApiError(error));
          setSessionUnavailable(false);
          setUser(guest);
          return;
        }

        // Server or database hiccup: the session is unknown, not anonymous.
        // Keep the in-memory state and let protected routes retry instead of
        // flashing the login modal.
        authLog("session_check_unavailable", describeApiError(error));
        setSessionUnavailable(true);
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

          bumpCredentialRevision();
          setSessionUnavailable(false);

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
    []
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

        bumpCredentialRevision();
        setSessionUnavailable(false);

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
    []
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
      bumpCredentialRevision();
      setSessionUnavailable(false);

      clearGuestSession();
      clearLegacyAuth();
      authLog("logout", { serverConfirmed: !requestError });
      setUser(null);
      setLoginPrompt(null);
      setLoading(false);
    }

    if (requestError) {
      throw requestError;
    }
  }, [user]);

  // Guest mode
  const continueAsGuest = useCallback(() => {
    clearLegacyAuth();

    const guest = saveGuestSession();

    bumpCredentialRevision();
    setSessionUnavailable(false);
    setUser(guest);
    setLoginPrompt(null);

    return guest;
  }, []);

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

    let authenticatedUser;

    try {
      authenticatedUser = await verifySession();
    } catch (error) {
      setSessionUnavailable(true);
      throw error;
    }

    // A newer login/logout/guest action already decided the outcome.
    if (authenticatedUser === IGNORED_VERIFICATION) return undefined;

    setSessionUnavailable(false);

    if (!authenticatedUser) {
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
      sessionUnavailable,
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
      sessionUnavailable,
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
