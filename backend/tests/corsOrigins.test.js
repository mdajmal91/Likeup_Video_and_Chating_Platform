import test from "node:test";
import assert from "node:assert/strict";

import {
  createAllowedOrigins,
  isAllowedOrigin,
} from "../utils/corsOrigins.js";

test("the production SPA origin is allowed for REST and Socket.IO", () => {
  const allowed = createAllowedOrigins();

  for (const origin of [
    "https://likeup-video-and-chating-platform.onrender.com",
    "https://likeup-video-and-chating-platform-1.onrender.com",
  ]) {
    assert.equal(isAllowedOrigin(origin, allowed), true);
  }
});

test("a configured client URL pattern is shared with Socket.IO", () => {
  const previous = process.env.CLIENT_URL_PATTERN;
  process.env.CLIENT_URL_PATTERN = "^https://likeup\\.example\\.net$";

  try {
    const allowed = createAllowedOrigins();

    assert.equal(
      isAllowedOrigin("https://likeup.example.net", allowed),
      true
    );
    assert.equal(
      isAllowedOrigin("https://not-likeup.example.net", allowed),
      false
    );
  } finally {
    if (previous === undefined) delete process.env.CLIENT_URL_PATTERN;
    else process.env.CLIENT_URL_PATTERN = previous;
  }
});

test("unknown origins are rejected", () => {
  const allowed = createAllowedOrigins();

  assert.equal(isAllowedOrigin("https://evil.example.net", allowed), false);
});
