import { API_ORIGIN } from "./api";
export { detectAudioTrackPresence, getPreferredMediaMuted, pauseOtherVideos, savePreferredMediaMuted } from "./mediaAudio";

function parsedUrl(value) {
  try { return new URL(value); } catch { return null; }
}

export function resolveMediaUrl(value) {
  if (typeof value !== "string" || !value.trim()) return "";
  const normalized = value.trim().replace(/\\/g, "/");
  const currentOrigin = parsedUrl(API_ORIGIN);
  const localUrl = parsedUrl(normalized);
  if (localUrl && ["localhost", "127.0.0.1"].includes(localUrl.hostname)) {
    localUrl.port = currentOrigin?.port || "5001";
    localUrl.protocol = currentOrigin?.protocol || "http:";
    localUrl.hostname = currentOrigin?.hostname || "localhost";
    return localUrl.toString();
  }
  if (localUrl) return localUrl.toString();
  return new URL(normalized.replace(/^\/+/, "/"), `${API_ORIGIN}/`).toString();
}

export function getPlayableVideoUrl(value) {
  const url = parsedUrl(resolveMediaUrl(value));
  if (!url || url.hostname !== "res.cloudinary.com") return value || "";
  const marker = "/video/upload/";
  const index = url.pathname.indexOf(marker);
  if (index < 0) return value;
  const tail = url.pathname.slice(index + marker.length);
  if (/\bvc_h264\b/.test(tail)) return url.toString();
  url.pathname = `${url.pathname.slice(0, index + marker.length)}vc_h264:high,ac_aac:128000,f_mp4/${tail}`;
  return url.toString();
}

export function withMediaRetry(value, attempt) {
  const url = parsedUrl(value);
  if (!url || !attempt || url.searchParams.has("X-Amz-Signature")) return value;
  url.searchParams.set("retry", String(attempt));
  return url.toString();
}

export function getVideoPosterUrl(source, explicitPoster = "") {
  if (explicitPoster) return resolveMediaUrl(explicitPoster);
  const url = parsedUrl(resolveMediaUrl(source));
  if (!url || url.hostname !== "res.cloudinary.com") return "";
  const marker = "/video/upload/";
  const index = url.pathname.indexOf(marker);
  if (index < 0) return "";
  url.pathname = `${url.pathname.slice(0, index + marker.length)}so_0/${url.pathname.slice(index + marker.length)}`
    .replace(/\.(mp4|mov|webm|m4v)$/i, ".jpg");
  return url.toString();
}

export function describeVideoError(mediaError) {
  switch (mediaError?.code) {
    case 1: return "Playback was interrupted. Select retry to load the video again.";
    case 2: return "The video could not be downloaded. Check your connection and retry.";
    case 3: return "This video could not be decoded. Re-upload it as MP4 with H.264 video and AAC audio.";
    case 4: return "This video format or source is not supported.";
    default: return "The video could not be played. Check that the media URL is still available, then retry.";
  }
}

export function safeMediaUrl(value) {
  const url = parsedUrl(value);
  if (!url) return String(value || "");
  url.search = "";
  return url.toString();
}

export function logVideoDiagnostics(label, eventName, video, details = {}) {
  if (!import.meta.env.DEV || !video) return;
  console.debug(`[LikeUp video] ${label} ${eventName}`, {
    currentSrc: safeMediaUrl(video.currentSrc),
    src: safeMediaUrl(video.src),
    muted: video.muted,
    volume: video.volume,
    paused: video.paused,
    readyState: video.readyState,
    networkState: video.networkState,
    error: video.error ? { code: video.error.code, message: video.error.message || "" } : null,
    ...details,
  });
}
