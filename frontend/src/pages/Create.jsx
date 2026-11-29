import { useEffect, useRef, useState } from "react";
import {
  ImagePlus,
  Video,
  Clapperboard,
  UploadCloud,
  X,
  Save,
  Crop,
  Eye,
  Hash,
  MapPin,
  LocateFixed,
  Volume2,
  VolumeX,
  Users,
  UserPlus,
} from "lucide-react";
import { useLocation, useNavigate } from "react-router-dom";
import { getUsers } from "../utils/storage";
import { confirmAction } from "../utils/feedback";
import api, { API_BASE_URL, getAccessToken } from "../utils/api";
import { detectAudioTrackPresence } from "../utils/mediaAudio";

const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"];
const VIDEO_TYPES = ["video/mp4", "video/webm", "video/quicktime", "video/x-matroska", "video/x-msvideo", "video/3gpp", "video/mpeg"];
const VIDEO_EXTENSIONS = ["mp4", "m4v", "mov", "webm", "mkv", "avi", "3gp", "mpg", "mpeg"];
const VIDEO_MIME_BY_EXTENSION = {
  mp4: "video/mp4", m4v: "video/mp4", mov: "video/quicktime", webm: "video/webm",
  mkv: "video/x-matroska", avi: "video/x-msvideo", "3gp": "video/3gpp", mpg: "video/mpeg", mpeg: "video/mpeg",
};
const THUMBNAIL_TYPES = ["image/jpeg", "image/png", "image/webp"];
const MAX_IMAGES = 10;
const MAX_VIDEO_UPLOADS = 10;
const THUMBNAIL_MAX_SIZE = 2 * 1024 * 1024;
const decimalGB = 1000 * 1000 * 1000;

function uploadStorageKey(userId, file, isCloudinaryUpload, disambiguator = "") {
  const prefix = isCloudinaryUpload ? "likeup_cloudinary_upload" : "likeup_upload";
  return `${prefix}_${userId}_${file.name}_${file.size}_${file.lastModified}${disambiguator ? `_${disambiguator}` : ""}`;
}

function formatSize(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return "0 MB";
  if (bytes >= decimalGB) return `${(bytes / decimalGB).toFixed(1)} GB`;
  return `${(bytes / (1000 * 1000)).toFixed(1)} MB`;
}

function formatMediaDuration(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return "Duration unavailable";
  const totalSeconds = Math.floor(seconds);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const remainder = totalSeconds % 60;
  return hours
    ? `${hours}:${String(minutes).padStart(2, "0")}:${String(remainder).padStart(2, "0")}`
    : `${minutes}:${String(remainder).padStart(2, "0")}`;
}

function formatRemaining(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return "Calculating…";
  if (seconds < 60) return `${Math.ceil(seconds)} sec remaining`;
  if (seconds < 3600) return `${Math.ceil(seconds / 60)} min remaining`;
  return `${Math.floor(seconds / 3600)} hr ${Math.ceil((seconds % 3600) / 60)} min remaining`;
}
const IMAGE_FILTERS = [
  { id: "none", label: "Original", css: "none" },
  { id: "vivid", label: "Vivid", css: "saturate(1.45) contrast(1.08)" },
  { id: "warm", label: "Warm", css: "sepia(0.22) saturate(1.2)" },
  { id: "mono", label: "Mono", css: "grayscale(1)" },
  { id: "fade", label: "Fade", css: "brightness(1.08) contrast(0.86) saturate(0.82)" },
];

function isSupportedVideo(file) {
  const extension = file.name.split(".").pop()?.toLowerCase();
  return VIDEO_TYPES.includes(file.type) || VIDEO_EXTENSIONS.includes(extension);
}

function normalizeVideoFile(file) {
  const extension = file.name.split(".").pop()?.toLowerCase();
  const type = VIDEO_MIME_BY_EXTENSION[extension] || file.type;
  if (!type || file.type === type) return file;
  return new File([file], file.name, { type, lastModified: file.lastModified });
}

function putUploadPart(url, blob, signal, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const abort = () => xhr.abort();
    if (signal.aborted) return reject(new DOMException("Upload cancelled.", "AbortError"));
    signal.addEventListener("abort", abort, { once: true });
    xhr.open("PUT", url);
    xhr.upload.onprogress = (event) => event.lengthComputable && onProgress(event.loaded);
    xhr.onload = () => {
      signal.removeEventListener("abort", abort);
      if (xhr.status < 200 || xhr.status >= 300) return reject(new Error(`Storage rejected an upload part (${xhr.status}).`));
      const etag = xhr.getResponseHeader("ETag")?.replace(/^"|"$/g, "");
      if (!etag) return reject(new Error("Storage did not return the ETag needed to finish this upload. Check R2 CORS exposes the ETag header."));
      resolve(etag);
    };
    xhr.onerror = () => { signal.removeEventListener("abort", abort); reject(new Error("Storage connection failed while uploading a part.")); };
    xhr.onabort = () => { signal.removeEventListener("abort", abort); reject(new DOMException("Upload cancelled.", "AbortError")); };
    xhr.send(blob);
  });
}

// Chunks are posted to the authenticated LikeUp API, which relays them to
// Cloudinary. The browser never contacts api.cloudinary.com, so a browser CORS,
// DNS, firewall or TLS problem can no longer break a video upload, and the
// Cloudinary signature never leaves the server.
function uploadCloudinaryChunk(uploadId, blob, start, total, partNumber, signal, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const abort = () => xhr.abort();
    if (signal.aborted) return reject(new DOMException("Upload cancelled.", "AbortError"));
    signal.addEventListener("abort", abort, { once: true });
    const cleanup = () => signal.removeEventListener("abort", abort);
    const formData = new FormData();
    formData.append("chunk", blob, "chunk");
    formData.append("partNumber", String(partNumber));
    xhr.open("POST", `${API_BASE_URL}/uploads/cloudinary/${encodeURIComponent(uploadId)}/chunk`);
    xhr.withCredentials = true;
    xhr.timeout = 10 * 60 * 1000;
    const token = getAccessToken();
    if (token) xhr.setRequestHeader("Authorization", `Bearer ${token}`);
    xhr.setRequestHeader("Content-Range", `bytes ${start}-${start + blob.size - 1}/${total}`);
    xhr.upload.onprogress = (event) => event.lengthComputable && onProgress(event.loaded);
    xhr.onload = () => {
      cleanup();
      let payload;
      try { payload = JSON.parse(xhr.responseText); } catch { payload = null; }
      if (xhr.status < 200 || xhr.status >= 300) {
        const error = new Error(payload?.message || `The LikeUp upload service rejected this video chunk (${xhr.status}).`);
        error.status = xhr.status;
        return reject(error);
      }
      resolve(payload || {});
    };
    xhr.onerror = () => {
      cleanup();
      const offline = typeof navigator !== "undefined" && navigator.onLine === false;
      const error = new Error(offline
        ? "Your device lost its network connection while uploading. Reconnect and retry the saved upload."
        : "Could not reach the LikeUp upload service. Check your connection and retry the saved upload.");
      error.code = "UPLOAD_NETWORK_ERROR";
      reject(error);
    };
    xhr.ontimeout = () => {
      cleanup();
      reject(new Error("The upload server did not answer this chunk within ten minutes. Retry the saved upload to resume from this part."));
    };
    xhr.onabort = () => { cleanup(); reject(new DOMException("Upload cancelled.", "AbortError")); };
    try { xhr.send(formData); }
    catch (error) { cleanup(); reject(error); }
  });
}

function waitForUploadRetry(signal, delayMs) {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new DOMException("Upload cancelled.", "AbortError"));
    const onAbort = () => {
      window.clearTimeout(timer);
      reject(new DOMException("Upload cancelled.", "AbortError"));
    };
    const timer = window.setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, delayMs);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

