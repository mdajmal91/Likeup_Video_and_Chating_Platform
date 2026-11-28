import express from "express";
import multer from "multer";
import rateLimit from "express-rate-limit";
import { protect } from "../middleware/authMiddleware.js";
import { getUploadLimits } from "../config/uploadLimits.js";
import fs from "node:fs";
import path from "node:path";
import { uploadDirectory } from "../services/StorageService.js";
import { publishLocalFallback } from "../controllers/localFallbackController.js";
import {
  abortMultipartUpload,
  abortCloudinaryUpload,
  completeMultipartUpload,
  createCloudinaryUpload,
  createMultipartUpload,
  createPartUrl,
  getCloudinaryChunkSizeBytes,
  getCloudinaryUploadStatus,
  getMultipartUploadStatus,
  publishMultipartUpload,
  publishCloudinaryUpload,
  relayCloudinaryChunk,
} from "../controllers/uploadController.js";
import { getStorageDriverActive } from "../services/storageHealth.js";

const router = express.Router();
const createUploadLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
});
const partUrlLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10_000,
  standardHeaders: true,
  legacyHeaders: false,
});
const uploadThumbnail = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024, files: 1 },
  fileFilter(req, file, callback) {
    callback(null, ["image/jpeg", "image/png", "image/webp"].includes(file.mimetype));
  },
});
// Chunks are relayed through this server so the browser never needs to reach
// api.cloudinary.com directly. The limit is one configured chunk plus a small
// multipart envelope allowance.
function cloudinaryChunkLimit() {
  try {
    return getCloudinaryChunkSizeBytes() + 2 * 1024 * 1024;
  } catch {
    return 514 * 1024 * 1024;
  }
}
const cloudinaryChunk = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: cloudinaryChunkLimit(), files: 1 },
});
const incomingDirectory = path.join(uploadDirectory, ".incoming");
fs.mkdirSync(incomingDirectory, { recursive: true });
const localVideo = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, callback) => callback(null, incomingDirectory),
    filename: (_req, file, callback) => {
      const extension = path.extname(file.originalname).toLowerCase().replace(/[^.a-z0-9]/g, "").slice(0, 12);
      callback(null, `${Date.now()}-${Math.random().toString(36).slice(2)}${extension}`);
    },
  }),
  limits: { fileSize: getUploadLimits().maxVideoSize, files: 1 },
  fileFilter: (_req, file, callback) => callback(null, file.fieldname === "thumbnail"
    ? ["image/jpeg", "image/png", "image/webp"].includes(file.mimetype)
    : ["video/mp4", "video/quicktime", "video/webm", "video/x-matroska", "video/x-msvideo", "video/3gpp", "video/mpeg"].includes(file.mimetype)),
});

router.get("/limits", (_req, res) => {
  try {
    const limits = getUploadLimits();
    return res.json({
      success: true,
      limits: {
        provider: getStorageDriverActive() === "cloudinary" ? "Cloudinary" : getStorageDriverActive() === "r2" ? "Cloudflare R2" : "Local storage",
        storageProvider: getStorageDriverActive(),
        maxVideoSizeBytes: limits.maxVideoSize,
        maxReelSizeBytes: limits.maxReelSize,
        maxPostMediaSizeBytes: limits.maxPostMediaSize,
        maxImageSizeBytes: limits.maxImageSize,
        chunkSizeBytes: getStorageDriverActive() === "cloudinary"
          ? (Number(process.env.CLOUDINARY_UPLOAD_CHUNK_MB) || 20) * 1024 * 1024
          : limits.partSize,
        maxUploadConcurrency: limits.maxUploadConcurrency,
      },
    });
  } catch (error) {
    return res.status(503).json({ success: false, message: error.message || "Upload configuration is unavailable." });
  }
});

router.post("/multipart/create", protect, createUploadLimit, createMultipartUpload);
router.post("/cloudinary/create", protect, createUploadLimit, createCloudinaryUpload);
router.get("/cloudinary/:uploadId/status", protect, partUrlLimit, getCloudinaryUploadStatus);
router.post("/cloudinary/:uploadId/chunk", protect, partUrlLimit, cloudinaryChunk.single("chunk"), relayCloudinaryChunk);
router.post("/cloudinary/:uploadId/publish", protect, createUploadLimit, uploadThumbnail.single("thumbnail"), publishCloudinaryUpload);
router.delete("/cloudinary/:uploadId/abort", protect, createUploadLimit, abortCloudinaryUpload);
router.post("/local-fallback", protect, createUploadLimit, localVideo.fields([{ name: "video", maxCount: 1 }, { name: "thumbnail", maxCount: 1 }]), publishLocalFallback);
router.get("/multipart/:uploadId/status", protect, createUploadLimit, getMultipartUploadStatus);
router.post("/multipart/:uploadId/part-url", protect, partUrlLimit, createPartUrl);
router.post("/multipart/:uploadId/complete", protect, createUploadLimit, completeMultipartUpload);
router.post("/multipart/:uploadId/publish", protect, createUploadLimit, uploadThumbnail.single("thumbnail"), publishMultipartUpload);
router.delete("/multipart/:uploadId/abort", protect, createUploadLimit, abortMultipartUpload);

export default router;
