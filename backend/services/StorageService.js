import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { PutObjectCommand, DeleteObjectCommand, HeadObjectCommand } from "@aws-sdk/client-s3";
import { getR2Client, getR2Config, getPublicObjectUrl } from "../config/r2.js";
import { getStorageDriverActive, recordR2Failure } from "./storageHealth.js";
import cloudinary, { isCloudinaryConfigured } from "../config/cloudinary.js";

const here = path.dirname(fileURLToPath(import.meta.url));
export const uploadDirectory = process.env.UPLOAD_DIR ? path.resolve(process.env.UPLOAD_DIR) : path.resolve(here, "../uploads");
const extByMime = {
  "image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp", "image/gif": ".gif",
  "video/mp4": ".mp4", "video/webm": ".webm", "video/quicktime": ".mov", "video/x-matroska": ".mkv",
};

function objectKey(folder, file) {
  const safeFolder = String(folder || "media").split("/").filter((part) => /^[\w-]{1,60}$/.test(part)).join("/") || "media";
  const extension = extByMime[file.mimetype] || ".bin";
  const date = new Date().toISOString().slice(0, 7).replace("-", "/");
  return `${safeFolder}/${date}/${randomUUID()}${extension}`;
}

function localResult(file, key) {
  const localPath = path.join(uploadDirectory, ...key.split("/"));
  return fs.mkdir(path.dirname(localPath), { recursive: true })
    .then(() => fs.writeFile(localPath, file.buffer, { flag: "wx" }))
    .then(() => ({
      secure_url: `/uploads/${key.split("/").map(encodeURIComponent).join("/")}`,
      public_id: key,
      resource_type: file.mimetype.startsWith("video/") ? "video" : "image",
      format: path.extname(key).slice(1),
      bytes: file.size,
      storageProvider: "local",
      localPath,
      storageKey: key,
    }));
}

async function cloudinaryUpload(file, folder, resourceType) {
  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream({
      folder,
      resource_type: resourceType,
      ...(resourceType === "video"
        ? {
            eager: [
              { video_codec: "h264", audio_codec: "aac", bit_rate: "128k", audio_frequency: "44100", format: "mp4", streaming_profile: "hd" },
            ],
            eager_async: true,
            eager_notification_url: process.env.CLOUDINARY_EAGER_WEBHOOK_URL,
          }
        : { transformation: [{ quality: "auto", fetch_format: "auto" }] }),
    }, (error, result) => error ? reject(error) : resolve({ ...result, storageProvider: "cloudinary" }));
    stream.end(file.buffer);
  });
}

export const StorageService = {
  async upload(file, folder, resourceType, options = {}) {
    const key = objectKey(folder, file);
    const driver = getStorageDriverActive();
    if (driver === "cloudinary") {
      if (!isCloudinaryConfigured) throw new Error("Cloudinary storage is selected but its backend credentials are incomplete.");
      return cloudinaryUpload(file, folder, resourceType);
    }
    if (driver === "r2") {
      try {
        const config = options.config || getR2Config();
        const client = options.client || getR2Client();
        if (!config.publicBaseUrl) throw Object.assign(new Error("R2_PUBLIC_BASE_URL is required to serve R2 media."), { code: "R2_PUBLIC_URL_MISSING" });
        await client.send(new PutObjectCommand({
          Bucket: config.bucketName, Key: key, Body: file.buffer, ContentLength: file.size,
          ContentType: file.mimetype, Metadata: { originalName: path.basename(file.originalname || "media") },
        }));
        await client.send(new HeadObjectCommand({ Bucket: config.bucketName, Key: key }));
        return { secure_url: getPublicObjectUrl(key), public_id: key, resource_type: resourceType, format: path.extname(key).slice(1), bytes: file.size, storageProvider: "r2", storageKey: key };
      } catch (error) {
        if (process.env.STORAGE_DRIVER?.trim().toLowerCase() === "r2") throw error;
        recordR2Failure(error);
        return localResult(file, key);
      }
    }
    if (driver === "local") return localResult(file, key);
    return localResult(file, key);
  },

  async delete({ publicId, resourceType, storageProvider, localPath }) {
    if (storageProvider === "local" && (localPath || publicId)) {
      const target = localPath ? path.resolve(localPath) : path.resolve(uploadDirectory, ...String(publicId).split("/"));
      if (!target.startsWith(`${uploadDirectory}${path.sep}`)) throw new Error("Refusing to delete media outside UPLOAD_DIR.");
      await fs.unlink(target).catch((error) => { if (error.code !== "ENOENT") throw error; });
      return;
    }
    if (storageProvider === "cloudinary" && isCloudinaryConfigured && publicId) {
      await cloudinary.uploader.destroy(publicId, { resource_type: resourceType });
      return;
    }
    if (storageProvider === "r2" && publicId) {
      const config = getR2Config();
      await getR2Client().send(new DeleteObjectCommand({ Bucket: config.bucketName, Key: publicId }));
    }
  },

  async exists(key, storageProvider = "r2") {
    if (storageProvider === "r2") {
      const config = getR2Config();
      await getR2Client().send(new HeadObjectCommand({ Bucket: config.bucketName, Key: key }));
      return true;
    }
    await fs.access(path.resolve(uploadDirectory, ...String(key).split("/")));
    return true;
  },

  getPublicUrl(key) {
    if (getStorageDriverActive() === "r2") return getPublicObjectUrl(key);
    return `/uploads/${String(key).split("/").map(encodeURIComponent).join("/")}`;
  },
};

export function resolveMediaUrl(media) {
  if (!media) return "";
  if (media.storageProvider === "r2" && media.publicId && !/^https?:\/\//i.test(media.url || "")) return getPublicObjectUrl(media.publicId);
  if (media.storageProvider === "local" && media.publicId && !String(media.url || "").startsWith("/uploads/")) return StorageService.getPublicUrl(media.publicId);
  return media.url || "";
}

export default StorageService;
