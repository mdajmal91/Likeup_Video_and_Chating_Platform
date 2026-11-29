import axios from "axios";

import { authLog, describeApiError } from "./authDiagnostics";
import { isSessionRejection } from "./authSession";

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

// Endpoints whose own 401 means "the credentials you just sent are wrong" or
// "you are already signed out". They must never raise the global session modal.
const SESSION_ENDPOINT_PATTERN =
  /^\/auth\/(?:login|register|logout|me|diagnostics|forgot-password|reset-password)\b/;

function requestPath(config) {
  const rawUrl = String(config?.url || "");
  const withoutQuery = rawUrl.split("?")[0].split("#")[0];
  const baseUrl = String(config?.baseURL || "");

  const relative = baseUrl && withoutQuery.startsWith(baseUrl)
    ? withoutQuery.slice(baseUrl.length)
    : withoutQuery;

  return relative.startsWith("/") ? relative : `/${relative}`;
}

export function isSessionEndpoint(config) {
  return SESSION_ENDPOINT_PATTERN.test(requestPath(config));
}

api.interceptors.request.use((config) => {
  config.metadata = {
    ...config.metadata,
    startedAt: Date.now(),
  };

  return config;
});

api.interceptors.response.use(
  (response) => response,

  (error) => {
    const status = error.response?.status;
    const payload = error.response?.data || {};
    const path = requestPath(error.config);

    if (status && status >= 400) {
      authLog("api_error", {
        status,
        path,
        code: payload.code || "",
        reason: payload.reason || "",
      });
    }

    // A protected endpoint said the session is gone. Report it as a *suspicion*
    // only: AuthContext re-validates with /auth/me before clearing the user, so
    // an unrelated 401 can never log a signed-in user out.
    const shouldRevalidate =
      isSessionRejection(error) &&
      !isSessionEndpoint(error.config) &&
      typeof window !== "undefined";

    if (shouldRevalidate) {
      authLog("session_revalidation_requested", {
        path,
        reason: payload.reason || "",
      });

      window.dispatchEvent(
        new CustomEvent("likeup-auth-required", {
          detail: {
            suspect: true,
            reason:
              payload.message ||
              "Your session expired. Please sign in again.",
            serverReason: payload.reason || "",
            redirectTo: window.location.pathname + window.location.search,
            startedAt: error.config?.metadata?.startedAt || Date.now(),
          },
        })
      );
    }

    const message =
      payload.message ||
      (status === 429
        ? "Too many requests. Wait a moment and try again."
        : error.response
          ? `Request failed (${status || "unknown"}).`
          : error.message || "Network error. Please try again.");

    error.message = message;

    if (!status) {
      authLog("network_error", describeApiError(error));
    }

    return Promise.reject(error);
  }
);

export default api;
