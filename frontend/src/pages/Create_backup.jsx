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
const IMAGE_FILTERS = [
  { id: "none", label: "Original", css: "none" },
  { id: "vivid", label: "Vivid", css: "saturate(1.45) contrast(1.08)" },
  { id: "warm", label: "Warm", css: "sepia(0.22) saturate(1.2)" },
  { id: "mono", label: "Mono", css: "grayscale(1)" },
  { id: "fade", label: "Fade", css: "brightness(1.08) contrast(0.86) saturate(0.82)" },
];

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

rCodeAt(index);
  }
  return new File([bytes], name, { type: mimeType });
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
            return { file, preview: URL.createObjectURL(file) };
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
  const [previewMuted, setPreviewMuted] = useState(true);
  const [previewVolume, setPreviewVolume] = useState(0.8);
  const [checkingVideo, setCheckingVideo] = useState(false);
  const [locationName, setLocationName] = useState(draft?.locationName || "");
  const [locating, setLocating] = useState(false);
  const [showPreview, setShowPreview] = useState(false);
  const [category, setCategory] = useState(draft?.category || "Entertainment");
  const [loading, setLoading] = useState(false);
  const [progress, setProgress] = useState(0);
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
  const cancelRequested = useRef(false);
  const currentDraftKey = draftKey(user?.id);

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
    setPreviewMuted(true);
  }

  function changeType(type) {
    if (loading || checkingVideo) return;
    clearFiles();
    setPostType(type);
    setCaption("");
    setLocationName("");
    setShowPreview(false);
    setProgress(0);
    clearStatus();
  }

  async function handleFile(event) {
    const incoming = Array.from(event.target.files || []);
    event.target.value = "";
    if (!incoming.length) return;

    if (postType === "post") {
      if (incoming.some((file) => !IMAGE_TYPES.includes(file.type))) {
        setError("Choose JPG, PNG, WEBP or GIF images.");
        return;
      }

      const allFiles = [...filesRef.current.map((item) => item.file), ...incoming];
      if (allFiles.length > MAX_IMAGES) {
        setError(`A post can contain up to ${MAX_IMAGES} images.`);
        return;
      }
      if (allFiles.some((file) => file.size > IMAGE_MAX_SIZE)) {
        setError("Each image must be no larger than 1 MB for browser storage.");
        return;
      }
      if (allFiles.reduce((total, file) => total + file.size, 0) > VIDEO_MAX_SIZE) {
        setError("Selected images must total no more than 3 MB.");
        return;
      }

      const additions = incoming.map((file) => ({ file, preview: URL.createObjectURL(file) }));
      filesRef.current = [...filesRef.current, ...additions];
      setSelectedFiles(filesRef.current);
      setImageEdits((current) => [
        ...current,
        ...additions.map(() => ({ cropEnabled: false, zoom: 1, positionX: 50, positionY: 50, filter: "none" })),
      ]);
    } else {
      if (incoming.length !== 1 || !isSupportedVideo(incoming[0])) {
        setError("Choose one MP4 or WEBM video.");
        return;
      }
      if (incoming[0].size > VIDEO_MAX_SIZE) {
        setError("Video must be no larger than 3 MB for browser storage.");
        return;
      }
      const videoFile = normalizeVideoFile(incoming[0]);
      if (postType === "reel") {
        setCheckingVideo(true);
        try {
          await validatePortraitVideo(videoFile);
        } catch (validationError) {
          setError(validationError.message || "Choose a vertical video for your reel.");
          setCheckingVideo(false);
          return;
        }
        setCheckingVideo(false);
      }
      filesRef.current.forEach((item) => URL.revokeObjectURL(item.preview));
      const replacement = { file: videoFile, preview: URL.createObjectURL(videoFile) };
      filesRef.current = [replacement];
      setSelectedFiles(filesRef.current);
      setImageEdits([]);
    }

    clearStatus();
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
      setError("Cover image must be no larger than 256 KB for browser storage.");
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
      const [savedFiles, savedThumbnail, savedCover] = await Promise.all([
        Promise.all(filesRef.current.map(async ({ file }) => ({
          name: file.name,
          type: file.type,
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
    activeReaders.current.forEach((reader) => {
      if (reader.readyState === FileReader.LOADING) reader.abort();
    });
  }

  function togglePreviewMute() {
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
    clearStatus();
    const selectedItems = filesRef.current;
    const files = selectedItems.map((item) => item.file);

    if (postType !== "post" && !files.length) {
      setError("Please select a video.");
      return;
    }
    if (checkingVideo) {
      setError("Wait for reel video validation to finish.");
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

    const typeLabel = postType === "reel" ? "reel" : postType === "video" ? "video" : "post";
    if (!await confirmAction(`Publish this ${typeLabel} now?`, {
      title: `Publish ${typeLabel}`,
      confirmLabel: "Publish",
    })) return;

    setLoading(true);
    setProgress(0);
    cancelRequested.current = false;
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
      if ((postType === "post" && publishFiles.some((file) => file.size > IMAGE_MAX_SIZE))
        || publishFiles.reduce((total, file) => total + file.size, 0) > VIDEO_MAX_SIZE) {
        throw new Error("Edited images exceed the browser storage limit (1 MB per image, 3 MB total). Reduce the crop/filter edits or choose smaller images.");
      }

      const filesTotal = publishFiles.reduce((total, file) => total + file.size, 0)
        + (thumbnailRef.current?.file.size || 0)
        + (coverRef.current?.file.size || 0);
      let completedBytes = 0;
      const readWithProgress = (file) => readFileAsDataUrl(file, {
        readers: activeReaders.current,
        onProgress: (loaded, total) => {
          if (!total) return;
          const currentBytes = Math.max(0, loaded);
          const percent = filesTotal
            ? Math.min(95, Math.round(((completedBytes + currentBytes) / filesTotal) * 95))
            : 0;
          setProgress(percent);
        },
      }).then((result) => {
        completedBytes += file.size;
        const percent = filesTotal
          ? Math.min(95, Math.round((completedBytes / filesTotal) * 95))
          : 95;
        setProgress(percent);
        return result;
      });

      const [mediaUrls, thumbnailUrl, coverUrl] = await Promise.all([
        Promise.all(publishFiles.map(readWithProgress)),
        thumbnailRef.current ? readWithProgress(thumbnailRef.current.file) : Promise.resolve(""),
        coverRef.current ? readWithProgress(coverRef.current.file) : Promise.resolve(""),
      ]);

      if (cancelRequested.current) {
        const cancelled = new Error("Upload cancelled.");
        cancelled.name = "AbortError";
        throw cancelled;
      }

      onAddPost({
        id: createId(),
        author: user?.name || "You",
        authorUsername: user?.username || "",
        authorPhoto: user?.profilePhoto || "",
        authorId: user?.id || "",
        title: postType === "post" ? "" : videoTitle.trim(),
        caption: caption.trim(),
        location: locationName.trim(),
        musicName: postType === "reel" ? musicName.trim() : "",
        visibility: postType === "post" ? "public" : visibility,
        audience: postType === "post" ? audience : "public",
        taggedPeople: postType === "post"
          ? taggablePeople.filter((person) => taggedPeople.includes(person.id))
          : [],
        mediaUrl: mediaUrls[0] || "",
        mediaUrls: postType === "post" ? mediaUrls : [],
        thumbnailUrl: postType === "reel" ? coverUrl : thumbnailUrl,
        mediaType: publishFiles.length
          ? (publishFiles[0].type.startsWith("video/") ? "video" : "image")
          : "text",
        media: mediaUrls.map((url, index) => ({
          type: publishFiles[index].type.startsWith("video/") ? "video" : "image",
          url,
        })),
        postType,
        category: postType === "post" ? "General" : category,
        likes: 0,
        likedBy: [],
        comments: [],
        savedBy: [],
        views: 0,
        createdAt: getTimestamp(),
      });
      setProgress(100);
      setSuccess(`${postType === "reel" ? "Reel" : postType === "video" ? "Video" : "Post"} published successfully.`);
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
      setPreviewMuted(true);
      setLocationName("");
    } catch (publishError) {
      if (publishError.name === "AbortError" || cancelRequested.current) {
        setSuccess("Upload cancelled. Your selected files are still available.");
      } else {
        setError(publishError.message || "Publishing failed. Please try again.");
      }
    } finally {
      setLoading(false);
      activeReaders.current = [];
      cancelRequested.current = false;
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
      <h1>Create on Likeup ✨</h1>
      <p className="muted">Share photos, videos and reels with your community.</p>

      <div className="create-type-grid">
        {options.map((item) => {
          const Icon = item.icon;
          return (
            <button
              type="button"
              key={item.id}
              className={postType === item.id ? "create-type active" : "create-type"}
              onClick={() => changeType(item.id)}
              disabled={loading || checkingVideo}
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
          <label className="upload-drop">
            <UploadCloud size={45} />
            <h3>
              {postType === "post" ? "Choose Photos" : postType === "video" ? "Choose a Video" : "Choose a Vertical Reel Video"}
            </h3>
            <p>
              {postType === "post"
                ? "Select multiple images from your gallery"
                : postType === "reel"
                  ? "Select a portrait video for full-screen vertical playback"
                  : "Click to select a video"}
            </p>
            <span>
              {postType === "post"
                ? `JPG, PNG, WEBP or GIF · Up to ${MAX_IMAGES} images`
                : "MP4 or WEBM · Up to 3 MB"}
            </span>
            <input
              type="file"
              accept={postType === "post" ? IMAGE_TYPES.join(",") : VIDEO_TYPES.join(",")}
              multiple={postType === "post"}
              onChange={handleFile}
              hidden
              disabled={loading || checkingVideo}
            />
          </label>
        )}

        {checkingVideo && (
          <p className="muted" role="status">Checking video format and portrait orientation…</p>
        )}

        {selectedFiles.length > 0 && (
          <>
            <div className="create-media-grid">
              {selectedFiles.map(({ file, preview }, index) => (
                <div className="create-media-preview" key={preview}>
                  {file.type.startsWith("video/") ? (
                    <video
                      ref={postType === "reel" ? previewVideoRef : null}
                      src={preview}
                      controls
                      playsInline
                      muted={postType === "reel" ? previewMuted : undefined}
                      onVolumeChange={(event) => {
                        if (postType !== "reel") return;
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
                  <small>{file.name} · {(file.size / (1024 * 1024)).toFixed(2)} MB</small>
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
            <label className="field-label" htmlFor="video-thumbnail">Video Thumbnail (optional, max 256 KB)</label>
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

        {postType === "reel" && selectedFiles.length > 0 && (
          <>
            <section className="create-audio-controls" aria-label="Reel preview audio controls">
              <span className="field-label">Preview audio</span>
              <button type="button" className="secondary-button" onClick={togglePreviewMute}>
                {previewMuted ? <VolumeX size={17} /> : <Volume2 size={17} />}
                {previewMuted ? "Unmute preview" : "Mute preview"}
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
                  aria-label="Reel preview volume"
                  disabled={loading}
                />
              </label>
            </section>
            <div className="video-thumbnail-field">
              <label className="field-label" htmlFor="reel-cover">Reel Cover Image (optional, max 256 KB)</label>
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
              <span>Preparing your {postType}…</span>
              <strong>{progress}%</strong>
            </div>
            <progress value={progress} max="100" aria-label="Upload progress" />
          </div>
        )}

        <div className="form-footer create-form-actions">
          <button type="button" className="secondary-button" onClick={saveDraft} disabled={loading || checkingVideo}>
            <Save size={17} /> Save Draft
          </button>
          <button type="button" className="secondary-button" onClick={() => setShowPreview(true)} disabled={loading || checkingVideo}>
            <Eye size={17} /> Preview Draft
          </button>
          {loading ? (
            <button type="button" className="secondary-button" onClick={cancelUpload}>
              <X size={17} /> Cancel Upload
            </button>
          ) : (
            <button type="submit" className="primary-button publish-create-button" disabled={checkingVideo}>
              {postType === "post" ? "Publish Post" : postType === "video" ? "Publish Video" : "Publish Reel"}
            </button>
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
        Browser demo storage: images up to 1 MB each (3 MB total), MP4/WEBM videos up to 3 MB (any resolution, including low-quality video), and cover images up to 256 KB.
      </p>
    </div>
  );
}

export default Create;
