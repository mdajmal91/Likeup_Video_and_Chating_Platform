import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ChevronLeft, ChevronRight, ImagePlus, Plus, Send, X } from "lucide-react";
import api from "../utils/api";

function getStoryMedia(post) {
  if (Array.isArray(post.media) && post.media.length) {
    return post.media
      .filter((item) => item?.url)
      .map((item) => ({ url: item.url, type: item.type || post.mediaType || "image" }));
  }
  if (Array.isArray(post.mediaUrls) && post.mediaUrls.length) {
    return post.mediaUrls.map((url) => ({ url, type: "image" }));
  }
  return post.mediaUrl
    ? [{ url: post.mediaUrl, type: post.mediaType || "image" }]
    : [];
}

function StoryList({ posts = [], user }) {
  const [selectedStory, setSelectedStory] = useState(null);
  const [mediaIndex, setMediaIndex] = useState(0);
  const [statusGroups, setStatusGroups] = useState([]);
  const [showStatusComposer, setShowStatusComposer] = useState(false);
  const [statusText, setStatusText] = useState("");
  const [statusFile, setStatusFile] = useState(null);
  const [statusPrivacy, setStatusPrivacy] = useState("contacts");
  const [statusBusy, setStatusBusy] = useState(false);
  const [statusError, setStatusError] = useState("");

  useEffect(() => {
    if (!user?.id) return undefined;
    let active = true;
    api.get("/status/feed")
      .then(({ data }) => { if (active) setStatusGroups(data.data || []); })
      .catch(() => { if (active) setStatusGroups([]); });
    return () => { active = false; };
  }, [user?.id]);

  const stories = useMemo(() => {
    const groups = new Map();
    posts
      .slice()
      .sort((a, b) => new Date(a.createdAt || 0) - new Date(b.createdAt || 0))
      .forEach((post) => {
        const media = getStoryMedia(post);
        if (!media.length) return;
        const creatorId = post.userId || post.authorId || post.authorUsername || post.author;
        if (!creatorId) return;
        if (!groups.has(creatorId)) {
          groups.set(creatorId, {
            id: creatorId,
            name: post.author || "Likeup User",
            username: post.authorUsername || "",
            photo: post.authorPhoto || "",
            own: creatorId === user?.id,
            items: [],
          });
        }
        const group = groups.get(creatorId);
        media.forEach((item) => group.items.push({
          ...item,
          caption: post.caption || "",
          createdAt: post.createdAt,
        }));
      });
    return Array.from(groups.values());
  }, [posts, user?.id]);

  const statusStories = useMemo(() => user?.id ? statusGroups.map((group) => ({
    id: String(group.user?._id || ""),
    name: group.user?.name || group.user?.username || "LikeUp User",
    username: group.user?.username || "",
    photo: group.user?.profilePhoto || "",
    own: String(group.user?._id) === String(user?.id),
    isStatus: true,
    hasUnviewed: Boolean(group.hasUnviewed),
    items: (group.statuses || []).map((status) => ({
      statusId: String(status._id),
      type: status.type || status.media?.type || "text",
      url: status.media?.url || status.attachment?.url || "",
      text: status.text || "",
      backgroundColor: status.backgroundColor || "#162235",
      createdAt: status.createdAt,
    })),
  })).filter((group) => group.id && group.items.length) : [], [statusGroups, user?.id]);

  const displayStories = useMemo(() => [...statusStories, ...stories], [statusStories, stories]);

  const currentStory = selectedStory === null ? null : displayStories[selectedStory];
  const currentItem = currentStory?.items[mediaIndex];

  useEffect(() => {
    if (!currentStory?.isStatus || currentStory.own || !currentItem?.statusId) return;
    api.post(`/status/${encodeURIComponent(currentItem.statusId)}/view`).catch(() => {});
  }, [currentStory?.isStatus, currentStory?.own, currentItem?.statusId]);

  useEffect(() => {
    if (!currentItem || currentItem.type === "video") return undefined;
    const timer = window.setTimeout(() => {
      if (mediaIndex < currentStory.items.length - 1) {
        setMediaIndex((index) => index + 1);
      } else if (selectedStory < displayStories.length - 1) {
        setSelectedStory((index) => index + 1);
        setMediaIndex(0);
      } else {
        setSelectedStory(null);
      }
    }, 5000);
    return () => window.clearTimeout(timer);
  }, [currentItem, currentStory, mediaIndex, selectedStory, displayStories.length]);

  useEffect(() => {
    if (selectedStory === null) return undefined;
    function handleKeyDown(event) {
      if (event.key === "Escape") setSelectedStory(null);
      if (event.key === "ArrowRight") {
        if (mediaIndex < currentStory.items.length - 1) {
          setMediaIndex((index) => index + 1);
        } else if (selectedStory < displayStories.length - 1) {
          setSelectedStory((index) => index + 1);
          setMediaIndex(0);
        } else {
          setSelectedStory(null);
        }
      }
      if (event.key === "ArrowLeft") {
        if (mediaIndex > 0) {
          setMediaIndex((index) => index - 1);
        } else if (selectedStory > 0) {
          setSelectedStory((index) => index - 1);
          setMediaIndex(displayStories[selectedStory - 1].items.length - 1);
        }
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [currentStory, selectedStory, mediaIndex, displayStories]);

  function openStory(index) {
    setSelectedStory(index);
    setMediaIndex(0);
  }

  function nextStory() {
    if (!currentStory) return;
    if (mediaIndex < currentStory.items.length - 1) {
      setMediaIndex((index) => index + 1);
    } else if (selectedStory < displayStories.length - 1) {
      setSelectedStory((index) => index + 1);
      setMediaIndex(0);
    } else {
      setSelectedStory(null);
    }
  }

  function previousStory() {
    if (mediaIndex > 0) {
      setMediaIndex((index) => index - 1);
    } else if (selectedStory > 0) {
      setSelectedStory((index) => index - 1);
      setMediaIndex(displayStories[selectedStory - 1].items.length - 1);
    }
  }

  async function refreshStatusFeed() {
    const { data } = await api.get("/status/feed");
    setStatusGroups(data.data || []);
  }

  async function publishStatus(event) {
    event.preventDefault();
    if (!statusText.trim() && !statusFile) return;
    setStatusBusy(true);
    setStatusError("");
    try {
      let media;
      if (statusFile) {
        const form = new FormData();
        form.append("file", statusFile);
        const { data: upload } = await api.post("/chat/media", form, {
          headers: { "Content-Type": "multipart/form-data" },
        });
        media = upload.data;
      }
      const { data } = await api.post("/status", {
        text: statusText.trim(),
        privacy: { mode: statusPrivacy, users: [] },
        ...(media ? { media: { url: media.url, type: media.category, name: media.name, size: media.size, mimeType: media.mimeType } } : {}),
      });
      setStatusGroups((groups) => {
        let found = false;
        const owner = data.data.user || { _id: user.id, name: user.name, username: user.username, profilePhoto: user.profilePhoto };
        const next = groups.map((group) => {
          if (String(group.user?._id) !== String(user.id)) return group;
          found = true;
          return { ...group, statuses: [data.data, ...group.statuses], hasUnviewed: false };
        });
        if (!found) next.unshift({ user: owner, statuses: [data.data], hasUnviewed: false });
        return next;
      });
      refreshStatusFeed().catch(() => {});
      setShowStatusComposer(false);
      setStatusText("");
      setStatusFile(null);
    } catch (error) {
      setStatusError(error.message || "Status could not be published.");
    } finally {
      setStatusBusy(false);
    }
  }

  return (
    <>
      <div className="section-heading">
        <h2>Stories &amp; Status</h2>
        <span className="muted">{displayStories.length} stories</span>
      </div>
      <div className="stories-row">
        {user?.id && (
          <>
            <button type="button" className="story story-button" onClick={() => setShowStatusComposer(true)} aria-label="Create a status">
              <span className="story-ring own-story"><span><Plus size={20} /></span></span>
              <small>Create status</small>
            </button>
            <Link to="/create" className="story story-create">
              <div className="story-ring own-story"><span>+</span></div>
              <small>New post</small>
            </Link>
          </>
        )}
        {displayStories.map((story, index) => (
          <button
            type="button"
            className={`story story-button ${story.hasUnviewed ? "status-unseen" : ""}`}
            key={story.id}
            onClick={() => openStory(index)}
            aria-label={`View ${story.name}'s ${story.isStatus ? "status" : "highlights"}`}
          >
            <span className={`story-ring ${story.own ? "own-story" : ""}`}>
              <span>
                {story.photo
                  ? <img src={story.photo} alt="" className="story-avatar-image" />
                  : (story.name || "L").charAt(0).toUpperCase()}
              </span>
            </span>
            <small>{story.own ? (story.isStatus ? "Your status" : "Your Highlights") : story.name}</small>
          </button>
        ))}
        {!displayStories.length && !user?.id && (
          <p className="muted">Published photos and videos will appear here as highlights.</p>
        )}
      </div>

      {currentStory && currentItem && (
        <div
          className="story-viewer-backdrop"
          role="presentation"
          onClick={(event) => {
            if (event.target === event.currentTarget) setSelectedStory(null);
          }}
        >
            <section className="story-viewer" role="dialog" aria-modal="true" aria-label={`${currentStory.name}'s story`}>
            <div className="story-viewer-progress">
              {currentStory.items.map((item, index) => (
                <span key={`${item.url}-${index}`} className={index <= mediaIndex ? "active" : ""} />
              ))}
            </div>
            <header className="story-viewer-header">
              <strong>{currentStory.name}</strong>
              {currentStory.username && <small>@{currentStory.username}</small>}
              <button type="button" onClick={() => setSelectedStory(null)} aria-label="Close story viewer">
                <X size={20} />
              </button>
            </header>
            <div className="story-viewer-media">
              {currentItem.type === "text" ? (
                <div className="story-viewer-text" style={{ background: currentItem.backgroundColor || "#162235" }}>{currentItem.text}</div>
              ) : currentItem.type === "video" ? (
                <video src={currentItem.url} controls autoPlay playsInline />
              ) : (
                <img src={currentItem.url} alt={currentItem.caption || `${currentStory.name}'s highlight`} />
              )}
              <button type="button" className="story-viewer-nav previous" onClick={previousStory} aria-label="Previous story">
                <ChevronLeft size={24} />
              </button>
              <button type="button" className="story-viewer-nav next" onClick={nextStory} aria-label="Next story">
                <ChevronRight size={24} />
              </button>
            </div>
            {(currentItem.caption || (currentItem.type !== "text" && currentItem.text)) && <p className="story-viewer-caption">{currentItem.caption || currentItem.text}</p>}
          </section>
        </div>
      )}

      {showStatusComposer && (
        <div className="story-viewer-backdrop" role="presentation" onClick={(event) => { if (event.target === event.currentTarget && !statusBusy) setShowStatusComposer(false); }}>
          <section className="status-composer" role="dialog" aria-modal="true" aria-label="Create status">
            <header><div><strong>Create a status</strong><small>Visible for 24 hours</small></div><button type="button" onClick={() => setShowStatusComposer(false)} aria-label="Close status composer"><X size={20} /></button></header>
            <form onSubmit={publishStatus}>
              <textarea value={statusText} onChange={(event) => setStatusText(event.target.value)} maxLength={500} placeholder="Share a moment…" aria-label="Status text" />
              <label className="status-media-picker"><ImagePlus size={18} /> Add photo or video<input type="file" accept="image/*,video/mp4,video/webm,video/quicktime" onChange={(event) => {
                const file = event.target.files?.[0] || null;
                event.target.value = "";
                if (!file) return;
                if (!(file.type.startsWith("image/") || file.type.startsWith("video/"))) { setStatusError("Choose an image or video file."); return; }
                if (file.size > (file.type.startsWith("video/") ? 100 : 10) * 1024 * 1024) { setStatusError(file.type.startsWith("video/") ? "Videos must be 100 MB or smaller." : "Images must be 10 MB or smaller."); return; }
                setStatusError("");
                setStatusFile(file);
              }} /></label>
              {statusFile && <div className="status-selected-media"><span>{statusFile.name}</span><button type="button" onClick={() => setStatusFile(null)} aria-label="Remove selected media"><X size={16} /></button></div>}
              <label className="status-privacy">Who can see this?
                <select value={statusPrivacy} onChange={(event) => setStatusPrivacy(event.target.value)}>
                  <option value="contacts">Followers and following</option>
                  <option value="everyone">Everyone</option>
                </select>
              </label>
              {statusError && <p role="alert" className="status-composer-error">{statusError}</p>}
              <button className="status-submit" type="submit" disabled={statusBusy || (!statusText.trim() && !statusFile)}>
                <Send size={16} /> {statusBusy ? "Publishing…" : "Share status"}
              </button>
            </form>
          </section>
        </div>
      )}
    </>
  );
}

export default StoryList;
