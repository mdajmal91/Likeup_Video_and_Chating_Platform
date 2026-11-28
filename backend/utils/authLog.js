import { hasSessionCookie, isSameSiteRequest, requestOriginHost } from "./sessionCookie.js";

// Authentication diagnostics. Only non-sensitive metadata is ever emitted:
// never passwords, never JWT/cookie values, never secrets.
const AUTH_DEBUG = String(process.env.AUTH_DEBUG || "").trim().toLowerCase();

export const isAuthDebugEnabled = AUTH_DEBUG === "1" || AUTH_DEBUG === "true";

function requestIdOf(req) {
  return req?.id || req?.get?.("x-request-id") || "-";
}

// Compact, always-on summary of what the browser presented. Safe in production.
export function describeAuthRequest(req) {
  return {
    requestId: requestIdOf(req),
    method: req.method,
    path: req.path,
    hasSessionCookie: hasSessionCookie(req),
    sameSiteRequest: isSameSiteRequest(req),
    originHost: requestOriginHost(req) || "(none)",
    host: req.hostname || "(none)",
    secure: req.secure === true,
    databaseReady: req.app?.locals?.databaseReady,
  };
}

export function logAuthEvent(req, event, details = {}) {
  const payload = {
    level: "info",
    event,
    ...describeAuthRequest(req),
    ...details,
  };

  console.info(JSON.stringify(payload));
}

// Verbose diagnostics are opt-in through AUTH_DEBUG so production logs stay small.
export function logAuthDebug(req, event, details = {}) {
  if (!isAuthDebugEnabled) return;

  logAuthEvent(req, event, { debug: true, ...details });
}
