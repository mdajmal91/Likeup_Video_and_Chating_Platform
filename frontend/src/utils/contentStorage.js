import { resolveMediaUrl } from "./media";

export const CONTENT_STORAGE_KEY = "likeup_posts_feed_v1";

function normalizeType(value, mediaType) {
  if (value === "video" || value === "reel" || value === "post") return value;
  return mediaType === "video" ? "video" : "post";
}

function toIsoTimestamp(value) {
  const date = value === undefined || value === null
    ? new Date()
    : new Date(value);
  return Number.isNaN(date.getTime()) ? new Date().toISOString() : date.toISOString();
}

function toStoredContent(content) {
  const canonicalContent = { ...content };
  delete canonicalContent.postType;
  delete canonicalContent.mediaType;
  delete canonicalContent.mediaUrl;
  delete canonicalContent.mediaUrls;
  delete canonicalContent.likedBy;
  return canonicalContent;
}

function normalizeMedia(source) {
  const rawMedia = Array.isArray(source.media) && source.media.length
    ? source.media
    : Array.isArray(source.mediaUrls) && source.mediaUrls.length
      ? source.mediaUrls.map((url) => ({ type: "image", url }))
      : source.mediaUrl
        ? [{ type: source.mediaType || "video", url: source.mediaUrl }]
        : [];

  return rawMedia
    .map((item) => {
      if (typeof item === "string") {
        return { type: source.mediaType || "image", url: resolveMediaUrl(item) };
      }
      if (!item || typeof item !== "object") return null;
      const url = item.url || item.src || item.mediaUrl || "";
      if (!url) return null;
      return {
        ...item,
        type: item.type || item.resourceType || source.mediaType || "image",
        url: resolveMediaUrl(url),
        thumbnailUrl: item.thumbnailUrl ? resolveMediaUrl(item.thumbnailUrl) : "",
      };
    })
    .filter(Boolean);
}

export function normalizeContent(content) {
  if (!content || typeof content !== "object") {
    throw new Error("Content data must be an object.");
  }

  const type = normalizeType(content.type || content.postType, content.mediaType);
  const media = normalizeMedia(content);
  const mediaType = content.mediaType
    || media[0]?.type
    || "text";
  const likes = Array.isArray(content.likedBy)
    ? content.likedBy
    : Array.isArray(content.likes)
      ? content.likes
      : [];
  const legacyLikeCount = Number.isFinite(content.legacyLikeCount)
    ? content.legacyLikeCount
    : typeof content.likes === "number"
      ? Math.max(0, content.likes)
      : 0;
  const userId = content.userId || content.authorId || "";
  const id = content.id;
  if (id === undefined || id === null || String(id).trim() === "") {
    throw new Error("Every content item must have a unique ID.");
  }

  const mediaUrls = media
    .filter((item) => item.type === "image")
    .map((item) => item.url);
  const mediaUrl = media[0]?.url || content.mediaUrl || "";
  const thumbnailUrl = content.thumbnailUrl
    || media.find((item) => item.thumbnailUrl)?.thumbnailUrl
    || "";
  const audience = ["public", "followers", "private"].includes(content.audience)
    ? content.audience
    : content.visibility === "private" ? "private" : "public";
  const taggedPeople = Array.isArray(content.taggedPeople)
    ? content.taggedPeople
      .filter((person) => person && typeof person === "object" && person.id)
      .map((person) => ({
        id: String(person.id),
        name: typeof person.name === "string" ? person.name : "Likeup User",
        username: typeof person.username === "string" ? person.username : "",
        profilePhoto: typeof person.profilePhoto === "string" ? resolveMediaUrl(person.profilePhoto) : "",
      }))
    : [];

  return {
    ...content,
    authorPhoto: content.authorPhoto ? resolveMediaUrl(content.authorPhoto) : "",
    id: String(id),
    userId,
    authorId: content.authorId || userId,
    type,
    postType: type,
    visibility: ["public", "followers", "private"].includes(content.visibility)
      ? content.visibility
      : "public",
    audience,
    taggedPeople,
    caption: typeof content.caption === "string" ? content.caption : "",
    media,
    mediaType,
    mediaUrl,
    mediaUrls,
    thumbnailUrl: thumbnailUrl ? resolveMediaUrl(thumbnailUrl) : "",
    likes,
    likedBy: likes,
    legacyLikeCount,
    comments: Array.isArray(content.comments) ? content.comments : [],
    savedBy: Array.isArray(content.savedBy) ? content.savedBy : [],
    createdAt: toIsoTimestamp(
      content.createdAt !== undefined && content.createdAt !== null
        ? content.createdAt
        : content.time
    ),
  };
}

function readStoredContent() {
  let serialized;
  try {
    serialized = localStorage.getItem(CONTENT_STORAGE_KEY);
  } catch {
    throw new Error("Your browser could not access saved content. Enable site storage and try again.");
  }

  if (!serialized) return [];
  let parsed;
  try {
    parsed = JSON.parse(serialized);
  } catch {
    throw new Error("Saved content could not be read. Clear this site's saved content or restore a valid backup.");
  }
  if (!Array.isArray(parsed)) {
    throw new Error("Saved content is not a valid list. Clear this site's saved content or restore a valid backup.");
  }
  return parsed;
}

export function loadSharedContent() {
  const normalized = readStoredContent().map(normalizeContent);
  const serialized = JSON.stringify(normalized.map(toStoredContent));
  try {
    if (localStorage.getItem(CONTENT_STORAGE_KEY) !== serialized) {
      localStorage.setItem(CONTENT_STORAGE_KEY, serialized);
    }
  } catch {
    throw new Error("Saved content could not be updated. Check browser storage and try again.");
  }
  return normalized;
}

export function saveSharedContent(contentItems) {
  if (!Array.isArray(contentItems)) {
    throw new Error("Shared content must be saved as a list.");
  }
  const normalized = contentItems.map(normalizeContent);
  try {
    localStorage.setItem(
      CONTENT_STORAGE_KEY,
      JSON.stringify(normalized.map(toStoredContent))
    );
  } catch {
    throw new Error(
      "Content could not be saved. Browser storage may be full; remove large media or old content and try again."
    );
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event("likeup-content-change"));
  }
  return normalized;
}

export function mergeContentUpdate(content, updates) {
  const merged = { ...content, ...updates };
  if (Array.isArray(updates.likes)) {
    merged.likedBy = updates.likes;
  } else if (Array.isArray(updates.likedBy)) {
    merged.likes = updates.likedBy;
  }
  return normalizeContent(merged);
}