async function uploadVideoCloudinary(file, metadata, signal, onProgress, shouldPause) {
  const { thumbnailFile, ...postMetadata } = metadata;
  const key = `likeup_cloudinary_upload_${metadata.userId}_${file.name}_${file.size}_${file.lastModified}${metadata.uploadDisambiguator ? `_${metadata.uploadDisambiguator}` : ""}`;
  const requestKey = `${key}_request`;
  const resultKey = `${key}_result`;
  const resumeUploadId = localStorage.getItem(key) || "";
  let idempotencyKey = localStorage.getItem(requestKey) || "";
  if (!idempotencyKey) {
    idempotencyKey = crypto.randomUUID();
    localStorage.setItem(requestKey, idempotencyKey);
  }
  let initiated;
  const createPayload = (resumeId, requestId) => ({
    fileName: file.name,
    contentType: file.type,
    fileSize: file.size,
    postType: metadata.postType,
    resumeUploadId: resumeId,
    idempotencyKey: requestId,
  });
  try {
    ({ data: initiated } = await api.post("/uploads/cloudinary/create", createPayload(resumeUploadId, idempotencyKey), { signal }));
  } catch (error) {
    if (signal.aborted && shouldPause?.()) error.code = "UPLOAD_PAUSED";
    // A saved upload can expire on the server. Discard it and initialize a fresh
    // session once instead of leaving the selection permanently unsendable.
    if (!signal.aborted && resumeUploadId && [404, 410].includes(error.response?.status)) {
      localStorage.removeItem(key);
      localStorage.removeItem(`${key}_uploaded`);
      idempotencyKey = crypto.randomUUID();
      localStorage.setItem(requestKey, idempotencyKey);
      ({ data: initiated } = await api.post("/uploads/cloudinary/create", createPayload("", idempotencyKey), { signal }));
    } else {
      throw error;
    }
  }
  if (initiated.publishedPost) {
    localStorage.removeItem(key);
    localStorage.removeItem(requestKey);
    localStorage.removeItem(resultKey);
    return initiated.publishedPost;
  }
  const { upload } = initiated;
  localStorage.setItem(key, upload.uploadId);
  localStorage.removeItem(resultKey);
  const totalParts = upload.totalParts;
  const chunkSize = upload.chunkSize;
  const completedParts = new Set(Array.isArray(upload.uploadedParts) ? upload.uploadedParts : []);
  const partLength = (partNumber) => Math.max(0, Math.min(chunkSize, file.size - (partNumber - 1) * chunkSize));
  let uploadedBytes = [...completedParts].reduce((total, partNumber) => total + partLength(partNumber), 0);
  const startedAt = performance.now();
  if (upload.status !== "completed") {
    for (let part = 1; part <= totalParts; part += 1) {
      if (completedParts.has(part)) continue;
      if (signal.aborted) {
        const cancelled = new DOMException("Upload cancelled.", "AbortError");
        if (shouldPause?.()) cancelled.code = "UPLOAD_PAUSED";
        throw cancelled;
      }
      const start = (part - 1) * chunkSize;
      const end = Math.min(start + chunkSize, file.size);
      const chunk = file.slice(start, end);
      let payload;
      for (let attempt = 0; attempt < 3; attempt += 1) {
        try {
          payload = await uploadCloudinaryChunk(upload.uploadId, chunk, start, file.size, part, signal, (loaded) => {
            const current = uploadedBytes + Math.min(loaded, chunk.size);
            const percent = Math.min(90, Math.round(current / file.size * 90));
            const speed = current / Math.max(1, (performance.now() - startedAt) / 1000);
            onProgress({ uploadedBytes: current, totalBytes: file.size, percent, phase: "uploading", partNumber: part, totalParts, retryCount: attempt, speedBytesPerSecond: speed, remainingSeconds: speed > 0 ? (file.size - current) / speed : null });
          });
          break;
        } catch (error) {
          if (signal.aborted) {
            if (shouldPause?.()) error.code = "UPLOAD_PAUSED";
            throw error;
          }
          if (attempt === 2 || [410, 413, 422].includes(error.status)) throw error;
          onProgress({ uploadedBytes, totalBytes: file.size, percent: Math.min(90, Math.round(uploadedBytes / file.size * 90)), phase: "retrying", partNumber: part, totalParts, retryCount: attempt + 1 });
          await waitForUploadRetry(signal, 500 * (2 ** attempt) + Math.random() * 400);
        }
      }
      if (!payload?.success) throw new Error("The upload server did not confirm this video part. Retry to resume from this part.");
      completedParts.add(part);
      uploadedBytes += end - start;
      onProgress({ uploadedBytes, totalBytes: file.size, percent: Math.min(90, Math.round(uploadedBytes / file.size * 90)), phase: "uploading", partNumber: part, totalParts, speedBytesPerSecond: uploadedBytes / Math.max(1, (performance.now() - startedAt) / 1000), remainingSeconds: null });
    }
  }
  // The backend keeps Cloudinary's completion payload and verifies the stored
  // asset, so a failed publish can be retried without re-uploading the video.
  try { localStorage.setItem(`${key}_uploaded`, "1"); } catch { /* Publishing can still proceed without the retry marker. */ }
  onProgress({ uploadedBytes: file.size, totalBytes: file.size, percent: 94, phase: "verifying" });
  const publishData = new FormData();
  Object.entries(postMetadata).forEach(([field, value]) => publishData.append(field, String(value ?? "")));
  if (thumbnailFile) publishData.append("thumbnail", thumbnailFile, thumbnailFile.name);
  onProgress({ uploadedBytes: file.size, totalBytes: file.size, percent: 97, phase: "publishing" });
  let published;
  try {
    ({ data: published } = await api.post(`/uploads/cloudinary/${encodeURIComponent(upload.uploadId)}/publish`, publishData, { signal, headers: { "Content-Type": undefined } }));
  } catch (error) {
    if (signal.aborted && shouldPause?.()) error.code = "UPLOAD_PAUSED";
    throw error;
  }
  localStorage.removeItem(key);
  localStorage.removeItem(requestKey);
  localStorage.removeItem(resultKey);
  localStorage.removeItem(`${key}_uploaded`);
  return published.data;
}

async function fallbackToLocalVideo(file, metadata, signal, onProgress) {
  const { thumbnailFile, ...uploadMetadata } = metadata;
  const fallbackData = new FormData();
  fallbackData.append("video", file, file.name);
  Object.entries(uploadMetadata).forEach(([field, value]) => fallbackData.append(field, String(value ?? "")));
  const mediaMetadata = await inspectVideoMetadata(file);
  Object.entries(mediaMetadata).forEach(([field, value]) => { if (value !== null && value !== undefined) fallbackData.append(field, String(value)); });
  if (thumbnailFile) fallbackData.append("thumbnail", thumbnailFile, thumbnailFile.name);
  onProgress({ uploadedBytes: 0, totalBytes: file.size, percent: 1, phase: "uploading-local" });
  const { data } = await api.post("/uploads/local-fallback", fallbackData, {
    signal,
    timeout: 0,
    headers: { "Content-Type": undefined },
    onUploadProgress: ({ loaded }) => onProgress({ uploadedBytes: Math.min(loaded, file.size), totalBytes: file.size, percent: Math.min(95, Math.round(loaded / file.size * 95)), phase: "uploading-local" }),
  });
  onProgress({ uploadedBytes: file.size, totalBytes: file.size, percent: 100, phase: "complete-local" });
  return data.data;
}

function inspectVideoMetadata(file) {
  return new Promise((resolve) => {
    const video = document.createElement("video");
    const previewUrl = URL.createObjectURL(file);
    const finish = () => {
      const hasAudio = detectAudioTrackPresence(video);
      const result = {
        width: video.videoWidth || null,
        height: video.videoHeight || null,
        duration: Number.isFinite(video.duration) && video.duration > 0 ? video.duration : null,
        hasAudio,
      };
      URL.revokeObjectURL(previewUrl);
      video.removeAttribute("src");
      video.load();
      resolve(result);
    };
    video.preload = "metadata";
    video.onloadedmetadata = finish;
    video.onerror = finish;
    video.src = previewUrl;
  });
}

function canFallbackToLocal(error, signal) {
  return !signal.aborted
    && (error.response?.data?.diagnostic?.storageDriver || "auto") !== "r2"
    && (!error.response || [502, 503, 504].includes(error.response.status));
}

async function uploadVideoMultipart(file, metadata, signal, onProgress, shouldPause) {
  const { thumbnailFile, ...uploadMetadata } = metadata;
  const key = `likeup_upload_${metadata.userId}_${file.name}_${file.size}_${file.lastModified}${metadata.uploadDisambiguator ? `_${metadata.uploadDisambiguator}` : ""}`;
  const requestKey = `${key}_request`;
  const resumeUploadId = localStorage.getItem(key) || "";
  let idempotencyKey = localStorage.getItem(requestKey) || "";
  if (!idempotencyKey) {
    idempotencyKey = crypto.randomUUID();
    localStorage.setItem(requestKey, idempotencyKey);
  }
  let initiated;
  try {
    ({ data: initiated } = await api.post("/uploads/multipart/create", {
      fileName: file.name,
      contentType: file.type,
      fileSize: file.size,
      postType: metadata.postType,
      resumeUploadId,
      idempotencyKey,
    }, { signal }));
  } catch (error) {
    if (signal.aborted && shouldPause()) error.code = "UPLOAD_PAUSED";
    if (canFallbackToLocal(error, signal)) {
      try {
        const localPost = await fallbackToLocalVideo(file, metadata, signal, onProgress);
        localStorage.removeItem(key);
        localStorage.removeItem(requestKey);
        return localPost;
      } catch (fallbackError) {
        if (signal.aborted && shouldPause()) fallbackError.code = "UPLOAD_PAUSED";
        throw fallbackError;
      }
    }
    throw error;
  }
  if (initiated.publishedPost) {
    localStorage.removeItem(key);
    localStorage.removeItem(requestKey);
    return initiated.publishedPost;
  }
  const upload = initiated.upload;
  if (upload.status === "published") throw new Error("This upload was already published, but its post could not be loaded. Refresh your feed before trying again.");
  localStorage.setItem(key, upload.uploadId);
  const done = new Map((upload.completedParts || []).map((part) => [part.partNumber, part.etag]));
  const completedBytes = [...done.keys()].reduce((total, part) => total + Math.min(upload.partSize, file.size - (part - 1) * upload.partSize), 0);
  let transferred = completedBytes;
  const startTime = performance.now();
  const inFlight = new Map();
  const reportProgress = (phase = "uploading", details = {}) => onProgress({
    uploadedBytes: Math.min(file.size, transferred + [...inFlight.values()].reduce((sum, value) => sum + value, 0)),
    totalBytes: file.size,
    percent: phase === "uploading" || phase === "retrying" ? Math.min(90, Math.round((transferred + [...inFlight.values()].reduce((sum, value) => sum + value, 0)) / file.size * 90)) : phase === "verifying" ? 94 : 97,
    phase,
    speedBytesPerSecond: (transferred - completedBytes + [...inFlight.values()].reduce((sum, value) => sum + value, 0)) / Math.max(1, (performance.now() - startTime) / 1000),
    ...details,
  });
  const partsByNumber = new Map(done);
  let reachedPublishing = false;

  try {
    if (upload.status !== "completed") {
      const controller = new AbortController();
      const abortWorkers = () => controller.abort();
      signal.addEventListener("abort", abortWorkers, { once: true });
      if (signal.aborted) controller.abort();
      const workerSignal = controller.signal;
      let nextPartNumber = 1;
      const worker = async () => {
        while (nextPartNumber <= upload.totalParts) {
          if (workerSignal.aborted) throw new DOMException("Upload cancelled.", "AbortError");
          const partNumber = nextPartNumber++;
          if (partsByNumber.has(partNumber)) continue;
          const start = (partNumber - 1) * upload.partSize;
          const end = Math.min(start + upload.partSize, file.size);
          let etag;
          for (let attempt = 0; attempt < 3; attempt += 1) {
            try {
              const { data: signed } = await api.post(`/uploads/multipart/${encodeURIComponent(upload.uploadId)}/part-url`, { partNumber }, { signal: workerSignal });
              inFlight.set(partNumber, 0);
              reportProgress("uploading", { partNumber, totalParts: upload.totalParts, retryCount: attempt });
              etag = await putUploadPart(signed.url, file.slice(start, end), workerSignal, (loaded) => {
                inFlight.set(partNumber, loaded);
                reportProgress("uploading", { partNumber, totalParts: upload.totalParts, retryCount: attempt });
              });
              transferred += end - start;
              inFlight.delete(partNumber);
              partsByNumber.set(partNumber, etag);
              reportProgress("uploading", { partNumber, totalParts: upload.totalParts, retryCount: attempt });
              break;
            } catch (error) {
              inFlight.delete(partNumber);
              if (workerSignal.aborted || attempt === 2) throw error;
              reportProgress("retrying", { partNumber, totalParts: upload.totalParts, retryCount: attempt + 1 });
              const delay = 400 * (2 ** attempt) + Math.random() * 300;
              await new Promise((resolve, reject) => {
                const timer = window.setTimeout(resolve, delay);
                workerSignal.addEventListener("abort", () => { window.clearTimeout(timer); reject(new DOMException("Upload cancelled.", "AbortError")); }, { once: true });
              });
            }
          }
        }
      };
      try {
        await Promise.all(Array.from({ length: Math.min(upload.maxUploadConcurrency || 3, upload.totalParts) }, () => worker()));
      } catch (error) {
        controller.abort();
        throw error;
      } finally {
        signal.removeEventListener("abort", abortWorkers);
      }
      const parts = [...partsByNumber.entries()]
        .sort(([first], [second]) => first - second)
        .map(([partNumber, etag]) => ({ partNumber, etag }));
      if (parts.length !== upload.totalParts) throw new Error("Some upload parts are missing. Resume the upload to retry them.");
      reportProgress("verifying", { partNumber: upload.totalParts, totalParts: upload.totalParts });
      const dimensions = await inspectVideoMetadata(file);
      await api.post(`/uploads/multipart/${encodeURIComponent(upload.uploadId)}/complete`, { parts, ...dimensions }, { signal });
    }
    reachedPublishing = true;
    reportProgress("publishing");
    const publishData = new FormData();
    Object.entries(uploadMetadata).forEach(([field, value]) => publishData.append(field, String(value ?? "")));
    if (thumbnailFile) publishData.append("thumbnail", thumbnailFile, thumbnailFile.name);
    const { data: published } = await api.post(`/uploads/multipart/${encodeURIComponent(upload.uploadId)}/publish`, publishData, {
      signal,
      headers: { "Content-Type": undefined },
    });
    localStorage.removeItem(key);
    localStorage.removeItem(requestKey);
    return published.data;
  } catch (error) {
    if (signal.aborted) {
      if (shouldPause()) {
        error.code = "UPLOAD_PAUSED";
        throw error;
      }
      api.delete(`/uploads/multipart/${encodeURIComponent(upload.uploadId)}/abort`).catch(() => {});
      localStorage.removeItem(key);
      localStorage.removeItem(requestKey);
    }
    if (!reachedPublishing && canFallbackToLocal(error, signal)) {
      api.delete(`/uploads/multipart/${encodeURIComponent(upload.uploadId)}/abort`).catch(() => {});
      localStorage.removeItem(key);
      localStorage.removeItem(requestKey);
      return fallbackToLocalVideo(file, metadata, signal, onProgress);
    }
    throw error;
  }
}

