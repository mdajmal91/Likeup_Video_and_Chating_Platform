import "dotenv/config";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import mongoose from "mongoose";
import connectDB from "../config/db.js";
import Post from "../models/Post.js";

const backendDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const uploadDirectory = process.env.UPLOAD_DIR
  ? path.resolve(process.env.UPLOAD_DIR)
  : path.join(backendDirectory, "uploads");
const isLocalMedia = (url) => /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//i.test(url || "");
const execFileAsync = promisify(execFile);
const browserAudioCodecs = new Set(["aac", "mp3", "opus", "vorbis"]);

async function probeVideo(source) {
  const { stdout } = await execFileAsync(process.env.FFPROBE_PATH || "ffprobe", [
    "-v", "error", "-show_streams", "-show_format", "-of", "json", source,
  ], { timeout: 60_000, maxBuffer: 2 * 1024 * 1024 });
  const info = JSON.parse(stdout);
  const streams = info.streams || [];
  const video = streams.find((stream) => stream.codec_type === "video");
  const audio = streams.find((stream) => stream.codec_type === "audio");
  return {
    hasAudio: Boolean(audio), audioCodec: audio?.codec_name || "",
    duration: Number(info.format?.duration || video?.duration || 0),
    width: Number(video?.width || 0), height: Number(video?.height || 0),
    size: Number(info.format?.size || 0),
  };
}

function localRelativePath(value) {
  const cleaned = String(value || "").replace(/\\/g, "/");
  if (cleaned.startsWith("/uploads/")) return cleaned;
  const marker = cleaned.indexOf("/uploads/");
  return marker >= 0 ? cleaned.slice(marker) : cleaned;
}

function localDiskPath(media) {
  const stored = String(media.publicId || media.url || "").replace(/\\/g, "/");
  const uploadsMarker = stored.lastIndexOf("/uploads/");
  let key = uploadsMarker >= 0 ? stored.slice(uploadsMarker + "/uploads/".length) : stored.replace(/^\/+/, "");
  try { key = decodeURIComponent(key); } catch { /* retain the stored key */ }
  const resolved = path.resolve(uploadDirectory, ...key.split("/").filter(Boolean));
  return resolved.startsWith(`${uploadDirectory}${path.sep}`) ? resolved : "";
}

function cloudinaryPoster(url) {
  try {
    const parsed = new URL(url);
    if (parsed.hostname !== "res.cloudinary.com" || !parsed.pathname.includes("/video/upload/")) return "";
    parsed.pathname = parsed.pathname.replace("/video/upload/", "/video/upload/so_0/")
      .replace(/\.(mp4|mov|webm|m4v|mkv)$/i, ".jpg");
    return parsed.toString();
  } catch {
    return "";
  }
}

async function main() {
  await connectDB();
  const posts = await Post.find();
  const missing = [];
  const noAudio = [];
  const unsupportedAudio = [];
  let probed = 0;
  let probeUnavailable = false;
  let changed = 0;

  for (const post of posts) {
    let updated = false;
    for (const media of post.media || []) {
      if (media.resourceType === "video" && media.url) {
        let probeSource = media.url;
        if (media.storageProvider === "local" || isLocalMedia(media.url) || media.url.includes("\\")) probeSource = localDiskPath(media) || media.url;
        try {
          const metadata = await probeVideo(probeSource);
          Object.assign(media, metadata);
          if (metadata.hasAudio === false) noAudio.push({ post: String(post._id), url: media.url });
          else if (!browserAudioCodecs.has(metadata.audioCodec)) unsupportedAudio.push({ post: String(post._id), codec: metadata.audioCodec || "unknown", url: media.url });
          probed += 1;
          updated = true;
        } catch (error) {
          if (error.code === "ENOENT" && !probeUnavailable) {
            console.warn("ffprobe is not installed; audio metadata checks are skipped. Install FFmpeg or set FFPROBE_PATH.");
            probeUnavailable = true;
          } else if (error.code !== "ENOENT") {
            console.warn(`Could not inspect video ${String(post._id)}: ${error.message || "probe failed"}`);
          }
        }
      }
      if (!media.url) continue;
      if (media.storageProvider === "local" || isLocalMedia(media.url) || media.url.includes("\\")) {
        const relative = localRelativePath(media.url);
        if (relative.startsWith("/uploads/")) {
          const diskPath = localDiskPath(media);
          const filename = path.relative(uploadDirectory, diskPath).replace(/\\/g, "/");
          try {
            if (!diskPath) throw new Error("Invalid local path");
            await fs.access(diskPath);
            if (media.url !== relative) {
              media.url = relative;
              media.storageProvider = "local";
              if (!media.publicId) media.publicId = filename;
              updated = true;
            }
          } catch {
            missing.push({ post: String(post._id), type: media.resourceType || "media", filename });
          }
        }
      }
      if (!media.thumbnailUrl && media.storageProvider === "cloudinary") {
        const poster = cloudinaryPoster(media.url);
        if (poster) {
          media.thumbnailUrl = poster;
          if (!post.thumbnailUrl) post.thumbnailUrl = poster;
          updated = true;
        }
      }
    }
    if (updated) {
      await post.save();
      changed += 1;
    }
  }

  console.log(`Scanned ${posts.length} posts; repaired ${changed} records.`);
  if (missing.length) {
    console.log(`Missing local media (${missing.length}):`);
    for (const item of missing) console.log(`- post ${item.post} (${item.type}): ${item.filename}`);
  } else {
    console.log("No missing local video files found.");
  }
  console.log(`Probed ${probed} videos.`);
  console.log(`Videos with audio: ${probed - noAudio.length}; videos with no audio: ${noAudio.length}.`);
  for (const item of noAudio) console.log(`- no audio, post ${item.post}: ${item.url}`);
  if (unsupportedAudio.length) {
    console.log(`Videos with audio codecs outside the browser-safe set (${unsupportedAudio.length}); re-upload these through Cloudinary or transcode them with FFmpeg:`);
    for (const item of unsupportedAudio) console.log(`- ${item.codec}, post ${item.post}: ${item.url}`);
  }
  console.log("Cloudinary video thumbnail URLs were regenerated where possible. R2 media remains in object storage.");
}

main()
  .catch((error) => {
    console.error(`Media migration failed: ${error.message || "Unknown error"}`);
    process.exitCode = 1;
  })
  .finally(async () => {
    await mongoose.disconnect().catch(() => {});
  });
