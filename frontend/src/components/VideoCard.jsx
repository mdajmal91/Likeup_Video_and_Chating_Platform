import { confirmAction, notify } from "../utils/feedback";
import api from "../utils/api";
import { describeVideoError, detectAudioTrackPresence, getVideoPosterUrl, getPreferredMediaMuted, logVideoDiagnostics, pauseOtherVideos, savePreferredMediaMuted, safeMediaUrl, withMediaRetry } from "../utils/media";
import { useEffect, useRef, useState } from "react";
import { useAuth } from "../context/AuthContext";
import { Link } from "react-router-dom";
import VideoTimeline from "./VideoTimeline";
import {
  Bookmark,
  ChevronLeft,
  ChevronRight,
  Heart,
  MessageCircle,
  MoreHorizontal,
  Play,
  Send,
  Share2,
  Trash2,
  Edit3,
  MapPin,
  X,
  Volume2,
  VolumeX,
  PictureInPicture,
  Maximize,
  Gauge,
  BookmarkPlus,
  ExternalLink,
  Eye,
  Copy,
  Flag,
  BarChart3,
  Shield,
} from "lucide-react";

function formatPostTime(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Recently";

  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

function formatDuration(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return "";
  const total = Math.floor(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const remainingSeconds = total % 60;
  return hours
    ? `${hours}:${String(minutes).padStart(2, "0")}:${String(remainingSeconds).padStart(2, "0")}`
    : `${minutes}:${String(remainingSeconds).padStart(2, "0")}`;
}

function formatCaption(caption) {
  return caption.split(/([#@][\p{L}\p{N}_]+)/gu).map((part, index) => (
    /^([#@])[\p{L}\p{N}_]+$/u.test(part)
      ? <span className="post-caption-tag" key={`${part}-${index}`}>{part}</span>
      : part
  ));
}

function VideoCard({
  post,
  user,
  onUpdatePost,
  onDeletePost,
  videoFeed = false,
  isWatchLater = false,
  onToggleWatchLater,
}) {
  const { isAuthenticated, openLoginModal } = useAuth();
  const [showComments, setShowComments] = useState(false);
  const [comment, setComment] = useState("");
  const [showMenu, setShowMenu] = useState(false);
  const [showShareMenu, setShowShareMenu] = useState(false);
  const [showPostPreview, setShowPostPreview] = useState(false);
  const [showReportModal, setShowReportModal] = useState(false);
  const [showBlockModal, setShowBlockModal] = useState(false);
  const [blockStatus, setBlockStatus] = useState("");
  const [reportReason, setReportReason] = useState("Spam");
  const [reportStatus, setReportStatus] = useState("");
  const [editing, setEditing] = useState(false);
  const [editedCaption, setEditedCaption] = useState(post.caption || "");
  const [imageIndex, setImageIndex] = useState(0);
  const [replyingTo, setReplyingTo] = useState(null);
  const [previewMedia, setPreviewMedia] = useState("");
  const [likePulse, setLikePulse] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [hasEnded, setHasEnded] = useState(false);
  const [playbackError, setPlaybackError] = useState("");
  const [playbackRetry, setPlaybackRetry] = useState(0);
  const [isMuted, setIsMuted] = useState(() => getPreferredMediaMuted(false));
  const [audioAvailable, setAudioAvailable] = useState(null);
  const [volume, setVolume] = useState(1);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [videoQuality, setVideoQuality] = useState("auto");
  const [videoDuration, setVideoDuration] = useState(Number(post.duration) || 0);
  const [currentTime, setCurrentTime] = useState(0);
  const [bufferedEnd, setBufferedEnd] = useState(0);
  const [isBuffering, setIsBuffering] = useState(false);
  const playbackSource = post.mediaUrl || "";
  const [isDescriptionExpanded, setIsDescriptionExpanded] = useState(false);
  const likePulseTimer = useRef(null);
  const videoRef = useRef(null);
  const playerRef = useRef(null);
  const hoverPreviewRef = useRef(false);
  const hoverMuteRestoreRef = useRef(null);
  const manualPlaybackRef = useRef(false);
  const viewCountedRef = useRef(false);

  useEffect(() => () => {
    if (likePulseTimer.current) window.clearTimeout(likePulseTimer.current);
  }, []);

  useEffect(() => {
    if (!previewMedia) return undefined;
    function closeOnEscape(event) {
      if (event.key === "Escape") setPreviewMedia("");
    }
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [previewMedia]);

  const likedBy = Array.isArray(post.likedBy) ? post.likedBy : [];
  const savedBy = Array.isArray(post.savedBy) ? post.savedBy : [];
  const comments = Array.isArray(post.comments) ? post.comments : [];
  const poll = post.poll && Array.isArray(post.poll.options) ? post.poll : null;
  const isLiked = likedBy.includes(user?.id);
  const isSaved = savedBy.includes(user?.id);
  const isOwner = Boolean(user?.id && post.authorId === user.id);
  const legacyLikes = Number(post.legacyLikeCount)
    || (Array.isArray(post.likedBy) ? 0 : Number(post.likes) || 0);
  const likeCount = legacyLikes + likedBy.length;
  const isVideo = post.mediaType === "video";
  const images = post.mediaType === "image"
    ? (post.media?.length
      ? post.media.filter((item) => item.type === "image").map((item) => item.url)
      : post.mediaUrls?.length ? post.mediaUrls : post.mediaUrl ? [post.mediaUrl] : [])
    : [];

  function handleVideoError(event) {
    const player = event.currentTarget;
    const message = describeVideoError(player.error);
    setPlaybackError(message);
    setIsPlaying(false);
    console.error("Inline video playback failed", {
      postId: post.id,
      url: safeMediaUrl(player.currentSrc || post.mediaUrl),
      mediaErrorCode: player.error?.code || null,
      mediaErrorMessage: player.error?.message || "",
      networkState: player.networkState,
      readyState: player.readyState,
    });
  }

  async function countVideoView() {
    if (!videoFeed || viewCountedRef.current) return;
    viewCountedRef.current = true;
    try {
      const { data } = await api.post(`/videos/${encodeURIComponent(post.id)}/view`);
      update({ views: Number(data?.data?.views) || (Number(post.views) || 0) + 1 });
    } catch { viewCountedRef.current = false; }
  }

  function retryVideo() {
    setPlaybackError("");
    setPlaybackRetry((attempt) => attempt + 1);
    window.setTimeout(() => {
      const player = videoRef.current;
      if (!player) return;
      player.load();
      player.play().catch((error) => console.error("Inline video retry request failed", { postId: post.id, url: safeMediaUrl(player.currentSrc), message: error?.message || "play() rejected" }));
    }, 0);
  }

  function update(patch) {
    try {
      onUpdatePost?.(post.id, patch);
      return true;
    } catch (error) {
      notify(error.message || "Could not save this post change.");
      return false;
    }
  }

  async function toggleLike() {
    if (!user?.id) {
      openLoginModal("Login to like this post");
      return;
    }

    const nextLikedBy = isLiked
      ? likedBy.filter((id) => id !== user.id)
      : [...likedBy, user.id];
    try {
      const response = await api.post(`/posts/${encodeURIComponent(post.id)}/${isLiked ? "unlike" : "like"}`);
      update({ likedBy: nextLikedBy, likes: response.data?.data?.likes ?? nextLikedBy.length });
      if (!isLiked) {
        setLikePulse(true);
        if (likePulseTimer.current) window.clearTimeout(likePulseTimer.current);
        likePulseTimer.current = window.setTimeout(() => setLikePulse(false), 420);
      }
    } catch (error) { notify(error.message || "Like could not be saved."); }
  }

  async function toggleSaved() {
    if (!user?.id) {
      openLoginModal("Login to save this post");
      return;
    }

    const nextSavedBy = isSaved
      ? savedBy.filter((id) => id !== user.id)
      : [...savedBy, user.id];
    try {
      const { data } = await api.post(`/posts/${encodeURIComponent(post.id)}/save`);
      update({ savedBy: data?.data?.savedBy || nextSavedBy });
    } catch (error) { notify(error.message || "Saved status could not be updated."); }
    setShowMenu(false);
  }

  async function addComment(event) {
    event.preventDefault();
    const text = comment.trim();
    if (!text) return;
    if (!user?.id) {
      openLoginModal("Login to comment on this post");
      return;
    }

    try {
      const { data } = await api.post(`/posts/${encodeURIComponent(post.id)}/comments`, { text, parentCommentId: replyingTo?.id || null });
      const item = data?.data?.comments;
      if (!item?._id) throw new Error("The server did not return the saved comment.");
      update({ comments: [...comments, {
        id: String(item._id), parentCommentId: String(item.parentCommentId || ""), userId: String(item.user?._id || user.id),
        author: item.user?.name || user.name || "LikeUp User", username: item.user?.username || user.username || "",
        authorPhoto: item.user?.profilePhoto || user.profilePhoto || "", text: item.text, createdAt: item.createdAt,
      }] });
      setComment("");
      setReplyingTo(null);
    } catch (error) { notify(error.message || "Comment could not be saved."); }
  }

  async function deleteComment(commentId) {
    const deletedIds = new Set([commentId]);
    let foundChild = true;
    while (foundChild) {
      foundChild = false;
      comments.forEach((item) => {
        if (deletedIds.has(item.parentCommentId) && !deletedIds.has(item.id)) {
          deletedIds.add(item.id);
          foundChild = true;
        }
      });
    }
    try {
      if (/^[a-f\d]{24}$/i.test(String(commentId))) await api.delete(`/posts/comments/${encodeURIComponent(commentId)}`);
      update({ comments: comments.filter((item) => !deletedIds.has(item.id)) });
    } catch (error) { notify(error.message || "Comment could not be deleted."); }
  }

  function renderComment(item, isReply = false) {
    const replies = comments.filter((reply) => reply.parentCommentId === item.id);
    return (
      <div key={item.id} className={isReply ? "comment-item comment-reply" : "comment-item"}>
        <div className="comment-copy">
          <strong>{item.author || "Likeup User"}</strong>
          {item.username && <small>@{item.username}</small>}
          <p>{formatCaption(item.text || "")}</p>
          {user?.id && (
            <button
              type="button"
              className="comment-reply-button"
              onClick={() => {
                setReplyingTo(item);
                setComment("");
              }}
            >
              Reply
            </button>
          )}
        </div>
        {(item.userId === user?.id || isOwner) && (
          <button
            type="button"
            className="comment-delete"
            aria-label="Delete comment"
            onClick={() => deleteComment(item.id)}
          >
            <Trash2 size={15} />
          </button>
        )}
        {replies.map((reply) => renderComment(reply, true))}
      </div>
    );
  }

  async function handleShare() {
    const url = new URL(
      isVideo ? `/watch/${post.id}` : "/",
      window.location.origin
    );
    if (!isVideo) url.searchParams.set("post", post.id);

    try {
      if (navigator.share) {
        await navigator.share({
          title: `Post by ${post.author || "Likeup User"}`,
          text: post.caption || "Check out this Likeup post!",
          url: url.toString(),
        });
      } else if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url.toString());
        notify("Post link copied to clipboard.");
      } else {
        window.prompt("Copy this post link:", url.toString());
      }
    } catch (error) {
      if (error?.name !== "AbortError") {
        notify("Could not share the post. Please try again.");
      }
    }
    setShowShareMenu(false);
  }

  async function saveEdit(event) {
    event.preventDefault();
    try {
      const caption = editedCaption.trim();
      await api.patch(`/posts/${encodeURIComponent(post.id)}`, { caption });
      update({ caption });
      setEditing(false);
    } catch (error) { notify(error.message || "Caption could not be saved."); }
  }

  async function deletePost() {
    if (!await confirmAction("Delete this post? This cannot be undone.", {
      title: "Delete post",
      confirmLabel: "Delete post",
      destructive: true,
    })) {
      setShowMenu(false);
      return;
    }
    try {
      await onDeletePost?.(post.id);
    } catch (error) {
      notify(error.message || "Could not delete this post.", "error");
    }
    setShowMenu(false);
  }

  function votePoll(optionId) {
    if (!user?.id) {
      openLoginModal("Login to vote in this poll");
      return;
    }
    if (!poll || poll.options.some((option) => (option.votes || []).includes(user.id))) return;
    update({
      poll: {
        ...poll,
        options: poll.options.map((option) => option.id === optionId
          ? { ...option, votes: [...(option.votes || []), user.id] }
          : option),
      },
    });
  }

  async function copyPostLink() {
    const url = new URL(isVideo ? `/watch/${post.id}` : "/", window.location.origin);
    if (!isVideo) url.searchParams.set("post", post.id);
    try {
      await navigator.clipboard.writeText(url.toString());
      notify("Post link copied to clipboard.");
      setShowShareMenu(false);
    } catch {
      window.prompt("Copy this post link:", url.toString());
      setShowShareMenu(false);
    }
  }

  function submitReport(event) {
    event.preventDefault();
    const key = `likeup_post_reports_${user?.id || "guest"}`;
    try {
      const reports = JSON.parse(localStorage.getItem(key) || "[]");
      if (!Array.isArray(reports)) throw new Error("Saved report data is invalid.");
      if (reports.some((report) => report.postId === post.id)) {
        setReportStatus("You have already reported this post from this account.");
        return;
      }
      localStorage.setItem(key, JSON.stringify([
        ...reports,
        { postId: post.id, reason: reportReason, createdAt: Date.now() },
      ]));
      setReportStatus("Report saved in this browser demo. It has not been sent to a moderation team.");
    } catch (error) {
      setReportStatus(error.message || "Could not save your report.");
    }
  }

  function blockCreator() {
    try {
      const ownerId = String(post.authorId || post.userId || "");
      if (!user?.id || !ownerId) throw new Error("This creator could not be identified.");
      const key = `likeup_chat_blocked_${user.id}`;
      const blocked = JSON.parse(localStorage.getItem(key) || "[]");
      if (!Array.isArray(blocked)) throw new Error("Saved blocked-account data is invalid.");
      const next = [...new Set([...blocked.map(String), ownerId])];
      localStorage.setItem(key, JSON.stringify(next));
      window.dispatchEvent(new Event("likeup-block-change"));
      setShowBlockModal(false);
    } catch (error) {
      setBlockStatus(error.message || "Could not block this creator.");
    }
  }

  function toggleInlinePlayback() {
    const video = videoRef.current;
    if (!video) return;
    manualPlaybackRef.current = true;
    if (video.paused) {
      if (video.ended) video.currentTime = 0;
      setHasEnded(false);
      video.muted = false;
      if (video.volume === 0) video.volume = 1;
      setIsMuted(video.muted);
      setVolume(video.volume);
      savePreferredMediaMuted(false);
      video.play().catch((error) => {
        setPlaybackError(describeVideoError(video.error));
        console.error("Inline video play request failed", { postId: post.id, url: safeMediaUrl(video.currentSrc), message: error?.message || "play() rejected" });
      });
    } else {
      video.pause();
    }
  }

  function seekVideo(nextTime) {
    if (!videoRef.current || !Number.isFinite(nextTime)) return;
    videoRef.current.currentTime = nextTime;
    setCurrentTime(nextTime);
  }

  function updateBuffered(event) {
    const video = event.currentTarget;
    if (!video.buffered.length) return;
    setBufferedEnd(video.buffered.end(video.buffered.length - 1));
  }

  function startHoverPreview() {
    if (!isAuthenticated || !videoFeed || manualPlaybackRef.current || !videoRef.current) return;
    hoverPreviewRef.current = true;
    const video = videoRef.current;
    hoverMuteRestoreRef.current = video.muted;
    video.muted = true;
    video.play().catch((error) => {
      setIsPlaying(false);
      console.warn("Feed hover preview could not start", { postId: post.id, message: error?.message || "play() rejected" });
    });
  }

  function stopHoverPreview() {
    if (!videoFeed || manualPlaybackRef.current || !hoverPreviewRef.current) return;
    hoverPreviewRef.current = false;
    const video = videoRef.current;
    video?.pause();
    if (video && hoverMuteRestoreRef.current !== null) video.muted = hoverMuteRestoreRef.current;
    hoverMuteRestoreRef.current = null;
    if (video) setIsMuted(video.muted);
  }

  function updateVolume(event) {
    const nextVolume = Number(event.target.value);
    setVolume(nextVolume);
    if (!videoRef.current) return;
    videoRef.current.volume = nextVolume;
    videoRef.current.muted = nextVolume === 0;
    setIsMuted(nextVolume === 0);
    savePreferredMediaMuted(nextVolume === 0);
  }

  function toggleMute() {
    const video = videoRef.current;
    if (!video) return;
    video.muted = !video.muted;
    if (!video.muted && video.volume === 0) {
      video.volume = 1;
      setVolume(video.volume);
    }
    setIsMuted(video.muted);
    savePreferredMediaMuted(video.muted);
    if (!video.muted && video.paused) video.play().catch((error) => {
      setPlaybackError(describeVideoError(video.error));
      console.warn("Inline video unmute playback request failed", { postId: post.id, message: error?.message || "play() rejected" });
    });
  }

  function changePlaybackRate(event) {
    const nextRate = Number(event.target.value);
    setPlaybackRate(nextRate);
    if (videoRef.current) videoRef.current.playbackRate = nextRate;
  }

  async function togglePlayerFullscreen() {
    if (!playerRef.current) return;
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await playerRef.current.requestFullscreen();
    } catch {
      notify("Fullscreen is unavailable in this browser.");
    }
  }

  async function enterPictureInPicture() {
    const video = videoRef.current;
    if (!video || !document.pictureInPictureEnabled) {
      notify("Picture-in-Picture is unavailable in this browser.");
      return;
    }
    try {
      if (document.pictureInPictureElement) await document.exitPictureInPicture();
      else await video.requestPictureInPicture();
    } catch {
      notify("Picture-in-Picture could not be started.");
    }
  }

  const avatar = post.authorPhoto
    ? <img src={post.authorPhoto} alt="" className="post-avatar-image" />
    : <span>{(post.author || "L").charAt(0).toUpperCase()}</span>;

  return (
    <article id={`post-${post.id}`} className="card post-card">
      <header className="post-header">
        <div className="avatar post-avatar">{avatar}</div>
        <div className="post-author">
          <strong>{post.author || "Likeup User"}</strong>
          <small>
            {post.authorUsername ? `@${post.authorUsername} · ` : ""}
            {formatPostTime(post.createdAt || post.time)}
            {post.editedAt ? " · Edited" : ""}
          </small>
        </div>
        <div className="post-menu-wrap">
          <button
            type="button"
            className="icon-button more-button"
            aria-label="Post options"
            aria-expanded={showMenu}
            onClick={() => setShowMenu((open) => !open)}
          >
            <MoreHorizontal size={21} />
          </button>
          {showMenu && (
            <div className="post-menu">
              <button type="button" onClick={toggleSaved}>
                <Bookmark size={16} />
                {isSaved ? "Remove saved post" : "Save post"}
              </button>
              {isOwner && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setEditedCaption(post.caption || "");
                      setEditing(true);
                      setShowMenu(false);
                    }}
                  >
                    <Edit3 size={16} /> Edit post
                  </button>
                  <button type="button" className="post-menu-danger" onClick={deletePost}>
                    <Trash2 size={16} /> Delete post
                  </button>
                </>
              )}
              <button type="button" onClick={() => { setShowMenu(false); handleShare(); }}>
                <Share2 size={16} /> Share post
              </button>
              <button type="button" onClick={() => { setShowMenu(false); setShowPostPreview(true); }}>
                <Eye size={16} /> Preview post
              </button>
              {!isOwner && (
                <>
                  <button type="button" onClick={() => { setShowMenu(false); setReportStatus(""); setShowReportModal(true); }}>
                    <Flag size={16} /> Report post
                  </button>
                  <button type="button" onClick={() => { setShowMenu(false); setBlockStatus(""); setShowBlockModal(true); }}>
                    <Shield size={16} /> Block creator
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      </header>
      {videoFeed && isVideo && (
        <div className="video-card-metadata">
          <span><Eye size={14} /> {(Number(post.views) || 0).toLocaleString()} views</span>
          <span>{formatPostTime(post.createdAt || post.time)}</span>
          {videoDuration > 0 && <span>{formatDuration(videoDuration)}</span>}
        </div>
      )}

      {editing ? (
        <form className="post-edit-form" onSubmit={saveEdit}>
          <label htmlFor={`edit-${post.id}`}>Edit caption</label>
          <textarea
            id={`edit-${post.id}`}
            value={editedCaption}
            maxLength={2000}
            onChange={(event) => setEditedCaption(event.target.value)}
          />
          <div className="post-edit-actions">
            <button type="button" className="secondary-button" onClick={() => setEditing(false)}>
              Cancel
            </button>
            <button type="submit" className="primary-button">Save changes</button>
          </div>
        </form>
      ) : post.title ? (
        <h3 className="post-title">{post.title}</h3>
      ) : null}

      {!editing && post.caption && (
        <div className={`post-description${videoFeed && !isDescriptionExpanded ? " collapsed" : ""}`}>
          <p className="post-caption">{formatCaption(post.caption)}</p>
          {videoFeed && post.caption.length > 180 && (
            <button
              type="button"
              className="video-description-toggle"
              onClick={() => setIsDescriptionExpanded((expanded) => !expanded)}
            >
              {isDescriptionExpanded ? "Show less" : "Show more"}
            </button>
          )}
        </div>
      )}
      {!editing && post.location && (
        <p className="post-location"><MapPin size={14} /> {post.location}</p>
      )}
      {!editing && Array.isArray(post.taggedPeople) && post.taggedPeople.length > 0 && (
        <p className="post-tagged-people">
          With{" "}
          {post.taggedPeople.map((person, index) => {
            const label = person.username ? `@${person.username}` : person.name || "Likeup User";
            return (
              <span key={person.id || `${label}-${index}`}>
                {index > 0 ? ", " : ""}{label}
              </span>
            );
          })}
        </p>
      )}

      {poll && (
        <section className="post-poll" aria-label="Post poll">
          <h3><BarChart3 size={18} /> {poll.question}</h3>
          {poll.options.map((option) => {
            const votes = Array.isArray(option.votes) ? option.votes : [];
            const totalVotes = poll.options.reduce((total, item) => total + (Array.isArray(item.votes) ? item.votes.length : 0), 0);
            const hasVoted = Boolean(user?.id && poll.options.some((item) => (
              Array.isArray(item.votes) && item.votes.includes(user.id)
            )));
            const percentage = totalVotes ? Math.round((votes.length / totalVotes) * 100) : 0;
            return (
              <button
                type="button"
                key={option.id}
                className={`post-poll-option${hasVoted ? " voted" : ""}`}
                onClick={() => votePoll(option.id)}
                disabled={hasVoted}
              >
                {hasVoted && <span className="post-poll-result" style={{ width: `${percentage}%` }}/>}
                <span>{option.text}</span>
                {hasVoted && <strong>{percentage}%</strong>}
              </button>
            );
          })}
          <small>{poll.options.reduce((total, item) => total + (Array.isArray(item.votes) ? item.votes.length : 0), 0)} votes · {user?.id && poll.options.some((item) => Array.isArray(item.votes) && item.votes.includes(user.id)) ? "You voted" : "Choose one option"}</small>
        </section>
      )}

      {isVideo && post.mediaUrl && (
        videoFeed ? (
          <div
            ref={playerRef}
            className={`video-preview-link video-inline-player${isPlaying ? " is-playing" : ""}`}
            onMouseEnter={startHoverPreview}
            onMouseLeave={stopHoverPreview}
          >
            <video
              key={`${post.id}-${playbackRetry}`}
              ref={videoRef}
              className="post-media"
              src={withMediaRetry(playbackSource, playbackRetry)}
              poster={getVideoPosterUrl(post.mediaUrl, post.thumbnailUrl) || undefined}
              muted={isMuted}
              playsInline
              preload="metadata"
              onPlay={(event) => { logVideoDiagnostics(`feed:${post.id}`, "play", event.currentTarget); pauseOtherVideos(event.currentTarget); setHasEnded(false); setIsPlaying(true); setIsBuffering(false); void countVideoView(); }}
              onPause={(event) => { logVideoDiagnostics(`feed:${post.id}`, "pause", event.currentTarget); setIsPlaying(false); setIsBuffering(false); }}
              onEnded={(event) => { setHasEnded(true); setIsPlaying(false); setCurrentTime(event.currentTarget.duration || videoDuration); }}
              onTimeUpdate={(event) => setCurrentTime(event.currentTarget.currentTime)}
              onDurationChange={(event) => setVideoDuration(Number.isFinite(event.currentTarget.duration) ? event.currentTarget.duration : 0)}
              onProgress={updateBuffered}
              onSeeking={(event) => setCurrentTime(event.currentTarget.currentTime)}
              onSeeked={(event) => { setCurrentTime(event.currentTarget.currentTime); setIsBuffering(false); }}
              onWaiting={() => { if (isPlaying) setIsBuffering(true); }}
              onCanPlay={(event) => { logVideoDiagnostics(`feed:${post.id}`, "canplay", event.currentTarget); setIsBuffering(false); }}
              onError={(event) => { logVideoDiagnostics(`feed:${post.id}`, "error", event.currentTarget); handleVideoError(event); }}
              onLoadedMetadata={(event) => {
                logVideoDiagnostics(`feed:${post.id}`, "loadedmetadata", event.currentTarget);
                setVideoDuration(Number.isFinite(event.currentTarget.duration) ? event.currentTarget.duration : 0);
                setCurrentTime(event.currentTarget.currentTime || 0);
                const detected = detectAudioTrackPresence(event.currentTarget);
                if (detected !== null) setAudioAvailable(detected);
              }}
              onVolumeChange={(event) => {
                logVideoDiagnostics(`feed:${post.id}`, "volumechange", event.currentTarget);
                setIsMuted(event.currentTarget.muted);
                setVolume(event.currentTarget.volume);
              }}
              onClick={toggleInlinePlayback}
              onDoubleClick={(event) => { event.stopPropagation(); togglePlayerFullscreen(); }}
            />
            <VideoTimeline
              currentTime={currentTime}
              duration={videoDuration}
              bufferedEnd={bufferedEnd}
              onSeek={seekVideo}
              className="video-timeline-inline"
            />
            {isBuffering && <span className="video-buffering-indicator" role="status">Buffering…</span>}
            {!isPlaying && (
              <button
                type="button"
                className="video-play-overlay"
                aria-label={hasEnded ? "Replay video" : "Play video"}
                onClick={toggleInlinePlayback}
              >
                <Play size={32} fill="white" />
              </button>
            )}
            <div className="video-inline-controls" onClick={(event) => event.stopPropagation()}>
              <button type="button" onClick={toggleInlinePlayback} aria-label={isPlaying ? "Pause video" : "Play video"}>
                {isPlaying ? "Pause" : <Play size={16} fill="currentColor" />}
              </button>
              <button type="button" onClick={toggleMute} aria-label={isMuted ? "Unmute video" : "Mute video"}>
                {isMuted || audioAvailable === false ? <VolumeX size={16} /> : <Volume2 size={16} />}
              </button>
              <label className="video-volume-control" aria-label="Volume">
                <input
                  type="range"
                  min="0"
                  max="1"
                  step="0.05"
                  value={isMuted ? 0 : volume}
                  onChange={updateVolume}
                />
              </label>
              <label className="video-player-select" title="Playback speed">
                <Gauge size={15} />
                <select value={playbackRate} onChange={changePlaybackRate} aria-label="Playback speed">
                  {[0.5, 0.75, 1, 1.25, 1.5, 2].map((rate) => (
                    <option key={rate} value={rate}>{rate}x</option>
                  ))}
                </select>
              </label>
              <label className="video-player-select" title="Quality selector">
                <select
                  value={videoQuality}
                  onChange={(event) => setVideoQuality(event.target.value)}
                  aria-label="Video quality"
                >
                  <option value="auto">Auto</option>
                  <option value="original">Original</option>
                </select>
              </label>
              <button type="button" onClick={enterPictureInPicture} aria-label="Picture in picture">
                <PictureInPicture size={16} />
              </button>
              <button type="button" onClick={togglePlayerFullscreen} aria-label="Full screen">
                <Maximize size={16} />
              </button>
            </div>
          </div>
        ) : (
          <Link to={`/watch/${post.id}`} className="video-preview-link" aria-label="Watch video">
            <video
              key={`${post.id}-${playbackRetry}`}
              className="post-media"
              src={withMediaRetry(playbackSource, playbackRetry)}
              poster={getVideoPosterUrl(post.mediaUrl, post.thumbnailUrl) || undefined}
              muted={getPreferredMediaMuted(false)}
              playsInline
              preload="metadata"
              onError={handleVideoError}
              onLoadedMetadata={(event) => {
                if (!post.duration) setVideoDuration(event.currentTarget.duration);
              }}
            />
            <span className="video-play-overlay"><Play size={32} fill="white" /></span>
          </Link>
        )
      )}

      {isVideo && playbackError && (
        <div className="video-card-playback-error" role="alert">
          <span>{playbackError}</span>
          <button type="button" className="secondary-button" onClick={retryVideo}>Retry playback</button>
        </div>
      )}

      {images.length > 0 && (
        <div className="post-carousel">
          <img
            className="post-media"
            src={images[imageIndex]}
            alt={`Post image ${imageIndex + 1} of ${images.length}`}
            onClick={() => setPreviewMedia(images[imageIndex])}
            role="button"
            tabIndex={0}
            onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                setPreviewMedia(images[imageIndex]);
              }
            }}
          />
          {images.length > 1 && (
            <>
              <button
                type="button"
                className="carousel-arrow carousel-prev"
                aria-label="Previous image"
                onClick={() => setImageIndex((index) => (index - 1 + images.length) % images.length)}
              >
                <ChevronLeft size={22} />
              </button>
              <button
                type="button"
                className="carousel-arrow carousel-next"
                aria-label="Next image"
                onClick={() => setImageIndex((index) => (index + 1) % images.length)}
              >
                <ChevronRight size={22} />
              </button>
              <span className="carousel-count">{imageIndex + 1} / {images.length}</span>
            </>
          )}
        </div>
      )}

      <div className="post-stats">
        <span>{likeCount} {likeCount === 1 ? "Like" : "Likes"}</span>
        <button type="button" onClick={() => setShowComments((shown) => !shown)}>
          {comments.length} {comments.length === 1 ? "Comment" : "Comments"}
        </button>
      </div>

      <div className="post-actions">
        <button
          type="button"
          className={`${isLiked ? "liked" : ""}${likePulse ? " like-pulse" : ""}`}
          onClick={toggleLike}
        >
          <Heart size={19} fill={isLiked ? "currentColor" : "none"} />
          {isLiked ? "Liked" : "Like"}
        </button>
        <button type="button" onClick={() => setShowComments((shown) => !shown)}>
          <MessageCircle size={19} /> Comment
        </button>
        <button type="button" onClick={() => setShowShareMenu((showing) => !showing)} aria-expanded={showShareMenu}>
          <Share2 size={19} /> Share
        </button>
        <button type="button" onClick={() => setShowPostPreview(true)}>
          <Eye size={19} /> Preview
        </button>
        <button
          type="button"
          className={isSaved ? "saved" : ""}
          onClick={toggleSaved}
          aria-label={isSaved ? "Unsave post" : "Save post"}
        >
          <Bookmark size={19} fill={isSaved ? "currentColor" : "none"} />
          <span>{isSaved ? "Saved" : "Save"}</span>
        </button>
      </div>
      {showShareMenu && (
        <div className="post-share-menu" role="menu" aria-label="Share options">
          <button type="button" role="menuitem" onClick={handleShare}>
            <Share2 size={16} /> Share with…
          </button>
          <button type="button" role="menuitem" onClick={copyPostLink}>
            <Copy size={16} /> Copy post link
          </button>
        </div>
      )}
      {videoFeed && (
        <div className="video-card-extra-actions">
          <button
            type="button"
            className={isWatchLater ? "watch-later-active" : ""}
            onClick={() => onToggleWatchLater?.(post.id)}
          >
            <BookmarkPlus size={17} />
            {isWatchLater ? "Remove from Watch Later" : "Watch Later"}
          </button>
          <Link to={`/watch/${post.id}`} className="video-watch-link">
            Open full player <ExternalLink size={15} />
          </Link>
        </div>
      )}

      {showComments && (
        <section className="comments-section">
          {comments.filter((item) => !item.parentCommentId).map((item) => renderComment(item))}
          {replyingTo && (
            <p className="replying-to">
              Replying to {replyingTo.author || "Likeup User"}
              <button type="button" onClick={() => setReplyingTo(null)} aria-label="Cancel reply">
                <X size={14} />
              </button>
            </p>
          )}
          <form className="comment-form" onSubmit={addComment}>
            <input
              type="text"
              maxLength={500}
              placeholder={replyingTo ? "Write a reply..." : "Write a comment..."}
              value={comment}
              onChange={(event) => setComment(event.target.value)}
              aria-label="Write a comment"
            />
            <button type="submit" disabled={!comment.trim()} aria-label="Send comment">
              <Send size={17} />
            </button>
          </form>
        </section>
      )}
      {previewMedia && (
        <div
          className="post-preview-backdrop"
          role="presentation"
          onClick={(event) => {
            if (event.target === event.currentTarget) setPreviewMedia("");
          }}
        >
          <div className="post-preview-modal" role="dialog" aria-modal="true" aria-label="Post image preview">
            <button
              type="button"
              className="post-preview-close"
              onClick={() => setPreviewMedia("")}
              aria-label="Close image preview"
            >
              <X size={22} />
            </button>
            <img src={previewMedia} alt="Expanded post image" />
          </div>
        </div>
      )}
      {showPostPreview && (
        <div className="post-preview-backdrop" role="presentation" onClick={(event) => {
          if (event.target === event.currentTarget) setShowPostPreview(false);
        }}>
          <section className="post-full-preview" role="dialog" aria-modal="true" aria-label="Full post preview">
            <button type="button" className="post-preview-close" onClick={() => setShowPostPreview(false)} aria-label="Close post preview">
              <X size={22} />
            </button>
            <header className="post-header">
              <div className="avatar post-avatar">{avatar}</div>
              <div className="post-author">
                <strong>{post.author || "Likeup User"}</strong>
                <small>{post.authorUsername ? `@${post.authorUsername} · ` : ""}{formatPostTime(post.createdAt || post.time)}</small>
              </div>
            </header>
            {post.location && <p className="post-location"><MapPin size={14} /> {post.location}</p>}
            {post.caption && <p className="post-full-preview-caption">{formatCaption(post.caption)}</p>}
            {isVideo && post.mediaUrl ? (
              <video className="post-full-preview-media" src={post.mediaUrl} poster={post.thumbnailUrl || undefined} controls playsInline />
            ) : images.length > 0 ? (
              <img className="post-full-preview-media" src={images[imageIndex]} alt="Full post media preview" />
            ) : null}
            {poll && (
              <div className="post-full-preview-poll">
                <strong>{poll.question}</strong>
                {poll.options.map((option) => <span key={option.id}>{option.text}</span>)}
              </div>
            )}
            <div className="post-full-preview-stats">{likeCount} likes · {comments.length} comments</div>
          </section>
        </div>
      )}
      {showReportModal && (
        <div className="post-report-backdrop" role="presentation" onClick={(event) => {
          if (event.target === event.currentTarget) setShowReportModal(false);
        }}>
          <section className="post-report-modal" role="dialog" aria-modal="true" aria-labelledby={`report-title-${post.id}`}>
            <header>
              <h2 id={`report-title-${post.id}`}><Flag size={19} /> Report post</h2>
              <button type="button" onClick={() => setShowReportModal(false)} aria-label="Close report dialog"><X size={19} /></button>
            </header>
            {reportStatus ? (
              <>
                <p role="status">{reportStatus}</p>
                <button type="button" className="primary-button" onClick={() => setShowReportModal(false)}>Done</button>
              </>
            ) : (
              <form onSubmit={submitReport}>
                <p>Why are you reporting this post?</p>
                <select value={reportReason} onChange={(event) => setReportReason(event.target.value)}>
                  {["Spam", "Harassment", "Hate speech", "False information", "Inappropriate content", "Other"].map((reason) => (
                    <option key={reason}>{reason}</option>
                  ))}
                </select>
                <button type="submit" className="primary-button">Submit report</button>
              </form>
            )}
          </section>
        </div>
      )}
      {showBlockModal && (
        <div className="post-report-backdrop" role="presentation" onClick={(event) => {
          if (event.target === event.currentTarget) setShowBlockModal(false);
        }}>
          <section className="post-report-modal" role="dialog" aria-modal="true" aria-labelledby={`block-title-${post.id}`}>
            <header>
              <h2 id={`block-title-${post.id}`}><Shield size={19}/> Block creator?</h2>
              <button type="button" onClick={() => setShowBlockModal(false)} aria-label="Close block dialog"><X size={19}/></button>
            </header>
            <p>{post.author || "This creator"}’s posts will be hidden from your home feed and chat will be blocked.</p>
            {blockStatus && <p className="auth-message auth-error" role="alert">{blockStatus}</p>}
            <div className="post-report-actions">
              <button type="button" className="secondary-button" onClick={() => setShowBlockModal(false)}>Cancel</button>
              <button type="button" className="primary-button" onClick={blockCreator}>Block creator</button>
            </div>
          </section>
        </div>
      )}
    </article>
  );
}

export default VideoCard;
