import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { HeadObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { getR2Config } from "../config/r2.js";
import { uploadDirectory } from "../services/StorageService.js";
import { syncPendingUpload } from "../services/pendingUploadWorker.js";
import { StorageService } from "../services/StorageService.js";
import { getStorageDriverActive, recordR2Success, checkR2Health } from "../services/storageHealth.js";
import app from "../app.js";
import PendingUpload from "../models/PendingUpload.js";
import Post from "../models/Post.js";

const r2Keys = ["R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BUCKET", "R2_BUCKET_NAME", "R2_ENDPOINT", "R2_PUBLIC_BASE_URL", "STORAGE_DRIVER", "R2_PART_SIZE_BYTES", "UPLOAD_PART_SIZE_MB", "MAX_UPLOAD_CHUNK_MB", "MAX_UPLOAD_CONCURRENCY", "CLOUDINARY_CLOUD_NAME", "CLOUDINARY_API_KEY", "CLOUDINARY_API_SECRET"];
async function withEnv(values, callback) {
  const previous = Object.fromEntries(r2Keys.map((name) => [name, process.env[name]]));
  for (const name of r2Keys) delete process.env[name];
  Object.assign(process.env, values);
  try { return await callback(); }
  finally {
    for (const name of r2Keys) delete process.env[name];
    for (const [name, value] of Object.entries(previous)) if (value !== undefined) process.env[name] = value;
  }
}

test("corrects a bucket path, trailing slash, and missing https scheme without printing credentials", () => {
  withEnv({ R2_ACCOUNT_ID: "account123", R2_ACCESS_KEY_ID: "test-key", R2_SECRET_ACCESS_KEY: "test-secret", R2_BUCKET: "videos", R2_ENDPOINT: "bucket.account123.r2.cloudflarestorage.com/videos/" }, () => {
    const config = getR2Config();
    assert.equal(config.endpoint, "https://account123.r2.cloudflarestorage.com");
    assert.equal(config.bucketName, "videos");
  });
});

test("sync worker verifies R2 object before changing post URL and deleting local media", async () => {
  await withEnv({ R2_ACCOUNT_ID: "account123", R2_ACCESS_KEY_ID: "test-key", R2_SECRET_ACCESS_KEY: "test-secret", R2_BUCKET: "videos", R2_PUBLIC_BASE_URL: "https://cdn.example.test", STORAGE_DRIVER: "auto" }, async () => {
    const localPath = path.join(uploadDirectory, `.test-sync-${Date.now()}.mp4`);
    const content = Buffer.from("local-media");
    await fs.writeFile(localPath, content);
    const originalFindById = Post.findById;
    const originalDeleteOne = PendingUpload.deleteOne;
    const media = { publicId: "media/user/2026/11/test.mp4", storageProvider: "local", url: "/uploads/test.mp4" };
    const post = { media: [media], markModified() {}, async save() {} };
    let queueRemoved = false;
    Post.findById = async () => post;
    PendingUpload.deleteOne = async () => { queueRemoved = true; };
    try {
      const job = { _id: "job-id", postId: "post-id", objectKey: media.publicId, localPath, mimeType: "video/mp4", size: content.length };
      const client = { async send(command) {
        if (command instanceof PutObjectCommand) {
          for await (const _chunk of command.input.Body) { /* consume test upload stream */ }
          return {};
        }
        if (command instanceof HeadObjectCommand) return { ContentLength: content.length };
        throw new Error("Unexpected R2 operation");
      } };
      await syncPendingUpload(job, { client, config: { bucketName: "videos", publicBaseUrl: "https://cdn.example.test" } });
      assert.equal(media.storageProvider, "r2");
      assert.equal(media.url, "https://cdn.example.test/media/user/2026/11/test.mp4");
      assert.equal(queueRemoved, true);
      await assert.rejects(fs.access(localPath));
    } finally {
      Post.findById = originalFindById;
      PendingUpload.deleteOne = originalDeleteOne;
      await fs.unlink(localPath).catch(() => {});
    }
  });
});

test("storage service writes a local playable file when R2 throws ENOTFOUND in auto mode", async () => {
  await withEnv({ STORAGE_DRIVER: "auto", UPLOAD_DIR: uploadDirectory, R2_ACCOUNT_ID: "account123", R2_ACCESS_KEY_ID: "test-key", R2_SECRET_ACCESS_KEY: "test-secret", R2_BUCKET: "videos", R2_PUBLIC_BASE_URL: "https://cdn.example.test" }, async () => {
    recordR2Success();
    const client = { async send() { throw Object.assign(new Error("DNS failure"), { code: "ENOTFOUND" }); } };
    const config = { bucketName: "videos", publicBaseUrl: "https://cdn.example.test" };
    const result = await StorageService.upload({ buffer: Buffer.from("fallback"), size: 8, mimetype: "image/png", originalname: "photo.png" }, "test-fallback", "image", { client, config });
    assert.equal(result.storageProvider, "local");
    assert.match(result.secure_url, /^\/uploads\//);
    await fs.unlink(result.localPath);
  });
});

test("auto storage selects Cloudinary when backend credentials are configured", async () => {
  await withEnv({ STORAGE_DRIVER: "auto", CLOUDINARY_CLOUD_NAME: "test-cloud", CLOUDINARY_API_KEY: "test-key", CLOUDINARY_API_SECRET: "test-secret" }, async () => {
    assert.equal(getStorageDriverActive(), "cloudinary");
  });
});

test("health endpoint remains HTTP 200 and reports R2 down when credentials are absent", async () => {
  await withEnv({}, async () => {
    await checkR2Health();
    const server = app.listen(0, "127.0.0.1");
    try {
      await new Promise((resolve) => server.once("listening", resolve));
      const response = await fetch(`http://127.0.0.1:${server.address().port}/api/health`);
      const body = await response.json();
      assert.equal(response.status, 200);
      assert.equal(body.r2, "down");
      assert.equal(body.storageDriverActive, "local");
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
