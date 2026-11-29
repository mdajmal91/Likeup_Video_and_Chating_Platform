import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import jwt from "jsonwebtoken";

import {
  SESSION_AGE_MS,
  clearSessionCookie,
  hasSessionCookie,
  isSameSiteRequest,
  readSessionToken,
  sessionCookieOptions,
  setSessionCookie,
} from "../utils/sessionCookie.js";
import { buildContentSecurityPolicy, inlineScriptHashes } from "../utils/clientCsp.js";
import { requireAuth } from "../middleware/authMiddleware.js";

function makeRequest({
  cookies = {},
  hostname = "likeup.example.com",
  origin = "",
  forwardedProto = "",
  authorization = "",
} = {}) {
  const headers = {
    ...(origin ? { origin } : {}),
    ...(forwardedProto ? { "x-forwarded-proto": forwardedProto } : {}),
    ...(authorization ? { authorization } : {}),
  };

  return {
    id: "test-request",
    method: "GET",
    path: "/api/test",
    hostname,
    secure: false,
    cookies,
    // Express lowercases header names on req.headers.
    headers,
    app: { locals: {} },
    get(name) {
      return headers[String(name).toLowerCase()] || "";
    },
  };
}

function makeResponse() {
  const cookies = [];

  return {
    statusCode: 200,
    body: null,
    headers: {},
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
    setHeader(name, value) {
      this.headers[name] = value;
    },
    cookie(name, value, options) {
      cookies.push({ name, value, options });
    },
    clearCookie(name, options) {
      cookies.push({ name, value: "", options, cleared: true });
    },
    cookies,
  };
}

// requireAuth answers on the response (it never calls next) when it rejects, so
// the helper polls both signals instead of awaiting `next` alone.
async function runRequireAuth(req, res) {
  let nextCalled = false;

  requireAuth(req, res, () => {
    nextCalled = true;
  });

  for (let attempt = 0; attempt < 50 && !res.body && !nextCalled; attempt += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }

  return { nextCalled };
}

test("non-production cookies use SameSite=Lax without Secure", () => {
  const req = makeRequest({
    origin: "https://likeup.example.com",
    forwardedProto: "https",
  });

  assert.equal(isSameSiteRequest(req), true);

  const options = sessionCookieOptions(req, true);

  assert.equal(options.sameSite, "lax");
  assert.equal(options.secure, false);
  assert.equal(options.httpOnly, true);
  assert.equal(options.path, "/");
  assert.equal(options.maxAge, SESSION_AGE_MS);
});

