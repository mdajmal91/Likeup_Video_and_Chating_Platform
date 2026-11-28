import { v4 as uuidv4 } from "uuid";
import { getStorageDriverActive } from "../services/storageHealth.js";
import StorageService from "../services/StorageService.js";

// Allowed MIME types for chat media
const ALLOWED_TYPES = {
  image: ["image/jpeg", "image/png", "image/webp", "image/gif", "image/heic", "image/heif"],
  video: ["video/mp4", "video/quicktime", "video/webm", "video/x-matroska", "video/x-msvideo", "video/3gpp", "video/mpeg"],
  audio: ["audio/mpeg", "audio/wav", "audio/ogg", "audio/webm", "audio/mp4", "audio/aac", "audio/3gpp"],
  file: ["application/pdf", "application/msword", "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "application/vnd.ms-excel", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "application/vnd.ms-powerpoint", "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    "text/plain", "text/csv", "application/zip", "application/x-rar-compressed", "application/x-7z-compressed"],
};

const MAX_FILE_SIZES = {
  image: 10 * 1024 * 1024, // 10MB
  video: 100 * 1024 * 1024, // 100MB
  audio: 20 * 1024 * 1024, // 20MB
  file: 50 * 1024 * 1024, // 50MB
};

function getFileCategory(mimeType) {
  if (ALLOWED_TYPES.image.includes(mimeType)) return "image";
  if (ALLOWED_TYPES.video.includes(mimeType)) return "video";
  if (ALLOWED_TYPES.audio.includes(mimeType)) return "audio";
  if (ALLOWED_TYPES.file.includes(mimeType)) return "file";
  return null;
}

function validateFile(file) {
  const category = getFileCategory(file.mimetype);
  if (!category) {
    return { valid: false, message: "File type not allowed." };
  }
  
  const maxSize = MAX_FILE_SIZES[category];
  if (file.size > maxSize) {
    return { valid: false, message: `File too large. Maximum size for ${category} is ${maxSize / (1024 * 1024)}MB.` };
  }
  
  return { valid: true, category };
}

// Upload chat media (image, video, audio, file)
export async function uploadChatMedia(req, res) {
  try {
    if (!req.file) {
      return res.status(400).json({ success: false, message: "No file uploaded." });
    }

    const validation = validateFile(req.file);
    if (!validation.valid) {
      return res.status(400).json({ success: false, message: validation.message });
    }

    const { category } = validation;
    const folder = `chat/${category}`;
    const safeName = String(req.file.originalname || "file").replace(/[^a-zA-Z0-9._-]/g, "_");
    const filename = `${uuidv4()}-${safeName}`;

    const resourceType = category === "video" || category === "audio" ? "video" : "image";

    const result = await StorageService.upload(
      { ...req.file, originalname: filename },
      folder,
      resourceType,
      { publicId: filename },
    );

    const driver = getStorageDriverActive();
    let url = result.secure_url || result.url || "";
    if (!/^https?:\/\//i.test(url)) {
      // Local storage returns a path like /uploads/...; make it absolute.
      const base = (process.env.CLIENT_URL || `http://localhost:${process.env.PORT || 5001}`).replace(/\/+$/, "");
      url = `${base}${url.startsWith("/") ? "" : "/"}${url}`;
    }

    return res.json({
      success: true,
      data: {
        url,
        name: req.file.originalname,
        size: req.file.size,
        mimeType: req.file.mimetype,
        category,
        type: category,
        key: result.storageKey || result.public_id,
        storageProvider: driver,
      },
    });
  } catch (error) {
    console.error("Chat media upload error:", error);
    return res.status(500).json({ success: false, message: error.message || "Upload failed." });
  }
}

// Get upload limits for chat
export async function getChatUploadLimits(req, res) {
  try {
    return res.json({
      success: true,
      limits: {
        provider: getStorageDriverActive() === "cloudinary" ? "Cloudinary" : getStorageDriverActive() === "r2" ? "Cloudflare R2" : "Local storage",
        maxFileSizes: MAX_FILE_SIZES,
        allowedTypes: ALLOWED_TYPES,
      },
    });
  } catch (error) {
    console.error("Get chat upload limits error:", error);
    return res.status(500).json({ success: false, message: "Failed to get upload limits." });
  }
}