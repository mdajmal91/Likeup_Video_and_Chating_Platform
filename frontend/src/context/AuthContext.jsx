import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";

import api from "../utils/api";
import { resolveMediaUrl } from "../utils/media";

const AuthContext = createContext(null);

const GUEST_SESSION_KEY = "likeup_guest_profile";
const GUEST_FLAG_KEY = "likeup_guest";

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

  // Authentication required event
  useEffect(() => {
    const handleAuthRequired = (event) => {
      setUser(null);

      openLoginModal(
        event.detail?.reason ||
          "Your session expired. Please sign in again.",
        event.detail?.redirectTo
      );
    };

    window.addEventListener(
      "likeup-auth-required",
      handleAuthRequired
    );

    return () => {
      window.removeEventListener(
        "likeup-auth-required",
        handleAuthRequired
      );
    };
  }, [openLoginModal]);

  // Verify current session
  useEffect(() => {
    let active = true;

    const guest = readGuestSession();

    clearLegacyAuth();

    requestCurrentUser()
      .then(({ data }) => {
        if (!active) return;

        if (!data?.user?.id) {
          setUser(guest);
          return;
        }

        setUser(saveAuthenticatedUser(data.user));
      })
      .catch((error) => {
        if (!active) return;

        if (error.response?.status === 401) {
          setUser(guest);
        } else {
          // If network/server temporarily fails,
          // don't force the user to logout immediately.
          setUser((current) => current || guest);
        }
      })
      .finally(() => {
        if (active) {
          setIsLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, []);

  // Login
  const login = useCallback(
    async (identifier, password, rememberMe = true) => {
      setLoading(true);

      try {
        const response = await api.post("/auth/login", {
          identifier,
          password,
          rememberMe,
        });

        if (!response.data?.user) {
          throw new Error("Login response did not contain user data.");
        }

        const authenticatedUser = saveAuthenticatedUser(
          response.data.user
        );

        setUser(authenticatedUser);
        setLoginPrompt(null);

        return authenticatedUser;
      } catch (error) {
        setUser(null);
        throw error;
      } finally {
        setLoading(false);
      }
    },
    []
  );

  // Register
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

      if (!response.data?.user) {
        throw new Error("Registration response did not contain user data.");
      }

      const authenticatedUser = saveAuthenticatedUser(
        response.data.user
      );

      setUser(authenticatedUser);
      setLoginPrompt(null);

      return authenticatedUser;
    } finally {
      setLoading(false);
    }
  }, []);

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
      try {
        sessionStorage.removeItem(GUEST_SESSION_KEY);
        localStorage.removeItem(GUEST_FLAG_KEY);
      } catch {
        // Optional storage cleanup.
      }

      clearLegacyAuth();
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

  // Refresh current user
  const refreshUser = useCallback(async () => {
    clearLegacyAuth();

    try {
      const response = await requestCurrentUser();

      if (!response.data?.user?.id) {
        throw new Error("Invalid session response.");
      }

      const authenticatedUser = saveAuthenticatedUser(
        response.data.user
      );

      setUser(authenticatedUser);

      return authenticatedUser;
    } catch (error) {
      if (error.response?.status === 401) {
        setUser(readGuestSession());
      }

      throw error;
    }
  }, []);

  const isGuest = Boolean(user?.isGuest);

  const isAuthenticated = Boolean(
    user?.id && !isGuest
  );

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