import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import {
  AbortMultipartUploadCommand, CompleteMultipartUploadCommand, CreateMultipartUploadCommand,
  HeadObjectCommand, PutObjectCommand, UploadPartCommand,
} from "@aws-sdk/client-s3";
import PendingUpload from "../models/PendingUpload.js";
import Post from "../models/Post.js";
import { getR2Client, getR2Config, getPublicObjectUrl } from "../config/r2.js";
import { checkR2Health } from "./storageHealth.js";

const MiB = 1024 * 1024;
const workerDirectory = path.dirname(fileURLToPath(import.meta.url));
let timer;
let working = false;

async function uploadFile(job, config, client) {
  if (job.size <= 5 * 1024 * MiB) {
    await client.send(new PutObjectCommand({
      Bucket: config.bucketName, Key: job.objectKey, Body: fs.createReadStream(job.localPath),
      ContentLength: job.size, ContentType: job.mimeType,
    }));
    return;
  }

  const partSize = Math.max(config.partSize, 8 * MiB);
  const totalParts = Math.ceil(job.size / partSize);
  if (totalParts > 10_000) throw Object.assign(new Error("Object exceeds R2 multipart limits."), { code: "EntityTooLarge" });
  const { UploadId } = await client.send(new CreateMultipartUploadCommand({ Bucket: config.bucketName, Key: job.objectKey, ContentType: job.mimeType }));
  if (!UploadId) throw Object.assign(new Error("R2 did not return a multipart upload ID."), { code: "R2_NO_UPLOAD_ID" });
  const parts = [];
  try {
    for (let partNumber = 1; partNumber <= totalParts; partNumber += 1) {
      const start = (partNumber - 1) * partSize;
      const end = Math.min(start + partSize, job.size);
      const chunks = [];
      for await (const chunk of fs.createReadStream(job.localPath, { start, end: end - 1 })) chunks.push(chunk);
      const result = await client.send(new UploadPartCommand({
        Bucket: config.bucketName, Key: job.objectKey, UploadId, PartNumber: partNumber, Body: Buffer.concat(chunks),
      }));
      if (!result.ETag) throw Object.assign(new Error("R2 did not return a part ETag."), { code: "R2_MISSING_ETAG" });
      parts.push({ ETag: result.ETag, PartNumber: partNumber });
    }
    await client.send(new CompleteMultipartUploadCommand({ Bucket: config.bucketName, Key: job.objectKey, UploadId, MultipartUpload: { Parts: parts } }));
  } catch (error) {
    await client.send(new AbortMultipartUploadCommand({ Bucket: config.bucketName, Key: job.objectKey, UploadId })).catch(() => {});
    throw error;
  }
}

export async function syncPendingUpload(job, { client = getR2Client(), config = getR2Config() } = {}) {
  if (!config.publicBaseUrl) throw Object.assign(new Error("Public media URL is not configured."), { code: "R2_PUBLIC_URL_MISSING" });
  const normalizedLocalPath = path.resolve(job.localPath);
  const uploadRoot = process.env.UPLOAD_DIR ? path.resolve(process.env.UPLOAD_DIR) : path.resolve(workerDirectory, "../uploads");
  if (!normalizedLocalPath.startsWith(`${uploadRoot}${path.sep}`)) throw Object.assign(new Error("Queued file path is outside UPLOAD_DIR."), { code: "LOCAL_PATH_OUTSIDE_UPLOAD_DIR" });
  await uploadFile(job, config, client);
  const head = await client.send(new HeadObjectCommand({ Bucket: config.bucketName, Key: job.objectKey }));
  if (Number(head.ContentLength) !== Number(job.size)) throw Object.assign(new Error("Uploaded object size verification failed."), { code: "R2_SIZE_MISMATCH" });
  const post = await Post.findById(job.postId);
  if (!post) throw Object.assign(new Error("Queued media post no longer exists."), { code: "POST_NOT_FOUND" });
  const media = post.media.find((item) => item.publicId === job.objectKey && item.storageProvider === "local");
  if (!media) throw Object.assign(new Error("Queued local media reference no longer exists."), { code: "MEDIA_NOT_FOUND" });
  media.url = getPublicObjectUrl(job.objectKey);
  media.storageProvider = "r2";
  post.markModified("media");
  await post.save();
  await fsp.unlink(job.localPath);
  await PendingUpload.deleteOne({ _id: job._id });
}

export async function processPendingUploads() {
  if (working || !process.env.R2_ACCOUNT_ID || (process.env.STORAGE_DRIVER || "auto").toLowerCase() === "local") return;
  working = true;
  try {
    const health = await checkR2Health(5000);
    if (health.r2 !== "ok") return;
    const jobs = await PendingUpload.find({ nextAttemptAt: { $lte: new Date() } }).sort({ createdAt: 1 }).limit(5);
    for (const job of jobs) {
      try { await syncPendingUpload(job); }
      catch (error) {
        const attempts = job.attempts + 1;
        job.attempts = attempts;
        job.lastErrorCode = String(error?.Code || error?.code || error?.name || "STORAGE_ERROR").slice(0, 80);
        job.nextAttemptAt = new Date(Date.now() + Math.min(60 * 60_000, 60_000 * (2 ** Math.min(attempts - 1, 6))) + Math.floor(Math.random() * 5000));
        await job.save();
        console.warn(`Pending media sync deferred (${job.lastErrorCode}); retry scheduled.`);
      }
    }
  } catch (error) {
    console.warn(`Pending media worker skipped (${error?.code || error?.name || "worker error"}).`);
  } finally { working = false; }
}

export function startPendingUploadWorker() {
  if (timer) return;
  void processPendingUploads();
  timer = setInterval(() => { void processPendingUploads(); }, 60_000);
  timer.unref?.();
}

export function stopPendingUploadWorker() {
  if (timer) clearInterval(timer);
  timer = undefined;
}

export function createLocalMediaKey(userId, originalName) {
  const extension = path.extname(path.basename(originalName)).toLowerCase().replace(/[^.a-z0-9]/g, "").slice(0, 12) || ".mp4";
  return `media/${userId}/${new Date().toISOString().slice(0, 10)}/${randomUUID()}${extension}`;
}
