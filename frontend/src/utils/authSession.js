export const GUEST_SESSION_KEY = "likeup_guest_profile";
export const GUEST_FLAG_KEY = "likeup_guest";
export const TOKEN_KEY = "token";

export const SESSION_REJECTION_REASONS = new Set([
  "NO_SESSION",
  "INVALID_SESSION",
  "SESSION_EXPIRED",
  "USER_MISSING",
  "VERSION_MISMATCH",
]);

const DEFAULT_GUEST = {
  id: null,
  name: "Guest",
  username: "guest",
  email: "",
  profilePhoto: "",
  isGuest: true,
};

function browserStorage() {
  return typeof window === "undefined" ? null : window;
}

export function readGuestSession(storage = browserStorage()) {
  try {
    if (storage?.localStorage?.getItem(GUEST_FLAG_KEY) !== "true") {
      return null;
    }

    const guest = JSON.parse(
      storage?.sessionStorage?.getItem(GUEST_SESSION_KEY) || "null"
    );

    return guest?.isGuest ? guest : { ...DEFAULT_GUEST };
  } catch {
    return null;
  }
}

export function saveGuestSession(storage = browserStorage()) {
  try {
    storage?.localStorage?.setItem(GUEST_FLAG_KEY, "true");
    storage?.sessionStorage?.setItem(
      GUEST_SESSION_KEY,
      JSON.stringify(DEFAULT_GUEST)
    );
  } catch {
    // In-memory guest state remains usable when storage is unavailable.
  }

  return { ...DEFAULT_GUEST };
}

export function clearGuestSession(storage = browserStorage()) {
  try {
    storage?.sessionStorage?.removeItem(GUEST_SESSION_KEY);
    storage?.localStorage?.removeItem(GUEST_FLAG_KEY);
  } catch {
    // Optional storage cleanup.
  }
}

export function clearLegacyAuth(storage = browserStorage()) {
  try {
    storage?.localStorage?.removeItem("likeup_token");
    storage?.localStorage?.removeItem("likeup_user");
  } catch {
    return;
  }
}

export function getAccessToken(storage = browserStorage()) {
  try {
    return String(storage?.localStorage?.getItem(TOKEN_KEY) || "").trim();
  } catch {
    return "";
  }
}

export function setAccessToken(token, storage = browserStorage()) {
  try {
    if (token) storage?.localStorage?.setItem(TOKEN_KEY, token);
    else storage?.localStorage?.removeItem(TOKEN_KEY);
  } catch {
    return;
  }
}

export function clearAccessToken(storage = browserStorage()) {
  try {
    storage?.localStorage?.removeItem(TOKEN_KEY);
  } catch {
    return;
  }
}

export function isSessionRejection(error) {
  const payload = error?.response?.data || {};

  return (
    error?.response?.status === 401 &&
    payload.code === "AUTH_REQUIRED" &&
    (!payload.reason || SESSION_REJECTION_REASONS.has(payload.reason))
  );
}

export function isStaleSessionResult({
  expectedRevision,
  resultRevision,
  currentRevision,
}) {
  return (
    expectedRevision !== currentRevision ||
    resultRevision !== expectedRevision
  );
}

export function isStaleAuthRequiredEvent({ startedAt, credentialChangedAt }) {
  const started = Number(startedAt) || 0;
  const changed = Number(credentialChangedAt) || 0;

  return started > 0 && changed > 0 && started < changed;
}
