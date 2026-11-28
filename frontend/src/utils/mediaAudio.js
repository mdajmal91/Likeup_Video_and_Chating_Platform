const MEDIA_SOUND_KEY = "likeup_sound";
const LEGACY_MEDIA_MUTED_KEY = "likeup_media_muted";

export function getPreferredMediaMuted(fallback = false) {
  try {
    const preference = localStorage.getItem(MEDIA_SOUND_KEY);
    if (preference !== null) return preference !== "on";
    const legacy = localStorage.getItem(LEGACY_MEDIA_MUTED_KEY);
    return legacy === null ? fallback : legacy === "true";
  } catch {
    return fallback;
  }
}

export function savePreferredMediaMuted(muted) {
  try { localStorage.setItem(MEDIA_SOUND_KEY, muted ? "off" : "on"); } catch { /* optional preference */ }
}

export function detectAudioTrackPresence(video) {
  if (!video) return null;
  if (typeof video.mozHasAudio === "boolean") return video.mozHasAudio;
  if (video.audioTracks && typeof video.audioTracks.length === "number") return video.audioTracks.length > 0;
  return null;
}

export function pauseOtherVideos(activeVideo) {
  if (typeof document === "undefined") return;
  document.querySelectorAll("video").forEach((video) => {
    if (video !== activeVideo && !video.paused) video.pause();
  });
}
