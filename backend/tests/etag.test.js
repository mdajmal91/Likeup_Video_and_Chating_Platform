import test from "node:test";
import assert from "node:assert/strict";
import { normalizeETag } from "../utils/etag.js";

test("normalizes browser and S3 quoted ETags for comparison", () => {
  assert.equal(normalizeETag('"abc123"'), "abc123");
  assert.equal(normalizeETag("abc123"), "abc123");
});

test("rejects absent ETags as an empty value", () => {
  assert.equal(normalizeETag(undefined), "");
});
