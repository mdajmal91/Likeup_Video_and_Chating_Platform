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

const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"];
const VIDEO_TYPES = ["video/mp4", "video/webm", "video/quicktime"];
const THUMBNAIL_TYPES = ["image/jpeg", "image/png", "image/webp"];
const MAX_IMAGES = 10;

function isSupportedVideo(file) {
  const extension = file.name.split(".").pop()?.toLowerCase();
  return VIDEO_TYPES.includes(file.type) || (
    (!file.type || file.type === "application/octet-stream")
    && ["mp4", "webm"].includes(extension)
  );
}

function normalizeVideoFile(file) {
  if (VIDEO_TYPES.includes(file.type)) return file;
  const extension = file.name.split(".").pop()?.toLowerCase();
  const type = extension === "webm" ? "video/webm" : "video/mp4";
  return new File([file], file.name, { type, lastModified: file.lastModified });
}

function validatePortraitVideo(file) {
  const previewUrl = URL.createObjectURL(file);
  return new Promise((resolve, reject) => {
    const video = document.createElement("video");
    video.preload = "metadata";
    video.onloadedmetadata = () => {
      URL.revokeObjectURL(previewUrl);
      if (video.videoHeight <= video.videoWidth) {
        reject(new Error("Reels require a vertical video. Choose a portrait video and try again."));
        return;
      }
      resolve();
    };
    video.onerror = () => {
      URL.revokeObjectURL(previewUrl);
      reject(new Error("This video could not be previewed. Choose a valid MP4 or WEBM file."));
    };
    video.src = previewUrl;
  });
}

function createId() {
  return globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random()}`;
}

function getTimestamp() {
  return Date.now();
}

function draftKey(userId) {
  return `likeup_create_draft_${userId || "guest"}`;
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
            return file;
          })
        : [];

      draftOptions: draft.draftOptions || [];
      selectedAudience: draft.selectedAudience || "public";
      caption: draft.caption || "";
      postType: draft.postType || "post";
    };
  } catch (error) {
    return null;
  }
}

function fileFromDataUrl(dataUrl, name, type) {
  const match = dataUrl.match(/^data:(.+);base64,(.*)$/);
  if (!match) return null;
  const bytes = atob(match[2]);
  return new File([bytes], name, { type: match[1] });
}