function createVideoThumbnail(file) {
  const video = document.createElement("video");
  const previewUrl = URL.createObjectURL(file);
  video.muted = true;
  video.preload = "metadata";
  return new Promise((resolve) => {
    const finish = (result) => {
      URL.revokeObjectURL(previewUrl);
      video.removeAttribute("src");
      video.load();
      resolve(result);
    };
    const capture = () => {
      try {
        const canvas = document.createElement("canvas");
        const scale = Math.min(1, 1280 / video.videoWidth);
        canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
        canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
        const context = canvas.getContext("2d");
        if (!context) return finish(null);
        context.drawImage(video, 0, 0, canvas.width, canvas.height);
        canvas.toBlob((blob) => finish(blob ? new File([blob], `${file.name.replace(/\.[^.]+$/, "")}-thumbnail.jpg`, { type: "image/jpeg" }) : null), "image/jpeg", 0.86);
      } catch {
        finish(null);
      }
    };
    video.onloadedmetadata = () => {
      if (!video.videoWidth || !video.videoHeight) return finish(null);
      const frameTime = Math.min(1, Math.max(0, video.duration / 2));
      if (!frameTime) capture();
      else {
        video.onseeked = capture;
        video.currentTime = frameTime;
      }
    };
    video.onerror = () => finish(null);
    video.src = previewUrl;
  });
}

function getTimestamp() {
  return Date.now();
}

function draftKey(userId) {
  return `likeup_create_draft_${userId || "guest"}`;
}

function imagePublishRequestKey(userId, fingerprint) {
  const storageKey = `likeup_create_publish_request_${userId}`;
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) || "null");
    if (saved?.fingerprint === fingerprint && typeof saved.id === "string") return saved.id;
  } catch { /* Replace malformed optional retry state. */ }
  const id = crypto.randomUUID();
  try { localStorage.setItem(storageKey, JSON.stringify({ fingerprint, id })); } catch { /* The post can still be sent without a retry cache. */ }
  return id;
}

function clearImagePublishRequestKey(userId, id) {
  const storageKey = `likeup_create_publish_request_${userId}`;
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) || "null");
    if (saved?.id === id) localStorage.removeItem(storageKey);
  } catch { localStorage.removeItem(storageKey); }
}

function loadTaggablePeople(userId) {
  try {
    return {
      people: getUsers()
        .filter((person) => person.id && person.id !== userId)
        .map(({ id, name, username, profilePhoto }) => ({
          id: String(id),
          name: name || "Likeup User",
          username: username || "",
          profilePhoto: profilePhoto || "",
        })),
      error: "",
    };
  } catch (error) {
    return {
      people: [],
      error: error.message || "Accounts could not be loaded for tagging.",
    };
  }
}

function fileFromDataUrl(dataUrl, name, mimeType) {
  if (typeof dataUrl !== "string") return null;
  const match = dataUrl.match(/^data:(.+);base64,(.*)$/);
  if (!match) return null;
  const binary = atob(match[2]);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return new File([bytes], name, { type: mimeType || match[1] });
}

function restoreDraft(userId) {
  try {
    const saved = localStorage.getItem(draftKey(userId));
    if (!saved) return null;

    const draft = JSON.parse(saved);
    if (!draft || typeof draft !== "object") return null;
    return {
      ...draft,
      selectedFiles: Array.isArray(draft.selectedFiles)
        ? draft.selectedFiles.map((item) => {
            const file = fileFromDataUrl(item.dataUrl, item.name, item.type);
            return { file, preview: URL.createObjectURL(file), uploadId: item.uploadId || crypto.randomUUID() };
          })
        : [],
      thumbnail: draft.thumbnail
        ? (() => {
            const file = fileFromDataUrl(
              draft.thumbnail.dataUrl,
              draft.thumbnail.name,
              draft.thumbnail.type
            );
            return { file, preview: URL.createObjectURL(file) };
          })()
        : null,
      cover: draft.cover
        ? (() => {
            const file = fileFromDataUrl(draft.cover.dataUrl, draft.cover.name, draft.cover.type);
            return { file, preview: URL.createObjectURL(file) };
          })()
        : null,
    };
  } catch (error) {
    return {
      postType: "post",
      selectedFiles: [],
      draftError: error.message || "The saved draft could not be restored.",
    };
  }
}

function readFileAsDataUrl(file, { onProgress, readers }) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    readers.push(reader);
    reader.onprogress = (event) => {
      if (event.lengthComputable) onProgress(event.loaded, event.total);
    };
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error(`Unable to read ${file.name}.`));
    reader.onabort = () => {
      const error = new Error("Upload cancelled.");
      error.name = "AbortError";
      reject(error);
    };
    reader.readAsDataURL(file);
  });
}

function processImageFile(file, preview, edit) {
  if (!edit?.cropEnabled && (!edit?.filter || edit.filter === "none")) {
    return Promise.resolve(file);
  }
  if (file.type === "image/gif") {
    return Promise.reject(new Error("Crop and filters are unavailable for animated GIFs."));
  }

  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => {
      const { width, height } = image;
      const cropEnabled = Boolean(edit.cropEnabled);
      const baseSize = Math.min(width, height);
      const zoom = cropEnabled ? Math.max(1, Number(edit.zoom) || 1) : 1;
      const sourceSize = baseSize / zoom;
      const maxX = width - sourceSize;
      const maxY = height - sourceSize;
      const sourceX = cropEnabled ? maxX * ((Number(edit.positionX ?? 50)) / 100) : 0;
      const sourceY = cropEnabled ? maxY * ((Number(edit.positionY ?? 50)) / 100) : 0;
      const canvas = document.createElement("canvas");
      canvas.width = 1080;
      canvas.height = cropEnabled ? 1080 : Math.round(1080 * height / width);
      const context = canvas.getContext("2d");
      if (!context) {
        reject(new Error("Image editor is unavailable in this browser."));
        return;
      }

      const filter = IMAGE_FILTERS.find((item) => item.id === edit.filter)?.css || "none";
      context.filter = filter;
      context.drawImage(
        image,
        sourceX,
        sourceY,
        cropEnabled ? sourceSize : width,
        cropEnabled ? sourceSize : height,
        0,
        0,
        canvas.width,
        canvas.height
      );
      const mimeType = file.type === "image/png" ? "image/png" : "image/jpeg";
      canvas.toBlob((blob) => {
        if (!blob) {
          reject(new Error(`Could not process ${file.name}.`));
          return;
        }
        const extension = mimeType === "image/png" ? "png" : "jpg";
        resolve(new File([blob], `${file.name.replace(/\.[^.]+$/, "")}-edited.${extension}`, {
          type: mimeType,
        }));
      }, mimeType, 0.86);
    };
    image.onerror = () => reject(new Error(`Could not open ${file.name} in the image editor.`));
    image.src = preview;
  });
}

