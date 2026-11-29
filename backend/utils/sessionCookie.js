export const SESSION_COOKIE_NAME = "likeup_session";
export const SESSION_AGE_MS = 7 * 24 * 60 * 60 * 1000;

const ALLOWED_SAMESITE = new Set(["lax", "strict", "none"]);

const LOCAL_HOSTNAMES = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

function normalizeHost(value) {
  if (typeof value !== "string" || !value.trim()) return "";

  return value
    .trim()
    .toLowerCase()
    .replace(/:[0-9]+$/, "")
    .replace(/^\[|\]$/g, "");
}

// Reads the origin the browser claims it is on. Used only to decide whether the
// session cookie must be cross-site capable; never trusted for authorization.
export function requestOriginHost(req) {
  const origin = req.get("origin");
  const referer = req.get("referer");

  for (const candidate of [origin, referer]) {
    if (!candidate) continue;

    try {
      return normalizeHost(new URL(candidate).host);
    } catch {
      // Ignore malformed headers.
    }
  }

  return "";
}

export function isSecureRequest(req) {
  if (req.secure) return true;

  const forwardedProto = req.get("x-forwarded-proto");

  if (forwardedProto) {
    return forwardedProto.split(",")[0].trim().toLowerCase() === "https";
  }

  return false;
}

// A request is same-site when the page that issued it is served from the same
// host as this API. Same-site cookies use SameSite=Lax, which every browser
// keeps working. Cross-site only happens when the SPA is hosted somewhere else,
// and then the cookie must be SameSite=None; Secure.
export function isSameSiteRequest(req) {
  const originHost = requestOriginHost(req);
  const apiHost = normalizeHost(req.hostname);

  if (!originHost || !apiHost) return true;

  if (originHost === apiHost) return true;

  // localhost and 127.0.0.1 are the same site in practice.
  return LOCAL_HOSTNAMES.has(originHost) && LOCAL_HOSTNAMES.has(apiHost);
}

function resolveSameSite(req) {
  if (process.env.NODE_ENV === "production") return "none";

  const configured = String(process.env.SESSION_COOKIE_SAMESITE || "")
    .trim()
    .toLowerCase();

  if (ALLOWED_SAMESITE.has(configured)) return configured;

  return "lax";
}

export function sessionCookieOptions(req, rememberMe = true) {
  const production = process.env.NODE_ENV === "production";

  return {
    httpOnly: true,
    secure: production,
    sameSite: production ? "none" : resolveSameSite(req),
    path: "/",
    maxAge: SESSION_AGE_MS,
  };
}

export function setSessionCookie(req, res, token, rememberMe = true) {
  res.cookie(
    SESSION_COOKIE_NAME,
    token,
    sessionCookieOptions(req, rememberMe !== false)
  );
}

// Clearing must mirror the attributes used when the cookie was written,
// otherwise the browser keeps the old cookie around.
export function clearSessionCookie(req, res) {
  res.clearCookie(SESSION_COOKIE_NAME, sessionCookieOptions(req, false));
}

export function readSessionToken(req) {
  const bearerToken = req.headers.authorization
    ?.match(/^Bearer\s+(.+)$/i)?.[1]
    ?.trim();

  const cookieToken = req.cookies?.[SESSION_COOKIE_NAME];

  return bearerToken || cookieToken || null;
}

export function hasSessionCookie(req) {
  return Boolean(req.cookies?.[SESSION_COOKIE_NAME]);
}
