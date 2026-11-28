import test from "node:test";
import assert from "node:assert/strict";
import { getUploadLimits, MiB } from "../config/uploadLimits.js";

const keys = [
  "UPLOAD_PART_SIZE_MB", "MAX_UPLOAD_CHUNK_MB", "R2_PART_SIZE_BYTES", "MAX_VIDEO_SIZE_GB",
  "R2_MAX_VIDEO_SIZE_BYTES", "MAX_REEL_SIZE_GB", "R2_MAX_REEL_SIZE_BYTES", "MAX_UPLOAD_CONCURRENCY",
];

function withUploadEnvironment(values, callback) {
  const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  keys.forEach((key) => delete process.env[key]);
  Object.assign(process.env, values);
  try { callback(); }
  finally {
    keys.forEach((key) => delete process.env[key]);
    for (const [key, value] of Object.entries(previous)) if (value !== undefined) process.env[key] = value;
  }
}

test("uses configured R2 part size and concurrency with valid 15 GB capacity", () => {
  withUploadEnvironment({ UPLOAD_PART_SIZE_MB: "128", MAX_UPLOAD_CONCURRENCY: "3", R2_MAX_VIDEO_SIZE_BYTES: "15000000000" }, () => {
    const limits = getUploadLimits();
    assert.equal(limits.partSize, 128 * MiB);
    assert.equal(limits.maxUploadConcurrency, 3);
    assert.equal(limits.maxVideoSize, 15_000_000_000);
  });
});

test("keeps the legacy chunk-size variable and rejects invalid concurrency", () => {
  withUploadEnvironment({ MAX_UPLOAD_CHUNK_MB: "64", MAX_UPLOAD_CONCURRENCY: "11" }, () => {
    assert.throws(() => getUploadLimits(), /MAX_UPLOAD_CONCURRENCY/);
  });
  withUploadEnvironment({ MAX_UPLOAD_CHUNK_MB: "64", MAX_VIDEO_SIZE_GB: "15" }, () => {
    assert.equal(getUploadLimits().partSize, 64 * MiB);
  });
});