test("production cookies use SameSite=None; Secure regardless of request origin", () => {
  const previous = process.env.NODE_ENV;
  process.env.NODE_ENV = "production";

  try {
    const req = makeRequest({
      hostname: "likeup-api.onrender.com",
      origin: "https://likeup-frontend.example.net",
    });

    const options = sessionCookieOptions(req, true);

    assert.equal(options.sameSite, "none");
    assert.equal(options.secure, true);
    assert.equal(options.maxAge, SESSION_AGE_MS);
  } finally {
    if (previous === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous;
  }
});

test("localhost development keeps a working SameSite=Lax cookie over http", () => {
  const req = makeRequest({
    hostname: "localhost",
    origin: "http://localhost:5173",
  });

  assert.equal(isSameSiteRequest(req), true);

  const options = sessionCookieOptions(req, false);

  assert.equal(options.sameSite, "lax");
  assert.equal(options.secure, false);
  assert.equal(options.maxAge, SESSION_AGE_MS);
});

test("SESSION_COOKIE_SAMESITE overrides automatic detection", () => {
  process.env.SESSION_COOKIE_SAMESITE = "strict";

  try {
    const options = sessionCookieOptions(
      makeRequest({ origin: "https://other.example.org" }),
      false
    );

    assert.equal(options.sameSite, "strict");
  } finally {
    delete process.env.SESSION_COOKIE_SAMESITE;
  }
});

test("clearing the cookie mirrors the attributes used to set it", () => {
  const req = makeRequest({
    hostname: "likeup-api.onrender.com",
    origin: "https://likeup-frontend.example.net",
    forwardedProto: "https",
  });

  const setRes = makeResponse();
  setSessionCookie(req, setRes, "token-value", true);

  const clearRes = makeResponse();
  clearSessionCookie(req, clearRes);

  const setOptions = setRes.cookies[0].options;
  const clearOptions = clearRes.cookies[0].options;

  assert.equal(clearRes.cookies[0].cleared, true);
  assert.equal(clearOptions.sameSite, setOptions.sameSite);
  assert.equal(clearOptions.secure, setOptions.secure);
  assert.equal(clearOptions.path, setOptions.path);
});

test("the session token is read from the bearer header, then the cookie", () => {
  assert.equal(readSessionToken(makeRequest()), null);

  assert.equal(
    readSessionToken(makeRequest({ cookies: { likeup_session: "cookie-token" } })),
    "cookie-token"
  );

  assert.equal(
    readSessionToken(makeRequest({ authorization: "Bearer header-token" })),
    "header-token"
  );

  assert.equal(
    readSessionToken(
      makeRequest({
        cookies: { likeup_session: "cookie-token" },
        authorization: "Bearer header-token",
      })
    ),
    "header-token"
  );

  assert.equal(
    hasSessionCookie(makeRequest({ cookies: { likeup_session: "cookie-token" } })),
    true
  );
});

test("requireAuth reports NO_SESSION for an anonymous request", async () => {
  const req = makeRequest();
  const res = makeResponse();

  await runRequireAuth(req, res);

  assert.equal(res.statusCode, 401);
  assert.equal(res.body.code, "AUTH_REQUIRED");
  assert.equal(res.body.reason, "NO_SESSION");
});

test("requireAuth distinguishes an unreadable token from an expired one", async () => {
  process.env.JWT_SECRET = "test-secret-value";

  try {
    const invalidRes = makeResponse();

    await runRequireAuth(
      makeRequest({ cookies: { likeup_session: "not-a-jwt" } }),
      invalidRes
    );

    assert.equal(invalidRes.statusCode, 401);
    assert.equal(invalidRes.body.reason, "INVALID_SESSION");

    const expiredToken = jwt.sign(
      { id: "507f1f77bcf86cd799439011", version: 0, exp: Math.floor(Date.now() / 1000) - 60 },
      process.env.JWT_SECRET
    );

    const expiredRes = makeResponse();

    await runRequireAuth(
      makeRequest({ cookies: { likeup_session: expiredToken } }),
      expiredRes
    );

    assert.equal(expiredRes.statusCode, 401);
    assert.equal(expiredRes.body.reason, "SESSION_EXPIRED");
  } finally {
    delete process.env.JWT_SECRET;
  }
});

test("requireAuth never returns a bare 500 when the database is unreachable", async () => {
  process.env.JWT_SECRET = "test-secret-value";

  try {
    const token = jwt.sign(
      { id: "507f1f77bcf86cd799439011", version: 0 },
      process.env.JWT_SECRET,
      { expiresIn: "1h" }
    );

    const res = makeResponse();

    await runRequireAuth(
      makeRequest({ cookies: { likeup_session: token } }),
      res
    );

    assert.equal(res.statusCode, 503);
    assert.equal(res.body.code, "DATABASE_UNAVAILABLE");
  } finally {
    delete process.env.JWT_SECRET;
  }
});

test("inline scripts in the built index.html are allowed by hash, not by unsafe-inline", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "likeup-csp-"));
  const indexFile = path.join(directory, "index.html");
  const inlineScript = "(() => { document.documentElement.dataset.theme = 'dark'; })();";

  fs.writeFileSync(
    indexFile,
    `<html><head><script>${inlineScript}</script>` +
      `<script type="module" src="/assets/app.js"></script></head><body></body></html>`
  );

  try {
    const hashes = inlineScriptHashes(indexFile);
    const expected = `'sha256-${crypto.createHash("sha256").update(inlineScript, "utf8").digest("base64")}'`;

    assert.deepEqual(hashes, [expected]);

    const csp = buildContentSecurityPolicy(hashes);

    assert.deepEqual(csp["script-src"], ["'self'", expected]);
    assert.equal(csp["script-src"].includes("'unsafe-inline'"), false);
    assert.deepEqual(csp["media-src"], ["'self'", "blob:", "https:"]);
    assert.deepEqual(csp["img-src"], ["'self'", "data:", "blob:", "https:"]);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
