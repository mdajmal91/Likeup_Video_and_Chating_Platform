import test from "node:test";
import assert from "node:assert/strict";

import {
  clearGuestSession,
  isSessionRejection,
  isStaleAuthRequiredEvent,
  isStaleSessionResult,
  readGuestSession,
  saveGuestSession,
} from "../../frontend/src/utils/authSession.js";

test("a pre-login session response is stale for a post-login verification", () => {
  assert.equal(
    isStaleSessionResult({
      expectedRevision: 2,
      resultRevision: 1,
      currentRevision: 2,
    }),
    true
  );

  assert.equal(
    isStaleSessionResult({
      expectedRevision: 1,
      resultRevision: 1,
      currentRevision: 1,
    }),
    false
  );
});

test("a verification started before logout cannot restore the old session", () => {
  assert.equal(
    isStaleSessionResult({
      expectedRevision: 1,
      resultRevision: 1,
      currentRevision: 2,
    }),
    true
  );
});

test("a 401 from before login cannot reopen the sign-in prompt after login", () => {
  assert.equal(
    isStaleAuthRequiredEvent({
      startedAt: 1000,
      credentialChangedAt: 2000,
    }),
    true
  );

  assert.equal(
    isStaleAuthRequiredEvent({
      startedAt: 3000,
      credentialChangedAt: 2000,
    }),
    false
  );

  assert.equal(
    isStaleAuthRequiredEvent({
      startedAt: 0,
      credentialChangedAt: 2000,
    }),
    false
  );
});

test("guest mode survives a reload and is cleared by sign-in", () => {
  const values = new Map();
  const browser = {
    localStorage: {
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => values.set(key, value),
      removeItem: (key) => values.delete(key),
    },
    sessionStorage: {
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => values.set(key, value),
      removeItem: (key) => values.delete(key),
    },
  };

  const guest = saveGuestSession(browser);

  assert.equal(guest.isGuest, true);
  assert.deepEqual(readGuestSession(browser), guest);

  clearGuestSession(browser);

  assert.equal(readGuestSession(browser), null);
});

test("only real session rejections request a global revalidation", () => {
  const sessionError = {
    response: {
      status: 401,
      data: { code: "AUTH_REQUIRED", reason: "VERSION_MISMATCH" },
    },
  };
  const mediaTokenError = {
    response: {
      status: 401,
      data: { code: "MEDIA_TOKEN_REQUIRED", message: "Expired playback link" },
    },
  };
  const unrelatedError = {
    response: {
      status: 401,
      data: { code: "AUTH_REQUIRED", reason: "PLAYBACK_TOKEN_INVALID" },
    },
  };

  assert.equal(isSessionRejection(sessionError), true);
  assert.equal(isSessionRejection(mediaTokenError), false);
  assert.equal(isSessionRejection(unrelatedError), false);
});
