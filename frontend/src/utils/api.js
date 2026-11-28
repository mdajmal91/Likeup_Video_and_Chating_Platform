import axios from "axios";

const configuredBase = (import.meta.env.VITE_API_URL || "")
  .trim()
  .replace(/\/+$/, "");

const browserOrigin =
  typeof window === "undefined" ? "" : window.location.origin;

export const API_ORIGIN = configuredBase.startsWith("http")
  ? configuredBase.replace(/\/api$/i, "")
  : (import.meta.env.VITE_MEDIA_URL || browserOrigin).replace(/\/+$/, "");

export const API_BASE_URL = !configuredBase
  ? "/api"
  : configuredBase.endsWith("/api")
    ? configuredBase
    : `${configuredBase}/api`;

const api = axios.create({
  baseURL: API_BASE_URL,
  withCredentials: true,
  timeout: 30000,
  headers: {
    "Content-Type": "application/json",
  },
});

// Response interceptor
api.interceptors.response.use(
  (response) => response,

  (error) => {
    const status = error.response?.status;
    const code = error.response?.data?.code;
    const requestUrl = error.config?.url || "";

    // Do not trigger login popup for login/register/logout
    const authEndpoints = [
      "/auth/login",
      "/auth/register",
      "/auth/logout",
      "/auth/me",
    ];

    const isAuthEndpoint = authEndpoints.some((endpoint) =>
      requestUrl.includes(endpoint)
    );

    // Trigger login event only for protected non-auth requests
    if (
      status === 401 &&
      code === "AUTH_REQUIRED" &&
      !isAuthEndpoint &&
      typeof window !== "undefined"
    ) {
      window.dispatchEvent(
        new CustomEvent("likeup-auth-required", {
          detail: {
            reason:
              error.response?.data?.message ||
              "Your session expired. Please sign in again.",
            redirectTo:
              window.location.pathname +
              window.location.search,
          },
        })
      );
    }

    const message =
      error.response?.data?.message ||
      (status === 429
        ? "Too many requests. Wait a moment and try again."
        : error.response
          ? `Request failed (${status || "unknown"}).`
          : error.message || "Network error. Please try again.");

    error.message = message;

    return Promise.reject(error);
  }
);

export default api;