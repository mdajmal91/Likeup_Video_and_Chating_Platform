import axios from "axios";

const configuredBase = (import.meta.env.VITE_API_URL || "").trim().replace(/\/+$/, "");
const browserOrigin = typeof window === "undefined" ? "" : window.location.origin;
export const API_ORIGIN = configuredBase.startsWith("http")
  ? configuredBase.replace(/\/api$/i, "")
  : (import.meta.env.VITE_MEDIA_URL || browserOrigin).replace(/\/+$/, "");
export const API_BASE_URL = !configuredBase
  ? "/api"
  : configuredBase.endsWith("/api") ? configuredBase : `${configuredBase}/api`;

const api = axios.create({
  baseURL: API_BASE_URL,
  withCredentials: true,
  timeout: 15000,
  headers: {
    "Content-Type": "application/json",
  },
});

api.interceptors.response.use(
  (response) => response,

  (error) => {
    const status = error.response?.status;
    if (status === 401 && error.response?.data?.code === "AUTH_REQUIRED") {
      window.dispatchEvent(new CustomEvent("likeup-auth-required", {
        detail: {
          reason: error.response.data.message || "Please sign in to continue.",
          redirectTo: `${window.location.pathname}${window.location.search}`,
        },
      }));
    }
    const message = error.response?.data?.message
      || (status === 429
        ? "Too many requests. Wait a moment and try again."
        : error.message || "Something went wrong. Please try again.");

    error.message = message;

    return Promise.reject(error);
  }
);

export default api;
