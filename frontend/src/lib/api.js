import axios from "axios";

import { authLog, describeApiError } from "../utils/authDiagnostics";
import { clearAccessToken, getAccessToken } from "../utils/authSession";

export {
  clearAccessToken,
  clearGuestSession,
  getAccessToken,
  readGuestSession,
  saveGuestSession,
  setAccessToken,
  TOKEN_KEY,
} from "../utils/authSession";

export const TOKEN_EXPIRED_EVENT = "likeup-token-expired";

const configuredBase = (import.meta.env.VITE_API_URL || "")
  .trim()
  .replace(/\/+$/, "");

const configuredMedia = (import.meta.env.VITE_MEDIA_URL || "")
  .trim()
  .replace(/\/+$/, "");

const configuredSocket = (import.meta.env.VITE_SOCKET_URL || "")
  .trim()
  .replace(/\/+$/, "");

const browserOrigin =
  typeof window === "undefined" ? "" : window.location.origin;

export const API_ORIGIN = configuredBase.startsWith("http")
  ? configuredBase.replace(/\/api$/i, "")
  : configuredMedia || browserOrigin;

export const API_BASE_URL = configuredBase
  ? /\/api$/i.test(configuredBase)
    ? configuredBase
    : `${configuredBase}/api`
  : import.meta.env.DEV
    ? "http://localhost:5000/api"
    : "/api";

export const SOCKET_URL =
  configuredSocket ||
  configuredMedia ||
  (import.meta.env.DEV ? "http://localhost:5000" : "/");

const RETRYABLE_STATUSES = new Set([502, 503, 504]);
const IDEMPOTENT_METHODS = new Set(["get", "head", "options"]);

function requestPath(config) {
  const rawUrl = String(config?.url || "").split("?")[0].split("#")[0];
  const baseUrl = String(config?.baseURL || "").replace(/\/+$/, "");

  let relative = rawUrl;

  if (baseUrl && relative.startsWith(baseUrl)) {
    relative = relative.slice(baseUrl.length);
  } else if (/^https?:\/\//i.test(relative)) {
    try {
      relative = new URL(relative).pathname;
    } catch {
      relative = "";
    }
  }

  return relative.startsWith("/") ? relative : `/${relative}`;
}

function shouldRetry(error) {
  const config = error?.config;

  if (!config || config.metadata?.retried) return false;
  if (error.code === "ERR_CANCELED") return false;

  const status = error.response?.status;
  const method = String(config.method || "get").toLowerCase();

  if (status) {
    return RETRYABLE_STATUSES.has(status) && IDEMPOTENT_METHODS.has(method);
  }

  return ["ECONNABORTED", "ETIMEDOUT", "ERR_NETWORK"].includes(error.code) ||
    Boolean(error.message && !error.response);
}

const api = axios.create({
  baseURL: API_BASE_URL,
  timeout: 30000,
  withCredentials: true,
  headers: {
    "Content-Type": "application/json",
  },
});

api.interceptors.request.use((config) => {
  const token = getAccessToken();

  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  } else if (config.headers) {
    delete config.headers.Authorization;
  }

  config.metadata = {
    ...config.metadata,
    startedAt: Date.now(),
  };

  return config;
});

api.interceptors.response.use(
  (response) => response,

  async (error) => {
    const config = error.config;
    const status = error.response?.status;
    const payload = error.response?.data || {};
    const path = requestPath(config);

    if (shouldRetry(error)) {
      config.metadata = {
        ...config.metadata,
        retried: true,
      };

      authLog("api_retry", { status: status || 0, path });
      await new Promise((resolve) => setTimeout(resolve, 3000));
      return api(config);
    }

    if (status && status >= 400) {
      authLog("api_error", {
        status,
        path,
        code: payload.code || "",
        reason: payload.reason || "",
      });
    }

    if (status === 401 && path === "/auth/me") {
      clearAccessToken();

      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent(TOKEN_EXPIRED_EVENT));
      }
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
