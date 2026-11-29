import test, { after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import bcrypt from "bcryptjs";
import mongoose from "mongoose";

process.env.JWT_SECRET = "test-secret-for-auth-flow";
process.env.NODE_ENV = "test";

const { default: app } = await import("../app.js");

const User = mongoose.model("User");
const originalFindOne = User.findOne;
const originalFindById = User.findById;

const fakeUser = {
  _id: new mongoose.Types.ObjectId(),
  name: "Test User",
  username: "testuser",
  email: "test@example.com",
  mobile: "9876543210",
  password: bcrypt.hashSync("correct-password", 4),
  tokenVersion: 0,
  async save() {},
};

let loginUserFound = true;

User.findOne = () => ({
  select: async () => (loginUserFound ? fakeUser : null),
});

User.findById = (id) => ({
  select: async () =>
    String(id) === String(fakeUser._id) ? fakeUser : null,
});

mongoose.connection.readyState = 1;

const server = http.createServer(app);
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const baseUrl = `http://127.0.0.1:${server.address().port}`;

async function jsonRequest(path, options = {}) {
  const response = await fetch(`${baseUrl}${path}`, options);
  const body = await response.json().catch(() => ({}));

  return { response, body };
}

function loginBody(overrides = {}) {
  return {
    identifier: "test@example.com",
    password: "correct-password",
    rememberMe: true,
    ...overrides,
  };
}

function postJson(path, body, cookie = "") {
  return jsonRequest(path, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(cookie ? { Cookie: cookie } : {}),
    },
    body: JSON.stringify(body),
  });
}

function sessionCookie(response) {
  const header = response.headers.get("set-cookie") || "";
  const match = header.match(/likeup_session=([^;]+)/);

  return match ? `likeup_session=${match[1]}` : "";
}

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  User.findOne = originalFindOne;
  User.findById = originalFindById;
});

test("valid login issues a token and the httpOnly session cookie", async () => {
  const login = await postJson("/api/auth/login", loginBody());

  assert.equal(login.response.status, 200);
  assert.equal(login.body.success, true);
  assert.equal(login.body.user.id, String(fakeUser._id));
  assert.equal(typeof login.body.token, "string");
  assert.ok(login.body.token.length > 20);
  assert.equal(login.body.token.includes(String(fakeUser._id)), false);
  assert.equal("password" in login.body.user, false);

  const setCookie = login.response.headers.get("set-cookie") || "";
  assert.match(setCookie, /likeup_session=/);
  assert.match(setCookie, /HttpOnly/i);
  assert.match(setCookie, /Path=\//);
  assert.match(setCookie, /SameSite=Lax/i);
  assert.match(setCookie, /Max-Age=604800/);

  const cookie = sessionCookie(login.response);
  const me = await jsonRequest("/api/auth/me", { headers: { Cookie: cookie } });

  assert.equal(me.response.status, 200);
  assert.equal(me.body.user.id, String(fakeUser._id));
});

test("a bearer token works without a cookie and is rejected when absent", async () => {
  const login = await postJson("/api/auth/login", loginBody());
  const token = login.body.token;

  const anonymous = await jsonRequest("/api/auth/me");

  assert.equal(anonymous.response.status, 401);
  assert.equal(anonymous.body.code, "AUTH_REQUIRED");

  const authenticated = await jsonRequest("/api/auth/me", {
    headers: { Authorization: `Bearer ${token}` },
  });

  assert.equal(authenticated.response.status, 200);
  assert.equal(authenticated.body.user.id, String(fakeUser._id));
});

test("invalid login does not create a session", async () => {
  const wrongPassword = await postJson(
    "/api/auth/login",
    loginBody({ password: "wrong-password" })
  );

  assert.equal(wrongPassword.response.status, 401);
  assert.equal(sessionCookie(wrongPassword.response), "");

  loginUserFound = false;

  try {
    const missingUser = await postJson("/api/auth/login", loginBody());

    assert.equal(missingUser.response.status, 401);
    assert.equal(sessionCookie(missingUser.response), "");
  } finally {
    loginUserFound = true;
  }
});

test("logout invalidates the token version and login works again", async () => {
  const firstLogin = await postJson("/api/auth/login", loginBody());
  const firstCookie = sessionCookie(firstLogin.response);

  assert.ok(firstCookie);

  const logout = await postJson("/api/auth/logout", {}, firstCookie);

  assert.equal(logout.response.status, 200);

  const oldSession = await jsonRequest("/api/auth/me", {
    headers: { Cookie: firstCookie },
  });

  assert.equal(oldSession.response.status, 401);
  assert.equal(oldSession.body.code, "AUTH_REQUIRED");
  assert.equal(oldSession.body.reason, "VERSION_MISMATCH");

  const secondLogin = await postJson("/api/auth/login", loginBody());
  const secondCookie = sessionCookie(secondLogin.response);

  assert.equal(secondLogin.response.status, 200);

  const restored = await jsonRequest("/api/auth/me", {
    headers: { Cookie: secondCookie },
  });

  assert.equal(restored.response.status, 200);
  assert.equal(restored.body.user.id, String(fakeUser._id));
});

test("rememberMe=false still returns a token and an expiring cookie", async () => {
  const login = await postJson(
    "/api/auth/login",
    loginBody({ rememberMe: false })
  );
  const setCookie = login.response.headers.get("set-cookie") || "";

  assert.equal(login.response.status, 200);
  assert.ok(login.body.token);
  assert.match(setCookie, /HttpOnly/i);
  assert.match(setCookie, /Max-Age=604800/);
});

test("unrelated media 401 does not look like a session rejection", async () => {
  const login = await postJson("/api/auth/login", loginBody());
  const cookie = sessionCookie(login.response);

  const media = await jsonRequest(
    `/api/media/video/${fakeUser._id}/stream?token=bad-token`,
    { headers: { Cookie: cookie } }
  );

  assert.equal(media.response.status, 401);
  assert.equal(media.body.code, "MEDIA_TOKEN_REQUIRED");

  const me = await jsonRequest("/api/auth/me", { headers: { Cookie: cookie } });

  assert.equal(me.response.status, 200);
  assert.equal(me.body.user.id, String(fakeUser._id));
});

test("CORS allows credentialed requests from the production SPA origin", async () => {
  const origin = "https://likeup-video-and-chating-platform-1.onrender.com";
  const response = await fetch(`${baseUrl}/api/auth/me`, {
    method: "OPTIONS",
    headers: {
      Origin: origin,
      "Access-Control-Request-Method": "GET",
      "Access-Control-Request-Headers": "content-type",
    },
  });

  assert.equal(response.status, 204);
  assert.equal(response.headers.get("access-control-allow-origin"), origin);
  assert.equal(
    response.headers.get("access-control-allow-credentials"),
    "true"
  );
});

test("the root health route returns 200 JSON", async () => {
  const { response, body } = await jsonRequest("/health");

  assert.equal(response.status, 200);
  assert.equal(body.success, true);
  assert.equal(body.status, "ok");
});
