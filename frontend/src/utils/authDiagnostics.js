const AUTH_DEBUG_LOG_KEY = "likeup_auth_debug";

function readDebugOverride() {
  try {
    return localStorage.getItem(AUTH_DEBUG_LOG_KEY) === "1";
  } catch {
    return false;
  }
}

const AUTH_DEBUG_ENABLED =
  Boolean(import.meta.env.DEV) ||
  String(import.meta.env.VITE_AUTH_DEBUG || "").toLowerCase() === "true" ||
  (typeof window !== "undefined" && readDebugOverride());

// Safe, non-sensitive authentication diagnostics for the browser console.
// Only status codes, route names, origins and reasons are ever printed.
// The session JWT lives in an httpOnly cookie and is never readable here.
export function authLog(event, details = {}) {
  if (!AUTH_DEBUG_ENABLED) return;

  console.info(`[LikeUp auth] ${event}`, {
    ...details,
    at: new Date().toISOString(),
  });
}

export function describeApiError(error) {
  const response = error?.response;

  return {
    status: response?.status ?? 0,
    code: response?.data?.code || "",
    reason: response?.data?.reason || "",
    path: error?.config?.url || "",
    origin: window.location.origin,
    message: response?.data?.message || error?.message || "Network error",
  };
}

export function isSessionRejection(error) {
  return (
    error?.response?.status === 401 &&
    error?.response?.data?.code === "AUTH_REQUIRED"
  );
}
