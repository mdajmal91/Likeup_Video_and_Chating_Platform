import fs from "node:fs/promises";
import path from "node:path";
import Post from "../models/Post.js";
import PendingUpload from "../models/PendingUpload.js";
import { getUploadLimits } from "../config/uploadLimits.js";
import { uploadDirectory } from "../services/StorageService.js";
import { createLocalMediaKey, startPendingUploadWorker } from "../services/pendingUploadWorker.js";

function validSignature(header, mimeType) {
  if (mimeType === "video/mp4" || mimeType === "video/quicktime") return header.subarray(4, 8).toString("ascii") === "ftyp";
  if (mimeType === "video/webm" || mimeType === "video/x-matroska") return header.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]));
  if (mimeType === "video/x-msvideo") return header.subarray(0, 4).toString() === "RIFF" && header.subarray(8, 12).toString() === "AVI ";
  if (mimeType === "video/3gpp") return header.subarray(4, 8).toString("ascii") === "ftyp";
  if (mimeType === "video/mpeg") return header.subarray(0, 4).equals(Buffer.from([0, 0, 1, 0xba])) || header.subarray(0, 4).equals(Buffer.from([0, 0, 1, 0xb3])) || header[0] === 0x47;
  return false;
}

function extensionMatchesMime(originalName, mimeType) {
  const extension = path.extname(originalName).toLowerCase();
  const accepted = {
    ".mp4": "video/mp4", ".m4v": "video/mp4", ".mov": "video/quicktime",
    ".webm": "video/webm", ".mkv": "video/x-matroska", ".avi": "video/x-msvideo",
    ".3gp": "video/3gpp", ".mpg": "video/mpeg", ".mpeg": "video/mpeg",
  };
  return accepted[extension] === mimeType;
}

export async function publishLocalFallback(req, res) {
  let finalPath;
  let persistedPost = null;
  try {
    const file = req.files?.video?.[0];
    if (!file) return res.status(400).json({ success: false, message: "Video file is required." });
    const limits = getUploadLimits();
    const postType = req.body.postType === "reel" ? "reel" : "video";
    const maximum = postType === "reel" ? limits.maxReelSize : limits.maxVideoSize;
    if (file.size > maximum) {
      await fs.unlink(file.path).catch(() => {});
      return res.status(413).json({ success: false, message: "Video exceeds the configured upload limit." });
    }
    const handle = await fs.open(file.path, "r");
    const header = Buffer.alloc(16);
    try { await handle.read(header, 0, header.length, 0); } finally { await handle.close(); }
    if (!extensionMatchesMime(file.originalname, file.mimetype) || !validSignature(header, file.mimetype)) {
      await fs.unlink(file.path).catch(() => {});
      return res.status(415).json({ success: false, message: "The video content does not match its declared file type." });
    }
    const caption = typeof req.body.caption === "string" ? req.body.caption.slice(0, 2000).trim() : "";
    const title = typeof req.body.title === "string" ? req.body.title.slice(0, 160).trim() : "";
    const visibility = ["public", "followers", "private"].includes(req.body.visibility) ? req.body.visibility : "public";
    const objectKey = createLocalMediaKey(req.user._id, file.originalname);
    finalPath = path.join(uploadDirectory, ...objectKey.split("/"));
    await fs.mkdir(path.dirname(finalPath), { recursive: true });
    await fs.rename(file.path, finalPath);
    const url = `/uploads/${objectKey.split("/").map(encodeURIComponent).join("/")}`;
    const thumbnail = req.files?.thumbnail?.[0];
    const post = await Post.create({
      author: req.user._id, caption, title, postType, visibility,
      category: typeof req.body.category === "string" ? req.body.category.slice(0, 80) : "Entertainment",
      location: typeof req.body.location === "string" ? req.body.location.slice(0, 120) : "",
      musicName: typeof req.body.musicName === "string" ? req.body.musicName.slice(0, 120) : "",
      hashtags: (caption.match(/#[\p{L}\p{N}_]+/gu) || []).map((tag) => tag.slice(1).toLowerCase()),
      media: [{ url, publicId: objectKey, storageProvider: "local", resourceType: "video", format: path.extname(objectKey).slice(1), bytes: file.size, size: file.size, width: Number(req.body.width) || undefined, height: Number(req.body.height) || undefined, duration: Number(req.body.duration) || undefined, mimeType: file.mimetype, hasAudio: req.body.hasAudio === "true" ? true : req.body.hasAudio === "false" ? false : null, audioAvailable: req.body.hasAudio === "true" ? true : req.body.hasAudio === "false" ? false : null, audioCodec: "" }],
    });
    persistedPost = post;
    if (thumbnail?.path) await fs.unlink(thumbnail.path).catch(() => {});
    let pendingSync = false;
    if ((process.env.STORAGE_DRIVER || "auto").trim().toLowerCase() !== "local") {
      try {
        await PendingUpload.create({ postId: post._id, objectKey, localPath: finalPath, mimeType: file.mimetype, size: file.size });
        pendingSync = true;
      } catch (queueError) {
        console.warn(`Local video is playable but could not enter the R2 sync queue (${queueError?.code || queueError?.name || "queue error"}).`);
      }
    }
    if (pendingSync) startPendingUploadWorker();
    await post.populate("author", "name username profilePhoto");
    return res.status(201).json({ success: true, data: post, storageDriverActive: "local", pendingSync });
  } catch (error) {
    if (persistedPost) {
      console.error(`Local video post was saved; response enrichment failed (${error?.code || error?.name || "database error"}).`);
      return res.status(201).json({ success: true, data: persistedPost, storageDriverActive: "local" });
    }
    if (finalPath) await fs.unlink(finalPath).catch(() => {});
    for (const staged of Object.values(req.files || {}).flat()) if (staged.path) await fs.unlink(staged.path).catch(() => {});
    console.error(`Local video fallback failed (${error?.code || error?.name || "upload error"}).`);
    return res.status(503).json({ success: false, message: "Video could not be saved locally. Check the uploads folder and database connection." });
  }
}