function Create({ onAddPost, user }) {
  const navigate = useNavigate();
  const location = useLocation();
  const [draft] = useState(() => restoreDraft(user?.id));
  const [postType, setPostType] = useState(() => {
    const requestedType = new URLSearchParams(location.search).get("type");
    if (requestedType === "video" || requestedType === "reel" || requestedType === "post") {
      return requestedType;
    }
    return draft?.postType || "post";
  });
  const [selectedFiles, setSelectedFiles] = useState(draft?.selectedFiles || []);
  const [imageEdits, setImageEdits] = useState(draft?.imageEdits || []);
  const [activeImageIndex, setActiveImageIndex] = useState(0);
  const [thumbnail, setThumbnail] = useState(draft?.thumbnail || null);
  const [cover, setCover] = useState(draft?.cover || null);
  const [videoTitle, setVideoTitle] = useState(draft?.videoTitle || "");
  const [caption, setCaption] = useState(draft?.caption || "");
  const [musicName, setMusicName] = useState(draft?.musicName || "");
  const [visibility, setVisibility] = useState(draft?.visibility || "public");
  const [audience, setAudience] = useState(draft?.audience || "public");
  const [taggedPeople, setTaggedPeople] = useState(
    Array.isArray(draft?.taggedPeople) ? draft.taggedPeople.map(String) : []
  );
  const [peopleSearch, setPeopleSearch] = useState("");
  const [previewMuted, setPreviewMuted] = useState(false);
  const [previewVolume, setPreviewVolume] = useState(1);
  const [previewHasAudio, setPreviewHasAudio] = useState(null);
  const [previewVideoMetadata, setPreviewVideoMetadata] = useState(null);
  const [locationName, setLocationName] = useState(draft?.locationName || "");
  const [locating, setLocating] = useState(false);
  const [showPreview, setShowPreview] = useState(false);
  const [category, setCategory] = useState(draft?.category || "Entertainment");
  const [loading, setLoading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [uploadMetrics, setUploadMetrics] = useState(null);
  const [uploadStatus, setUploadStatus] = useState("idle");
  const [uploadLimits, setUploadLimits] = useState(null);
  const [limitsError, setLimitsError] = useState("");
  const [isDragging, setIsDragging] = useState(false);
  const [error, setError] = useState(draft?.draftError || "");
  const [success, setSuccess] = useState(
    draft && !draft.draftError ? "Your saved draft has been restored." : ""
  );
  const [taggablePeopleState] = useState(() => loadTaggablePeople(user?.id));
  const taggablePeople = taggablePeopleState.people;
  const filesRef = useRef(draft?.selectedFiles || []);
  const thumbnailRef = useRef(draft?.thumbnail || null);
  const coverRef = useRef(draft?.cover || null);
  const previewVideoRef = useRef(null);
  const activeReaders = useRef([]);
  const activeUploadController = useRef(null);
  const activeVideoUpload = useRef(null);
  const cancelRequested = useRef(false);
  const pauseRequested = useRef(false);
  const currentDraftKey = draftKey(user?.id);

  useEffect(() => {
    const controller = new AbortController();
    api.get("/uploads/limits", { signal: controller.signal })
      .then(({ data }) => {
        if (!data?.limits?.maxVideoSizeBytes) throw new Error("The server did not return upload limits.");
        setUploadLimits(data.limits);
        setLimitsError("");
      })
      .catch((loadError) => {
        if (!controller.signal.aborted) setLimitsError(loadError.message || "Upload limits could not be loaded.");
      });
    return () => controller.abort();
  }, []);

  useEffect(() => () => {
    filesRef.current.forEach((item) => URL.revokeObjectURL(item.preview));
    if (thumbnailRef.current?.preview) URL.revokeObjectURL(thumbnailRef.current.preview);
    if (coverRef.current?.preview) URL.revokeObjectURL(coverRef.current.preview);
  }, []);

  function clearStatus() {
    setError("");
    setSuccess("");
  }

  function replaceSingleMedia(current, next, ref, setState) {
    if (current?.preview) URL.revokeObjectURL(current.preview);
    const replacement = next ? { file: next, preview: URL.createObjectURL(next) } : null;
    ref.current = replacement;
    setState(replacement);
  }

  function clearFiles() {
    filesRef.current.forEach((item) => URL.revokeObjectURL(item.preview));
    filesRef.current = [];
    setSelectedFiles([]);
    setImageEdits([]);
    setActiveImageIndex(0);
    replaceSingleMedia(thumbnailRef.current, null, thumbnailRef, setThumbnail);
    replaceSingleMedia(coverRef.current, null, coverRef, setCover);
    setVideoTitle("");
    setMusicName("");
    setVisibility("public");
    setAudience("public");
    setTaggedPeople([]);
    setPeopleSearch("");
    setPreviewMuted(false);
    setPreviewHasAudio(null);
    setPreviewVideoMetadata(null);
  }

  function changeType(type) {
    if (loading) return;
    clearFiles();
    setPostType(type);
    setCaption("");
    setLocationName("");
    setShowPreview(false);
    setProgress(0);
    clearStatus();
  }

  async function processIncomingFiles(incoming) {
    if (!incoming.length) return;

    if (postType === "post") {
      if (!uploadLimits) {
        setError(limitsError || "Checking upload limits. Please retry in a moment.");
        return;
      }
      if (incoming.some((file) => !IMAGE_TYPES.includes(file.type))) {
        setError("Choose JPG, PNG, WEBP or GIF images.");
        return;
      }

      const allFiles = [...filesRef.current.map((item) => item.file), ...incoming];
      if (allFiles.length > MAX_IMAGES) {
        setError(`A post can contain up to ${MAX_IMAGES} images.`);
        return;
      }
      if (allFiles.some((file) => file.size > uploadLimits.maxImageSizeBytes)) {
        setError(`Each image must be no larger than ${formatSize(uploadLimits.maxImageSizeBytes)}.`);
        return;
      }
      const totalBytes = allFiles.reduce((total, file) => total + file.size, 0);
      if (!Number.isSafeInteger(totalBytes) || totalBytes > uploadLimits.maxPostMediaSizeBytes) {
        setError(`Selected photos must total no more than ${formatSize(uploadLimits.maxPostMediaSizeBytes)}.`);
        return;
      }

      const additions = incoming.map((file) => ({ file, preview: URL.createObjectURL(file), uploadId: crypto.randomUUID() }));
      filesRef.current = [...filesRef.current, ...additions];
      setSelectedFiles(filesRef.current);
      setImageEdits((current) => [
        ...current,
        ...additions.map(() => ({ cropEnabled: false, zoom: 1, positionX: 50, positionY: 50, filter: "none" })),
      ]);
    } else {
      if (!uploadLimits) {
        setError(limitsError || "Checking upload limits. Please retry in a moment.");
        return;
      }
      if (incoming.some((file) => !isSupportedVideo(file))) {
        setError("Choose supported videos: MP4, M4V, MOV, WEBM, MKV, AVI, 3GP or MPEG.");
        return;
      }
      const videoMaximum = postType === "reel" ? uploadLimits.maxReelSizeBytes : uploadLimits.maxVideoSizeBytes;
      if (incoming.some((file) => !Number.isSafeInteger(file.size) || file.size > videoMaximum)) {
        setError(`${postType === "reel" ? "Reel" : "Video"} exceeds the server-supported maximum of ${formatSize(videoMaximum)}.`);
        return;
      }
      if (filesRef.current.length + incoming.length > MAX_VIDEO_UPLOADS) {
        setError(`Select up to ${MAX_VIDEO_UPLOADS} separate videos at a time.`);
        return;
      }
      const additions = incoming.map((file) => {
        const videoFile = normalizeVideoFile(file);
        return { file: videoFile, preview: URL.createObjectURL(videoFile), uploadId: crypto.randomUUID() };
      });
      filesRef.current = [...filesRef.current, ...additions];
      setSelectedFiles(filesRef.current);
      setPreviewMuted(false);
      setPreviewHasAudio(null);
      setPreviewVideoMetadata(null);
      setImageEdits([]);
    }

    clearStatus();
  }

  async function handleFile(event) {
    const incoming = Array.from(event.target.files || []);
    event.target.value = "";
    await processIncomingFiles(incoming);
  }

  async function handleFileDrop(event) {
    event.preventDefault();
    setIsDragging(false);
    await processIncomingFiles(Array.from(event.dataTransfer.files || []));
  }

  function handleImageSelection(event, type) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (!THUMBNAIL_TYPES.includes(file.type)) {
      setError("Choose a JPG, PNG or WEBP cover image.");
      return;
    }
    if (file.size > THUMBNAIL_MAX_SIZE) {
      setError("Cover image must be no larger than 2 MB.");
      return;
    }
    if (type === "cover") {
      replaceSingleMedia(coverRef.current, file, coverRef, setCover);
    } else {
      replaceSingleMedia(thumbnailRef.current, file, thumbnailRef, setThumbnail);
    }
    clearStatus();
  }

  function removeFile(preview) {
    const removeIndex = filesRef.current.findIndex((entry) => entry.preview === preview);
    const item = filesRef.current[removeIndex];
    if (item) URL.revokeObjectURL(item.preview);
    filesRef.current = filesRef.current.filter((entry) => entry.preview !== preview);
    setSelectedFiles(filesRef.current);
    setPreviewVideoMetadata(null);
    setImageEdits((current) => current.filter((_, index) => index !== removeIndex));
    setActiveImageIndex((current) => Math.max(0, Math.min(current, filesRef.current.length - 1)));
  }

  function removeImage(type) {
    const ref = type === "cover" ? coverRef : thumbnailRef;
    const setter = type === "cover" ? setCover : setThumbnail;
    replaceSingleMedia(ref.current, null, ref, setter);
  }

  async function saveDraft() {
    clearStatus();
    try {
      const draftMediaBytes = filesRef.current.reduce((sum, item) => sum + item.file.size, 0)
        + (thumbnailRef.current?.file.size || 0)
        + (coverRef.current?.file.size || 0);
      if (draftMediaBytes > 2 * 1024 * 1024) {
        throw new Error("Draft media is limited to 2 MB so large videos are not stored in browser storage. Publish the files or remove them before saving this draft.");
      }
      const [savedFiles, savedThumbnail, savedCover] = await Promise.all([
        Promise.all(filesRef.current.map(async ({ file, uploadId }) => ({
          name: file.name,
          type: file.type,
          uploadId,
          dataUrl: await readFileAsDataUrl(file, { onProgress() {}, readers: [] }),
        }))),
        thumbnailRef.current
          ? {
              name: thumbnailRef.current.file.name,
              type: thumbnailRef.current.file.type,
              dataUrl: await readFileAsDataUrl(
                thumbnailRef.current.file,
                { onProgress() {}, readers: [] }
              ),
            }
          : null,
        coverRef.current
          ? {
              name: coverRef.current.file.name,
              type: coverRef.current.file.type,
              dataUrl: await readFileAsDataUrl(
                coverRef.current.file,
                { onProgress() {}, readers: [] }
              ),
            }
          : null,
      ]);

      const savedDraft = {
        postType,
        videoTitle,
        caption,
        musicName,
        visibility,
        audience,
        taggedPeople,
        locationName,
        category,
        imageEdits,
        selectedFiles: savedFiles,
        thumbnail: savedThumbnail,
        cover: savedCover,
        savedAt: getTimestamp(),
      };
      localStorage.setItem(currentDraftKey, JSON.stringify(savedDraft));
      setSuccess("Draft saved in this browser.");
    } catch (draftError) {
      setError(draftError.message || "Draft could not be saved. Check available browser storage.");
    }
  }

  function cancelUpload() {
    if (!loading) return;
    cancelRequested.current = true;
    pauseRequested.current = false;
    activeUploadController.current?.abort();
    activeReaders.current.forEach((reader) => {
      if (reader.readyState === FileReader.LOADING) reader.abort();
    });
  }

  function pauseUpload() {
    if (!loading || postType === "post") return;
    pauseRequested.current = true;
    activeUploadController.current?.abort();
  }

  async function cancelPausedUpload() {
    const active = activeVideoUpload.current;
    const file = active?.file || filesRef.current[0]?.file;
    if (file && user?.id) {
      const cloudinary = active?.isCloudinaryUpload ?? uploadLimits?.storageProvider === "cloudinary";
      const key = uploadStorageKey(user.id, file, cloudinary, active?.uploadDisambiguator || "");
      const uploadId = localStorage.getItem(key);
      if (uploadId) {
        try { await api.delete(`/uploads/${cloudinary ? "cloudinary" : "multipart"}/${encodeURIComponent(uploadId)}/abort`); }
        catch (abortError) { setError(abortError.message || "The saved upload could not be cancelled on the server."); return; }
      }
      localStorage.removeItem(key);
      localStorage.removeItem(`${key}_request`);
      localStorage.removeItem(`${key}_result`);
      localStorage.removeItem(`${key}_uploaded`);
    }
    activeVideoUpload.current = null;
    setUploadStatus("cancelled");
    setProgress(0);
    setUploadMetrics(null);
    setSuccess("Saved upload cancelled. Your selected file and form details are still available.");
  }

  function togglePreviewMute() {
    if (previewHasAudio === false) return;
    const nextMuted = !previewMuted;
    setPreviewMuted(nextMuted);
    if (previewVideoRef.current) {
      previewVideoRef.current.muted = nextMuted;
      if (!nextMuted) previewVideoRef.current.volume = previewVolume;
    }
  }

  function changePreviewVolume(event) {
    const nextVolume = Number(event.target.value);
    setPreviewVolume(nextVolume);
    setPreviewMuted(nextVolume === 0);
    if (previewVideoRef.current) {
      previewVideoRef.current.volume = nextVolume;
      previewVideoRef.current.muted = nextVolume === 0;
    }
  }

  function updateImageEdit(index, patch) {
    setImageEdits((current) => current.map((edit, editIndex) => (
      editIndex === index ? { ...edit, ...patch } : edit
    )));
  }

  function addHashtag(tag) {
    setCaption((current) => `${current.trimEnd()}${current.trim() ? " " : ""}${tag} `.slice(0, 2000));
  }

  function toggleTaggedPerson(personId) {
    setTaggedPeople((current) => current.includes(personId)
      ? current.filter((id) => id !== personId)
      : [...current, personId]);
  }

  function useCurrentLocation() {
    if (!navigator.geolocation) {
      setError("Location access is not available in this browser.");
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        setLocationName(`${coords.latitude.toFixed(3)}, ${coords.longitude.toFixed(3)}`);
        setLocating(false);
        clearStatus();
      },
      (locationError) => {
        setError(locationError.message || "Could not access your location.");
        setLocating(false);
      },
      { enableHighAccuracy: false, timeout: 10000 }
    );
  }

  async function handlePublish(event) {
    event.preventDefault();
    // A double-click or a second submit while the first upload is running must
    // not create a second post or a second upload session.
    if (loading) return;
    clearStatus();
    const selectedItems = filesRef.current;
    const files = selectedItems.map((item) => item.file);

    if (postType !== "post" && !files.length) {
      setError("Please select a video.");
      return;
    }
    if (postType === "video" && !videoTitle.trim()) {
      setError("Please add a video title.");
      return;
    }
    if (postType === "post" && !files.length && !caption.trim()) {
      setError("Please write a caption or select at least one photo.");
      return;
    }
    if (typeof onAddPost !== "function") {
      setError("Post service is not connected.");
      return;
    }
    if (!uploadLimits) {
      setError(limitsError || "Upload limits are still loading. Try again in a moment.");
      return;
    }
    if (postType === "post" && files.reduce((total, file) => total + file.size, 0) > uploadLimits.maxPostMediaSizeBytes) {
      setError(`Photo post media exceeds the server limit of ${formatSize(uploadLimits.maxPostMediaSizeBytes)}.`);
      return;
    }
    if (postType !== "post") {
      const maximum = postType === "reel" ? uploadLimits.maxReelSizeBytes : uploadLimits.maxVideoSizeBytes;
      if (files.some((file) => file.size > maximum)) {
        setError(`Each ${postType === "reel" ? "reel" : "video"} must be no larger than ${formatSize(maximum)}.`);
        return;
      }
    }

    const typeLabel = postType === "reel" ? "reel" : postType === "video" ? "video" : "post";
    const isVideoBatch = postType === "video" || postType === "reel";
    const fileIdentity = (file) => `${file.name}\u0000${file.size}\u0000${file.lastModified}`;
    const fileIdentityCounts = new Map();
    if (isVideoBatch) files.forEach((file) => fileIdentityCounts.set(fileIdentity(file), (fileIdentityCounts.get(fileIdentity(file)) || 0) + 1));
    function addSavedPostToFeed(savedPost) {
      if (!savedPost?._id) throw new Error("The server did not return the saved post.");
      const uploadedMedia = (savedPost.media || []).map((item) => ({
        type: item.resourceType,
        url: item.url,
        publicId: item.publicId,
        thumbnailUrl: item.thumbnailUrl || "",
      }));
      const mediaUrls = uploadedMedia.map((item) => item.url);
      onAddPost({
        id: String(savedPost._id),
        author: savedPost.author?.name || user?.name || "You",
        authorUsername: savedPost.author?.username || user?.username || "",
        authorPhoto: savedPost.author?.profilePhoto || user?.profilePhoto || "",
        authorId: String(savedPost.author?._id || user?.id || ""),
        title: postType === "post" ? "" : savedPost.title || videoTitle.trim(),
        caption: caption.trim(),
        location: locationName.trim(),
        musicName: postType === "reel" ? musicName.trim() : "",
        visibility: savedPost.visibility || (postType === "post" ? audience : visibility),
        audience: savedPost.visibility || (postType === "post" ? audience : visibility),
        taggedPeople: postType === "post" ? taggablePeople.filter((person) => taggedPeople.includes(person.id)) : [],
        mediaUrl: mediaUrls[0] || "",
        mediaUrls: postType === "post" ? mediaUrls : [],
        thumbnailUrl: savedPost.thumbnailUrl || "",
        mediaType: uploadedMedia.length ? uploadedMedia[0].type : "text",
        media: uploadedMedia,
        postType,
        category: postType === "post" ? "General" : category,
        likes: 0,
        likedBy: [],
        comments: [],
        savedBy: [],
        views: 0,
        createdAt: savedPost.createdAt || getTimestamp(),
      });
    }
    if (!await confirmAction(`Publish ${files.length > 1 ? `${files.length} separate ${typeLabel}s` : `this ${typeLabel}`} now?`, {
      title: `Publish ${typeLabel}${files.length > 1 ? "s" : ""}`,
      confirmLabel: `Publish ${files.length > 1 ? `${files.length} ${typeLabel}s` : typeLabel}`,
    })) return;

    setLoading(true);
    setProgress(0);
    setUploadMetrics(null);
    setUploadStatus("uploading");
    cancelRequested.current = false;
    pauseRequested.current = false;
    activeReaders.current = [];

    try {
      const publishFiles = postType === "post"
        ? await Promise.all(selectedItems.map((item, index) => processImageFile(
            item.file,
            item.preview,
            imageEdits[index]
          )))
        : files;
      if (cancelRequested.current) {
        const cancelled = new Error("Upload cancelled.");
        cancelled.name = "AbortError";
        throw cancelled;
      }
      if (postType === "post" && (publishFiles.some((file) => file.size > uploadLimits.maxImageSizeBytes)
        || publishFiles.reduce((total, file) => total + file.size, 0) > uploadLimits.maxPostMediaSizeBytes)) {
        throw new Error(`Images must be under ${formatSize(uploadLimits.maxImageSizeBytes)} each and total ${formatSize(uploadLimits.maxPostMediaSizeBytes)} or less.`);
      }
      const formData = new FormData();
      publishFiles.forEach((file) => formData.append("files", file, file.name));
      if (thumbnailRef.current) formData.append("thumbnail", thumbnailRef.current.file, thumbnailRef.current.file.name);
      if (coverRef.current) formData.append("cover", coverRef.current.file, coverRef.current.file.name);
      formData.append("postType", postType);
      formData.append("caption", caption.trim());
      formData.append("title", postType === "post" ? "" : videoTitle.trim());
      formData.append("hashtags", (caption.match(/#[\\p{L}\\p{N}_]+/gu) || []).join(" "));
      formData.append("visibility", postType === "post" ? audience : visibility);
      formData.append("category", category);
      formData.append("location", locationName.trim());
      formData.append("musicName", postType === "reel" ? musicName.trim() : "");
      activeUploadController.current = new AbortController();
      let savedPosts = [];
      if (isVideoBatch) {
        const uploadVideo = uploadLimits?.storageProvider === "cloudinary" ? uploadVideoCloudinary : uploadVideoMultipart;
        for (let index = 0; index < publishFiles.length; index += 1) {
          if (cancelRequested.current) {
            const cancelled = new Error("Upload cancelled.");
            cancelled.name = "AbortError";
            throw cancelled;
          }
          const file = publishFiles[index];
          const fileTitle = publishFiles.length === 1
            ? videoTitle.trim()
            : (videoTitle.trim() ? `${videoTitle.trim()} — ${file.name.replace(/\.[^.]+$/, "")}` : file.name.replace(/\.[^.]+$/, "")).slice(0, 160);
          const uploadDisambiguator = fileIdentityCounts.get(fileIdentity(file)) > 1 ? selectedItems[index].uploadId : "";
          activeVideoUpload.current = {
            file,
            index,
            uploadDisambiguator,
            isCloudinaryUpload: uploadLimits?.storageProvider === "cloudinary",
          };
          const savedPost = await uploadVideo(file, {
            userId: user?.id || "",
            postType,
            caption: caption.trim(),
            title: fileTitle,
            visibility,
            category,
            location: locationName.trim(),
            musicName: postType === "reel" ? musicName.trim() : "",
            uploadDisambiguator,
            thumbnailFile: index === 0 && (thumbnailRef.current?.file || coverRef.current?.file)
              ? thumbnailRef.current?.file || coverRef.current?.file
              : await createVideoThumbnail(file),
          }, activeUploadController.current.signal, (metrics) => {
            const percent = Math.round(((index + metrics.percent / 100) / publishFiles.length) * 100);
            setProgress(percent);
            const remainingBytes = Math.max(0, metrics.totalBytes - metrics.uploadedBytes);
            setUploadMetrics({ ...metrics, percent, fileIndex: index + 1, fileCount: publishFiles.length, remainingSeconds: metrics.speedBytesPerSecond > 0 ? remainingBytes / metrics.speedBytesPerSecond : null });
          }, () => pauseRequested.current);
          activeVideoUpload.current = null;
          if (!savedPost?._id) throw new Error(`The server did not return the saved ${typeLabel} ${index + 1}.`);
          savedPosts.push(savedPost);
          addSavedPostToFeed(savedPost);
        }
      } else {
        const imagePublishFingerprint = JSON.stringify({
          files: selectedItems.map(({ file, uploadId }, index) => ({
            id: uploadId,
            name: file.name,
            size: file.size,
            lastModified: file.lastModified,
            edit: imageEdits[index] || null,
          })),
          caption: caption.trim(),
          location: locationName.trim(),
          audience,
          cover: coverRef.current?.file ? {
            name: coverRef.current.file.name,
            size: coverRef.current.file.size,
            lastModified: coverRef.current.file.lastModified,
          } : null,
        });
        const requestId = imagePublishRequestKey(user?.id, imagePublishFingerprint);
        const response = await api.post("/posts", formData, {
          headers: { "Content-Type": undefined, "Idempotency-Key": requestId },
          signal: activeUploadController.current.signal,
          onUploadProgress: (event) => {
            if (event.total) {
              const percent = Math.min(95, Math.round((event.loaded / event.total) * 95));
              setProgress(percent);
              setUploadMetrics({ uploadedBytes: event.loaded, totalBytes: event.total, percent, phase: "uploading", speedBytesPerSecond: 0, remainingSeconds: null });
            }
          },
        });
        savedPosts = [response.data?.data];
        clearImagePublishRequestKey(user?.id, requestId);
      }
      if (!savedPosts[0]?._id) throw new Error("The server did not return the saved post.");
      if (!isVideoBatch) addSavedPostToFeed(savedPosts[0]);
      setProgress(100);
      setUploadStatus("complete");
      setSuccess(`${savedPosts.length > 1 ? `${savedPosts.length} separate ` : ""}${postType === "reel" ? "reel" : postType === "video" ? "video" : "post"}${savedPosts.length > 1 ? "s" : ""} published successfully.`);
      try {
        localStorage.removeItem(currentDraftKey);
      } catch {
        setError("Your post was published, but its saved draft could not be removed from this browser.");
      }
      clearFiles();
      setVideoTitle("");
      setCaption("");
      setMusicName("");
      setVisibility("public");
      setAudience("public");
      setTaggedPeople([]);
      setPeopleSearch("");
      setPreviewMuted(false);
      setPreviewHasAudio(null);
      setLocationName("");
    } catch (publishError) {
      if (publishError.code === "UPLOAD_PAUSED" && pauseRequested.current) {
        setUploadStatus("paused");
        setSuccess("Upload paused. Your completed parts and form details are saved. Resume when ready.");
      } else if (publishError.name === "AbortError" || cancelRequested.current) {
        const active = activeVideoUpload.current;
        let savedCloudinaryResult = false;
        if (cancelRequested.current && active?.isCloudinaryUpload && user?.id) {
          const key = uploadStorageKey(user.id, active.file, true, active.uploadDisambiguator);
          savedCloudinaryResult = localStorage.getItem(`${key}_uploaded`) === "1";
          const uploadId = localStorage.getItem(key);
          if (uploadId && !savedCloudinaryResult) {
            await api.delete(`/uploads/cloudinary/${encodeURIComponent(uploadId)}/abort`).catch(() => {});
            localStorage.removeItem(key);
            localStorage.removeItem(`${key}_request`);
          }
        }
        if (savedCloudinaryResult) {
          setUploadStatus("paused");
          setSuccess("The video upload is complete, but publication confirmation was interrupted. Resume to publish without uploading the video again.");
        } else {
          setUploadStatus("cancelled");
          setSuccess("Upload cancelled. Your selected files are still available.");
        }
      } else {
        setUploadStatus("failed");
        const diagnostic = publishError.response?.data?.diagnostic;
        const details = diagnostic ? [
          diagnostic.operation && `Operation: ${diagnostic.operation}`,
          diagnostic.providerErrorCode && `R2 code: ${diagnostic.providerErrorCode}`,
          diagnostic.httpStatus && `HTTP ${diagnostic.httpStatus}`,
          diagnostic.requestId && `Request ID: ${diagnostic.requestId}`,
          diagnostic.uploadSessionState && `Upload state: ${diagnostic.uploadSessionState}`,
        ].filter(Boolean).join(" ? ") : "";
        setError([publishError.message || "Publishing failed. Please try again.", details].filter(Boolean).join(" ? "));
      }
    } finally {
      setLoading(false);
      activeReaders.current = [];
      activeUploadController.current = null;
      cancelRequested.current = false;
      pauseRequested.current = false;
    }
  }

  const options = [
    { id: "post", label: "Post", icon: ImagePlus },
    { id: "video", label: "Video", icon: Video },
    { id: "reel", label: "Reel", icon: Clapperboard },
  ];

  const totalFileSize = selectedFiles.reduce((total, item) => total + item.file.size, 0);
  const selectedTaggablePeople = taggablePeople.filter((person) => taggedPeople.includes(person.id));
  const matchingTaggablePeople = taggablePeople
    .filter((person) => !taggedPeople.includes(person.id))
    .filter((person) => {
      const query = peopleSearch.trim().toLowerCase();
      return !query
        || person.name.toLowerCase().includes(query)
        || person.username.toLowerCase().includes(query);
    })
    .slice(0, 6);

  return (
    <div className="page-section narrow-section">
      <p className="eyebrow">CREATE AND SHARE</p>
      <h1>Create on Likeup</h1>
      <p className="muted">Share photos, videos and reels with your community.</p>
      {limitsError && (
        <div className="auth-message auth-error" role="alert">
          <span>{limitsError}</span>
          <button type="button" className="secondary-button" onClick={() => {
            api.get("/uploads/limits")
              .then(({ data }) => { setUploadLimits(data.limits); setLimitsError(""); })
              .catch((loadError) => setLimitsError(loadError.message || "Upload limits could not be loaded."));
          }}>Retry limits</button>
        </div>
      )}

      <div className="create-type-grid">
        {options.map((item) => {
          const Icon = item.icon;
          return (
            <button
              type="button"
              key={item.id}
              className={postType === item.id ? "create-type active" : "create-type"}
              onClick={() => changeType(item.id)}
              disabled={loading}
            >
              <Icon size={25} />
              <strong>{item.label}</strong>
            </button>
          );
        })}
      </div>

      <form className="card create-form" onSubmit={handlePublish}>
        <h2 className="create-form-title">
          {postType === "post" ? "Create a Post" : postType === "video" ? "Upload a Video" : "Create a Reel"}
        </h2>

        {postType !== "post" && (
          <>
            <label className="field-label" htmlFor="video-title">
              {postType === "reel" ? "Reel Title (optional)" : "Video Title"}
            </label>
            <input
              id="video-title"
              className="create-text-input"
              value={videoTitle}
              onChange={(event) => setVideoTitle(event.target.value)}
              placeholder={postType === "reel" ? "Add a title for your reel" : "Add a title for your video"}
              maxLength={120}
              required={postType === "video"}
            />
          </>
        )}

        {(postType === "post" || selectedFiles.length === 0) && (
          <label
            className={`upload-drop${isDragging ? " is-dragging" : ""}`}
            onDragOver={(event) => { event.preventDefault(); setIsDragging(true); }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={handleFileDrop}
          >
            <UploadCloud size={45} />
            <h3>
              {postType === "post" ? "Choose Photos" : postType === "video" ? "Choose Videos" : "Choose Reel Videos"}
            </h3>
            <p>
              {postType === "post"
                ? "Select multiple images from your gallery"
                : postType === "reel"
                  ? `Portrait, landscape and square videos are supported · Up to ${MAX_VIDEO_UPLOADS} separate uploads`
                  : `Select up to ${MAX_VIDEO_UPLOADS} videos; each publishes as its own post`}
            </p>
            <span>
              {postType === "post"
                ? `JPG, PNG, WEBP or GIF · Up to ${MAX_IMAGES} images · ${uploadLimits ? formatSize(uploadLimits.maxPostMediaSizeBytes) : "Checking size limit…"} total`
                : `MP4, MOV, M4V, WEBM, MKV, AVI, 3GP, MPEG ? Maximum supported video size: ${uploadLimits ? formatSize(postType === "reel" ? uploadLimits.maxReelSizeBytes : uploadLimits.maxVideoSizeBytes) : "Checking?"}` }
            </span>
            <input
              type="file"
              accept={postType === "post" ? IMAGE_TYPES.join(",") : `${VIDEO_TYPES.join(",")},${VIDEO_EXTENSIONS.map((extension) => `.${extension}`).join(",")}`}
              multiple
              onChange={handleFile}
              hidden
              disabled={loading}
            />
          </label>
        )}

        {selectedFiles.length > 0 && (
          <>
            <div className="create-media-grid">
              {selectedFiles.map(({ file, preview }, index) => (
                <div className="create-media-preview" key={preview}>
                  {file.type.startsWith("video/") ? (
                    <video
                      ref={previewVideoRef}
                      src={preview}
                      controls
                      playsInline
                      muted={previewMuted}
                      preload="metadata"
                      onLoadedMetadata={(event) => {
                        const player = event.currentTarget;
                        setPreviewVideoMetadata({
                          duration: Number.isFinite(player.duration) ? player.duration : 0,
                          width: player.videoWidth || 0,
                          height: player.videoHeight || 0,
                        });
                        const detected = detectAudioTrackPresence(event.currentTarget);
                        if (detected !== null) setPreviewHasAudio(detected);
                      }}
                      onVolumeChange={(event) => {
                        setPreviewMuted(event.currentTarget.muted);
                        setPreviewVolume(event.currentTarget.volume);
                      }}
                    />
                  ) : (
                    <img
                      src={preview}
                      alt={`Selected image ${index + 1}`}
                      style={{
                        filter: IMAGE_FILTERS.find((item) => item.id === imageEdits[index]?.filter)?.css || "none",
                        objectFit: imageEdits[index]?.cropEnabled ? "cover" : "contain",
                        objectPosition: `${imageEdits[index]?.positionX ?? 50}% ${imageEdits[index]?.positionY ?? 50}%`,
                        transform: `scale(${imageEdits[index]?.cropEnabled ? imageEdits[index]?.zoom || 1 : 1})`,
                      }}
                    />
                  )}
                  {!loading && (
                    <button
                      type="button"
                      className="remove-preview"
                      onClick={() => removeFile(preview)}
                      aria-label={`Remove ${file.name}`}
                    >
                      <X size={18} />
                    </button>
                  )}
                  <small>
                    {file.name} · {(file.size / (1024 * 1024)).toFixed(2)} MB
                    {file.type.startsWith("video/") && previewVideoMetadata && (
                      <> · {formatMediaDuration(previewVideoMetadata.duration)}{previewVideoMetadata.width && previewVideoMetadata.height ? ` · ${previewVideoMetadata.width}×${previewVideoMetadata.height}` : ""}</>
                    )}
                  </small>
                </div>
              ))}
            </div>
            <p className="muted">
              {selectedFiles.length} file{selectedFiles.length === 1 ? "" : "s"} · {(totalFileSize / (1024 * 1024)).toFixed(2)} MB
            </p>
          </>
        )}

        {postType === "post" && selectedFiles.length > 0 && (
          <section className="create-image-editor" aria-label="Image crop and filters">
            <label className="field-label" htmlFor="edit-image">
              <Crop size={17} /> Edit selected image
            </label>
            <select
              id="edit-image"
              className="category-select"
              value={activeImageIndex}
              onChange={(event) => setActiveImageIndex(Number(event.target.value))}
            >
              {selectedFiles.map((item, index) => (
                <option key={item.preview} value={index}>{`Image ${index + 1}: ${item.file.name}`}</option>
              ))}
            </select>
            {selectedFiles[activeImageIndex]?.file.type === "image/gif" ? (
              <p className="muted">Animated GIFs stay original so their animation is preserved.</p>
            ) : (
              <>
                <label className="create-toggle">
                  <input
                    type="checkbox"
                    checked={Boolean(imageEdits[activeImageIndex]?.cropEnabled)}
                    onChange={(event) => updateImageEdit(activeImageIndex, { cropEnabled: event.target.checked })}
                    disabled={loading}
                  />
                  <span>Enable square crop</span>
                </label>
                {imageEdits[activeImageIndex]?.cropEnabled && (
                  <>
                    <label className="create-range-label">
                      Zoom <span>{Number(imageEdits[activeImageIndex]?.zoom || 1).toFixed(1)}×</span>
                      <input
                        type="range"
                        min="1"
                        max="3"
                        step="0.1"
                        value={imageEdits[activeImageIndex]?.zoom || 1}
                        onChange={(event) => updateImageEdit(activeImageIndex, { zoom: Number(event.target.value) })}
                        disabled={loading}
                      />
                    </label>
                    <label className="create-range-label">
                      Horizontal position
                      <input
                        type="range"
                        min="0"
                        max="100"
                        value={imageEdits[activeImageIndex]?.positionX ?? 50}
                        onChange={(event) => updateImageEdit(activeImageIndex, { positionX: Number(event.target.value) })}
                        disabled={loading}
                      />
                    </label>
                    <label className="create-range-label">
                      Vertical position
                      <input
                        type="range"
                        min="0"
                        max="100"
                        value={imageEdits[activeImageIndex]?.positionY ?? 50}
                        onChange={(event) => updateImageEdit(activeImageIndex, { positionY: Number(event.target.value) })}
                        disabled={loading}
                      />
                    </label>
                  </>
                )}
                <label className="field-label" htmlFor="image-filter">Image filter</label>
                <select
                  id="image-filter"
                  className="category-select"
                  value={imageEdits[activeImageIndex]?.filter || "none"}
                  onChange={(event) => updateImageEdit(activeImageIndex, { filter: event.target.value })}
                  disabled={loading}
                >
                  {IMAGE_FILTERS.map((filter) => <option key={filter.id} value={filter.id}>{filter.label}</option>)}
                </select>
              </>
            )}
          </section>
        )}

        {postType === "video" && selectedFiles.length > 0 && (
          <div className="video-thumbnail-field">
            <label className="field-label" htmlFor="video-thumbnail">Video Thumbnail (optional, max 2 MB)</label>
            <input
              id="video-thumbnail"
              type="file"
              accept={THUMBNAIL_TYPES.join(",")}
              onChange={(event) => handleImageSelection(event, "thumbnail")}
              disabled={loading}
            />
            {thumbnail && (
              <div className="thumbnail-preview">
                <img src={thumbnail.preview} alt="Video thumbnail preview" />
                <button type="button" className="secondary-button" onClick={() => removeImage("thumbnail")}>
                  <X size={15} /> Remove thumbnail
                </button>
              </div>
            )}
          </div>
        )}

        {postType !== "post" && selectedFiles.some(({ file }) => file.type.startsWith("video/")) && (
          <>
            <section className="create-audio-controls" aria-label="Video preview audio controls">
              <span className="field-label">Video preview audio</span>
              <button type="button" className="secondary-button" onClick={togglePreviewMute} disabled={loading || previewHasAudio === false}>
                {previewMuted || previewHasAudio === false ? <VolumeX size={17} /> : <Volume2 size={17} />}
                {previewHasAudio === false ? "No audio track" : previewMuted ? "Unmute preview" : "Mute preview"}
              </button>
              <label className="create-range-label">
                Volume <span>{Math.round((previewMuted ? 0 : previewVolume) * 100)}%</span>
                <input
                  type="range"
                  min="0"
                  max="1"
                  step="0.05"
                  value={previewMuted ? 0 : previewVolume}
                  onChange={changePreviewVolume}
                  aria-label="Video preview volume"
                  disabled={loading || previewHasAudio === false}
                />
              </label>
              {previewHasAudio === false && <span className="muted" role="status">This video does not contain an audio track.</span>}
            </section>
            <div className="video-thumbnail-field">
              <label className="field-label" htmlFor="reel-cover">Reel Cover Image (optional, max 2 MB)</label>
              <input
                id="reel-cover"
                type="file"
                accept={THUMBNAIL_TYPES.join(",")}
                onChange={(event) => handleImageSelection(event, "cover")}
                disabled={loading}
              />
              {cover && (
                <div className="thumbnail-preview">
                  <img src={cover.preview} alt="Reel cover image preview" />
                  <button type="button" className="secondary-button" onClick={() => removeImage("cover")}>
                    <X size={15} /> Remove cover
                  </button>
                </div>
              )}
            </div>
            <label className="field-label" htmlFor="reel-music">Choose or enter music information (optional)</label>
            <input
              id="reel-music"
              className="create-text-input"
              value={musicName}
              onChange={(event) => setMusicName(event.target.value)}
              placeholder="Song title or original audio"
              list="reel-music-options"
              maxLength={120}
              disabled={loading}
            />
            <datalist id="reel-music-options">
              <option value="Original audio" />
              <option value="Chill lo-fi" />
              <option value="Acoustic guitar" />
              <option value="Ambient beat" />
              <option value="Upbeat pop" />
            </datalist>
          </>
        )}

        <label className="field-label" htmlFor="post-description">
          {postType === "post" ? "Caption / Description" : postType === "reel" ? "Reel Caption" : "Video Description"}
        </label>
        <textarea
          id="post-description"
          rows={4}
          maxLength={2000}
          value={caption}
          onChange={(event) => setCaption(event.target.value)}
          placeholder="What's on your mind?"
        />
        <p className="muted">{caption.length}/2000</p>
        <div className="create-hashtag-suggestions">
          <span><Hash size={15} /> Suggestions</span>
          {["#Likeup", "#Community", "#DailyMoments", "#Creator", "#GoodVibes"].map((tag) => (
            <button type="button" key={tag} onClick={() => addHashtag(tag)} disabled={loading}>{tag}</button>
          ))}
        </div>

        {postType === "post" && (
          <>
            <label className="field-label" htmlFor="post-audience">
              <Users size={16} /> Audience
            </label>
            <select
              id="post-audience"
              className="category-select"
              value={audience}
              onChange={(event) => setAudience(event.target.value)}
              disabled={loading}
            >
              <option value="public">Public — anyone can see this post</option>
              <option value="followers">Followers — only people who follow you</option>
              <option value="private">Only me — visible only on your account</option>
            </select>
            <p className="muted">Audience controls are applied to posts in the Likeup browser demo.</p>

            <section className="create-tag-people" aria-label="Tag people">
              <label className="field-label" htmlFor="tag-people-search">
                <UserPlus size={16} /> Tag people
              </label>
              <input
                id="tag-people-search"
                className="create-text-input"
                value={peopleSearch}
                onChange={(event) => setPeopleSearch(event.target.value)}
                placeholder="Search Likeup accounts by name or username"
                autoComplete="off"
                disabled={loading}
              />
              {taggablePeopleState.error ? (
                <p className="auth-message auth-error" role="alert">{taggablePeopleState.error}</p>
              ) : taggablePeople.length === 0 ? (
                <p className="muted">No other registered accounts are available to tag in this browser.</p>
              ) : (
                <div className="create-tag-people-results">
                  {matchingTaggablePeople.map((person) => (
                    <button
                      type="button"
                      key={person.id}
                      onClick={() => toggleTaggedPerson(person.id)}
                      disabled={loading}
                    >
                      {person.profilePhoto
                        ? <img src={person.profilePhoto} alt="" />
                        : <span className="create-tag-avatar">{person.name.charAt(0).toUpperCase()}</span>}
                      <span>
                        <strong>{person.name}</strong>
                        <small>{person.username ? `@${person.username}` : "Likeup user"}</small>
                      </span>
                      <UserPlus size={16} />
                    </button>
                  ))}
                  {matchingTaggablePeople.length === 0 && (
                    <p className="muted">No matching accounts to tag.</p>
                  )}
                </div>
              )}
              {selectedTaggablePeople.length > 0 && (
                <div className="create-tag-people-selected" aria-label="Tagged people">
                  {selectedTaggablePeople.map((person) => (
                    <span key={person.id}>
                      {person.username ? `@${person.username}` : person.name}
                      <button
                        type="button"
                        onClick={() => toggleTaggedPerson(person.id)}
                        aria-label={`Remove ${person.name}`}
                        disabled={loading}
                      >
                        <X size={13} />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </section>
          </>
        )}

        <label className="field-label" htmlFor="post-location"><MapPin size={16} /> Location (optional)</label>
        <div className="create-location-field">
          <input
            id="post-location"
            className="create-text-input"
            value={locationName}
            onChange={(event) => setLocationName(event.target.value)}
            placeholder="Add a place or city"
            list="create-location-options"
            maxLength={120}
            disabled={loading}
          />
          <datalist id="create-location-options">
            <option value="New York" />
            <option value="London" />
            <option value="Mumbai" />
            <option value="Delhi" />
            <option value="Tokyo" />
          </datalist>
          <button type="button" className="secondary-button" onClick={useCurrentLocation} disabled={loading || locating}>
            <LocateFixed size={16} /> {locating ? "Locating…" : "Use my location"}
          </button>
        </div>

        {postType !== "post" && (
          <>
            <label className="field-label" htmlFor="post-category">Select Category</label>
            <select
              id="post-category"
              className="category-select"
              value={category}
              onChange={(event) => setCategory(event.target.value)}
              disabled={loading}
            >
              <option>Entertainment</option>
              <option>Education</option>
              <option>Technology</option>
              <option>Gaming</option>
              <option>Music</option>
              <option>Sports</option>
              <option>News</option>
            </select>
            <label className="field-label" htmlFor="post-visibility">Video Visibility</label>
            <select
              id="post-visibility"
              className="category-select"
              value={visibility}
              onChange={(event) => setVisibility(event.target.value)}
              disabled={loading}
            >
              <option value="public">Public — shown in discovery</option>
              <option value="private">Private — only visible to you</option>
            </select>
            <p className="muted">Private videos and reels are hidden from other users.</p>
          </>
        )}

        {error && (
          <div className="auth-message auth-error" role="alert">
            {error}
          </div>
        )}
        {success && (
          <div className="auth-message" role="status" style={{ background: "#eafaf3", color: "#15966e" }}>
            {success}
            {progress === 100 && (
              <button type="button" className="secondary-button" onClick={() => navigate("/")}>
                View Feed
              </button>
            )}
          </div>
        )}

        {loading && (
          <div className="create-upload-progress" role="status" aria-live="polite">
            <div className="create-upload-progress-copy">
              <span>{uploadMetrics?.phase === "verifying" ? "Verifying stored video?" : uploadMetrics?.phase === "publishing" ? "Publishing to your feed?" : uploadMetrics?.phase === "retrying" ? `Retrying part ${uploadMetrics.partNumber || ""}?` : `Uploading ${selectedFiles[0]?.file.name || postType}?`}</span>
              <strong>{progress}%</strong>
            </div>
            <progress value={progress} max="100" aria-label="Upload progress" />
            {uploadMetrics && (
              <div className="create-upload-metrics">
                <span>{formatSize(uploadMetrics.uploadedBytes)} / {formatSize(uploadMetrics.totalBytes)}</span>
                {uploadMetrics.phase === "uploading" && uploadMetrics.partNumber && <span>Part {uploadMetrics.partNumber} / {uploadMetrics.totalParts} ? retry {uploadMetrics.retryCount || 0}</span>}
                {uploadMetrics.phase === "uploading" && <span>{formatSize(uploadMetrics.speedBytesPerSecond)}/s · {formatRemaining(uploadMetrics.remainingSeconds)}</span>}
              </div>
            )}
          </div>
        )}

        <div className="form-footer create-form-actions">
          <button type="button" className="secondary-button" onClick={saveDraft} disabled={loading}>
            <Save size={17} /> Save Draft
          </button>
          <button type="button" className="secondary-button" onClick={() => setShowPreview(true)} disabled={loading}>
            <Eye size={17} /> Preview Draft
          </button>
          {loading ? (
            <>
              {postType !== "post" && <button type="button" className="secondary-button" onClick={pauseUpload}><span aria-hidden="true">Ⅱ</span> Pause</button>}
              <button type="button" className="secondary-button" onClick={cancelUpload}><X size={17} /> Cancel Upload</button>
            </>
          ) : (
            <>
              {uploadStatus === "paused" && <button type="button" className="secondary-button" onClick={cancelPausedUpload}>Discard saved upload</button>}
              <button type="submit" className="primary-button publish-create-button" disabled={!uploadLimits}>
                {uploadStatus === "paused" ? "Resume upload" : uploadStatus === "failed" ? "Retry upload" : postType === "post" ? "Publish Post" : postType === "video" ? "Publish Video" : "Publish Reel"}
              </button>
            </>
          )}
        </div>
      </form>

      {showPreview && (
        <div className="create-preview-backdrop" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setShowPreview(false);
        }}>
          <section className="create-preview-modal" role="dialog" aria-modal="true" aria-labelledby="create-preview-title">
            <header>
              <div>
                <p className="eyebrow">DRAFT PREVIEW</p>
                <h2 id="create-preview-title">
                  {postType === "post" ? "Post" : postType === "video" ? "Video" : "Reel"} preview
                </h2>
              </div>
              <button type="button" className="secondary-button" onClick={() => setShowPreview(false)} aria-label="Close preview">
                <X size={18} />
              </button>
            </header>
            {selectedFiles.length > 0 && (
              <div className={`create-preview-media${postType === "reel" ? " reel" : ""}`}>
                {postType === "post" ? (
                  selectedFiles.map((item, index) => (
                    <img
                      key={item.preview}
                      src={item.preview}
                      alt={`Preview ${index + 1}`}
                      style={{
                        filter: IMAGE_FILTERS.find((filter) => filter.id === imageEdits[index]?.filter)?.css || "none",
                        objectFit: imageEdits[index]?.cropEnabled ? "cover" : "contain",
                        objectPosition: `${imageEdits[index]?.positionX ?? 50}% ${imageEdits[index]?.positionY ?? 50}%`,
                        transform: `scale(${imageEdits[index]?.cropEnabled ? imageEdits[index]?.zoom || 1 : 1})`,
                      }}
                    />
                  ))
                ) : (
                  <>
                    <video src={selectedFiles[0].preview} controls playsInline />
                    {postType === "reel" && cover && <img className="create-preview-cover" src={cover.preview} alt="Reel cover" />}
                    {postType === "video" && thumbnail && <img className="create-preview-cover" src={thumbnail.preview} alt="Video thumbnail" />}
                  </>
                )}
              </div>
            )}
            <div className="create-preview-details">
              <strong>{videoTitle || user?.name || "Your post"}</strong>
              {locationName && <span><MapPin size={14} /> {locationName}</span>}
              {caption ? <p>{caption}</p> : <p className="muted">No caption added.</p>}
              {postType !== "post" && <small>{category}{postType === "reel" && musicName ? ` · ${musicName}` : ""}</small>}
              {postType !== "post" && <small>Visibility: {visibility}</small>}
              {postType === "post" && <small>Audience: {audience}</small>}
              {postType === "post" && selectedTaggablePeople.length > 0 && (
                <small>With {selectedTaggablePeople.map((person) => (
                  person.username ? `@${person.username}` : person.name
                )).join(", ")}</small>
              )}
            </div>
            <button type="button" className="primary-button" onClick={() => setShowPreview(false)}>
              Continue editing
            </button>
          </section>
        </div>
      )}

      <p className="notice">
        {uploadLimits
          ? `Videos and reels upload directly to ${uploadLimits.provider} in resumable ${formatSize(uploadLimits.chunkSizeBytes)} parts. Maximum supported video size: ${formatSize(uploadLimits.maxVideoSizeBytes)}. Reel maximum: ${formatSize(uploadLimits.maxReelSizeBytes)}. Photo posts allow ${formatSize(uploadLimits.maxImageSizeBytes)} per image and ${formatSize(uploadLimits.maxPostMediaSizeBytes)} total. Browser draft media remains limited to 2 MB.`
          : "Loading the server-supported upload sizes…"}
      </p>
    </div>
  );
}

export default Create;
