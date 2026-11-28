import { confirmAction, notify } from "../utils/feedback";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Bookmark,
  Clapperboard,
  ChevronDown,
  ChevronUp,
  Copy,
  Expand,
  Flag,
  Heart,
  LoaderCircle,
  MessageCircle,
  MoreVertical,
  Music2,
  Pause,
  Play,
  Reply,
  Send,
  Share2,
  Trash2,
  UserRound,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { Link, useLocation } from "react-router-dom";
import api from "../utils/api";
import { databasePostToContent } from "../utils/postMapper";
import { describeVideoError, detectAudioTrackPresence, getVideoPosterUrl, getPreferredMediaMuted, logVideoDiagnostics, pauseOtherVideos, savePreferredMediaMuted, safeMediaUrl, withMediaRetry } from "../utils/media";
import { useAuth } from "../context/AuthContext";
import VideoTimeline from "../components/VideoTimeline";
import useFollow from "../hooks/useFollow";

function formatCaption(caption) {
  return String(caption || "").split(/([#@][\p{L}\p{N}_]+)/gu).map((part, index) => (
    /^([#@])[\p{L}\p{N}_]+$/u.test(part)
      ? <span className="reel-caption-tag" key={`${part}-${index}`}>{part}</span>
      : part
  ));
}

function ReelCard({
  reel,
  user,
  active,
  isFollowing,
  isRequested,
  onFollow,
  onUpdatePost,
  onDeletePost,
  onView,
  onNavigate,
  mutedPreference,
  onMutePreferenceChange,
}) {
  const { openLoginModal } = useAuth();
  const videoRef = useRef(null);
  const playerWrapRef = useRef(null);
  const lastTapRef = useRef(0);
  const singleTapTimer = useRef(null);
  const [playbackMuted, setPlaybackMuted] = useState(mutedPreference);
  const [audioAvailable, setAudioAvailable] = useState(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(Number(reel.duration) || 0);
  const [bufferedEnd, setBufferedEnd] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [volume, setVolume] = useState(1);
  const [isLoading, setIsLoading] = useState(true);
  const [playbackError, setPlaybackError] = useState("");
  const [playbackRetry, setPlaybackRetry] = useState(0);
  const [comment, setComment] = useState("");
  const [showComments, setShowComments] = useState(false);
  const [showShareMenu, setShowShareMenu] = useState(false);
  const [showOptionsMenu, setShowOptionsMenu] = useState(false);
  const [showCreatorProfile, setShowCreatorProfile] = useState(false);
  const [showReportDialog, setShowReportDialog] = useState(false);
  const [reportReason, setReportReason] = useState("Spam");
  const [reportStatus, setReportStatus] = useState("");
  const [captionExpanded, setCaptionExpanded] = useState(false);
  const [showLikeAnimation, setShowLikeAnimation] = useState(false);
  const [replyingTo, setReplyingTo] = useState(null);
  const likedBy = Array.isArray(reel.likedBy) ? reel.likedBy : [];
  const savedBy = Array.isArray(reel.savedBy) ? reel.savedBy : [];
  const comments = Array.isArray(reel.comments) ? reel.comments : [];
  const isLiked = likedBy.includes(user?.id);
  const isSaved = savedBy.includes(user?.id);
  const isOwner = Boolean(user?.id && reel.authorId === user.id);
  const likeCount = (Number(reel.legacyLikeCount) || 0) + likedBy.length;

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return undefined;

    if (active) {
      video.muted = mutedPreference;
      video.play()
        .then(() => {
          setPlaybackMuted(video.muted);
          setIsPlaying(true);
          setPlaybackError("");
        })
        .catch(() => {
          if (!mutedPreference) {
            video.muted = true;
            video.play().then(() => {
              setPlaybackMuted(true);
              setIsPlaying(true);
              setPlaybackError("");
            }).catch(() => {
              setPlaybackMuted(true);
              setIsPlaying(false);
              setIsLoading(false);
            });
            return;
          }
          setPlaybackMuted(true);
          setIsPlaying(false);
          setIsLoading(false);
        });
    } else {
      video.pause();
    }

    return undefined;
  }, [active, mutedPreference]);

  useEffect(() => () => {
    if (singleTapTimer.current) window.clearTimeout(singleTapTimer.current);
  }, []);

  useEffect(() => {
    function closeOverlays(event) {
      if (event.key !== "Escape") return;
      setShowCreatorProfile(false);
      setShowReportDialog(false);
      setShowComments(false);
      setShowShareMenu(false);
      setShowOptionsMenu(false);
    }
    window.addEventListener("keydown", closeOverlays);
    return () => window.removeEventListener("keydown", closeOverlays);
  }, []);

  function update(patch) {
    try {
      onUpdatePost?.(reel.id, patch);
      return true;
    } catch (error) {
      notify(error.message || "Could not save this reel change.");
      return false;
    }
  }

  function handleVideoError(event) {
    const video = event.currentTarget;
    setIsLoading(false);
    setPlaybackError(describeVideoError(video.error));
    console.error("Reel playback failed", {
      postId: reel.id,
      url: safeMediaUrl(video.currentSrc || reel.mediaUrl),
      mediaErrorCode: video.error?.code || null,
      mediaErrorMessage: video.error?.message || "",
      networkState: video.networkState,
      readyState: video.readyState,
    });
  }

  function retryReel() {
    setPlaybackError("");
    setIsLoading(true);
    setPlaybackRetry((attempt) => attempt + 1);
    window.setTimeout(() => videoRef.current?.play().catch((error) => {
      const video = videoRef.current;
      if (video?.error) handleVideoError({ currentTarget: video });
      else setIsLoading(false);
      console.error("Reel retry request failed", { postId: reel.id, message: error?.message || "play() rejected" });
    }), 0);
  }

  async function toggleLike() {
    if (!user?.id) {
      openLoginModal("Login to like reels");
      return;
    }
    try {
      const { data } = await api.post(`/posts/${encodeURIComponent(reel.id)}/${isLiked ? "unlike" : "like"}`);
      update({ likedBy: isLiked ? likedBy.filter((id) => id !== user.id) : [...likedBy, user.id], likes: data?.data?.likes });
    } catch (error) { notify(error.message || "Reel like could not be saved."); }
  }

  function handleVideoTap() {
    const now = Date.now();
    if (now - lastTapRef.current < 300) {
      if (singleTapTimer.current) window.clearTimeout(singleTapTimer.current);
      lastTapRef.current = 0;
      if (!isLiked) toggleLike();
      setShowLikeAnimation(true);
      window.setTimeout(() => setShowLikeAnimation(false), 650);
      return;
    }

    lastTapRef.current = now;
    const video = videoRef.current;
    if (video?.paused) {
      playReelWithSound();
    } else {
      singleTapTimer.current = window.setTimeout(() => {
        const currentVideo = videoRef.current;
        if (currentVideo && !currentVideo.paused) currentVideo.pause();
      }, 300);
    }
  }

  function playReelWithSound() {
    const video = videoRef.current;
    if (!video) return;
    video.muted = false;
    if (video.volume === 0) video.volume = 1;
    setVolume(video.volume);
    setPlaybackMuted(false);
    onMutePreferenceChange(false);
    savePreferredMediaMuted(false);
    setIsLoading(true);
    video.play().catch((error) => {
      setIsPlaying(false);
      setIsLoading(false);
      setPlaybackError(describeVideoError(video.error));
      console.warn("Reel audio playback request failed", { postId: reel.id, message: error?.message || "play() rejected" });
    });
  }

  async function toggleSave() {
    if (!user?.id) {
      openLoginModal("Login to save reels");
      return;
    }
    try {
      const { data } = await api.post(`/posts/${encodeURIComponent(reel.id)}/save`);
      update({ savedBy: data?.data?.savedBy || (isSaved ? savedBy.filter((id) => id !== user.id) : [...savedBy, user.id]) });
    } catch (error) { notify(error.message || "Reel save could not be updated."); }
  }

  async function submitComment(event) {
    event.preventDefault();
    const text = comment.trim();
    if (!text) return;
    if (!user?.id) {
      openLoginModal("Login to comment on reels");
      return;
    }
    try {
      const { data } = await api.post(`/posts/${encodeURIComponent(reel.id)}/comments`, { text, parentCommentId: replyingTo?.id || null });
      const item = data?.data?.comments;
      if (!item?._id) throw new Error("The server did not return the saved comment.");
      update({ comments: [...comments, {
        id: String(item._id), userId: String(item.user?._id || user.id), author: item.user?.name || user.name || "LikeUp User",
        username: item.user?.username || user.username || "", authorPhoto: item.user?.profilePhoto || user.profilePhoto || "",
        text: item.text, parentCommentId: String(item.parentCommentId || ""), createdAt: item.createdAt,
      }] });
      setComment("");
      setReplyingTo(null);
    } catch (error) { notify(error.message || "Reel comment could not be saved."); }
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
    } catch (error) { notify(error.message || "Reel comment could not be deleted."); }
  }

  function renderComment(item, depth = 0) {
    const replies = comments.filter((reply) => reply.parentCommentId === item.id);
    return (
      <div key={item.id} className="reel-comment-thread">
        <div className={`reel-comment${depth ? " reel-comment-reply" : ""}`}>
          <p>
            <strong>{item.author || "Likeup User"}</strong>
            {item.username && <small>@{item.username}</small>}
            {" "}{item.text}
          </p>
          <div className="reel-comment-actions">
            {user?.id && (
              <button type="button" onClick={() => { setReplyingTo(item); setComment(""); }}>
                <Reply size={13} /> Reply
              </button>
            )}
            {(item.userId === user?.id || isOwner) && (
              <button type="button" aria-label="Delete comment" onClick={() => deleteComment(item.id)}>
                <Trash2 size={14} />
              </button>
            )}
          </div>
        </div>
        {replies.map((reply) => renderComment(reply, depth + 1))}
      </div>
    );
  }

  function submitReport(event) {
    event.preventDefault();
    const key = `likeup_reel_reports_${user?.id || "guest"}`;
    try {
      const reports = JSON.parse(localStorage.getItem(key) || "[]");
      if (!Array.isArray(reports)) throw new Error("Saved report data is invalid.");
      if (reports.some((item) => item.reelId === reel.id)) {
        setReportStatus("You have already reported this reel from this account.");
        return;
      }
      localStorage.setItem(key, JSON.stringify([
        ...reports,
        { reelId: reel.id, reason: reportReason, createdAt: Date.now() },
      ]));
      setReportStatus("Report saved in this browser demo. It has not been sent to a moderation team.");
    } catch (error) {
      setReportStatus(error.message || "Could not save your report.");
    }
  }

  async function shareReel() {
    const url = new URL("/reels", window.location.origin);
    url.searchParams.set("reel", reel.id);
    try {
      if (navigator.share) {
        await navigator.share({
          title: reel.caption || "Likeup Reel",
          text: reel.caption || "Watch this reel on Likeup",
          url: url.toString(),
        });
      } else if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url.toString());
        notify("Reel link copied to clipboard.");
      } else {
        window.prompt("Copy this reel link:", url.toString());
      }
    } catch (error) {
      if (error?.name !== "AbortError") {
        notify("Could not share this reel. Please try again.");
      }
    }
    setShowShareMenu(false);
  }

  async function copyReelLink() {
    const url = new URL("/reels", window.location.origin);
    url.searchParams.set("reel", reel.id);
    try {
      await navigator.clipboard.writeText(url.toString());
      notify("Reel link copied to clipboard.");
      setShowShareMenu(false);
    } catch {
      window.prompt("Copy this reel link:", url.toString());
      setShowShareMenu(false);
    }
  }

  async function toggleFullscreen() {
    const player = playerWrapRef.current;
    if (!player) return;
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await player.requestFullscreen();
      }
    } catch {
      notify("Fullscreen is unavailable in this browser.");
    }
  }

  function toggleMute() {
    const video = videoRef.current;
    if (!video) return;
    video.muted = !video.muted;
    if (!video.muted && video.volume === 0) {
      video.volume = 1;
      setVolume(video.volume);
    }
    setPlaybackMuted(video.muted);
    onMutePreferenceChange(video.muted);
    savePreferredMediaMuted(video.muted);
    if (!video.muted && video.paused) video.play().catch((error) => {
      setPlaybackError(describeVideoError(video.error));
      setIsPlaying(false);
      console.warn("Reel unmute playback request failed", { postId: reel.id, message: error?.message || "play() rejected" });
    });
  }

  function seekReel(nextTime) {
    const video = videoRef.current;
    if (!video || !Number.isFinite(nextTime)) return;
    video.currentTime = nextTime;
    setCurrentTime(nextTime);
  }

  function updateBuffered(event) {
    const video = event.currentTarget;
    try {
      if (video.buffered.length) setBufferedEnd(video.buffered.end(video.buffered.length - 1));
    } catch { /* A live range may change while the browser reports progress. */ }
  }

  function changeVolume(event) {
    const nextVolume = Number(event.target.value);
    setVolume(nextVolume);
    if (!videoRef.current) return;
    videoRef.current.volume = nextVolume;
    videoRef.current.muted = nextVolume === 0;
    setPlaybackMuted(nextVolume === 0);
    onMutePreferenceChange(nextVolume === 0);
    savePreferredMediaMuted(nextVolume === 0);
  }

  async function deleteReel() {
    if (!isOwner || !await confirmAction("Delete this reel? This cannot be undone.", {
      title: "Delete reel",
      confirmLabel: "Delete reel",
      destructive: true,
    })) return;
    try {
      await onDeletePost?.(reel.id);
    } catch (error) {
      notify(error.message || "Could not delete this reel.");
    }
  }

  return (
    <article className={`reel-card${active ? " active" : ""}`} data-reel-id={reel.id}>
      <div className="reel-player-wrap" ref={playerWrapRef}>
        <video
          key={`${reel.id}-${playbackRetry}`}
          ref={videoRef}
          className="reel-player"
          src={withMediaRetry(reel.mediaUrl, playbackRetry)}
          poster={getVideoPosterUrl(reel.mediaUrl, reel.thumbnailUrl) || undefined}
          playsInline
          loop
          muted={playbackMuted}
          preload="metadata"
          onLoadStart={() => setIsLoading(true)}
          onLoadedMetadata={(event) => {
            logVideoDiagnostics(`reel:${reel.id}`, "loadedmetadata", event.currentTarget);
            setDuration(Number.isFinite(event.currentTarget.duration) ? event.currentTarget.duration : 0);
            setCurrentTime(event.currentTarget.currentTime || 0);
            const detected = detectAudioTrackPresence(event.currentTarget);
            if (detected !== null) setAudioAvailable(detected);
          }}
          onLoadedData={(event) => { logVideoDiagnostics(`reel:${reel.id}`, "loadeddata", event.currentTarget); setIsLoading(false); }}
          onCanPlay={(event) => { logVideoDiagnostics(`reel:${reel.id}`, "canplay", event.currentTarget); setIsLoading(false); }}
          onWaiting={() => setIsLoading(true)}
          onTimeUpdate={(event) => setCurrentTime(event.currentTarget.currentTime)}
          onDurationChange={(event) => setDuration(Number.isFinite(event.currentTarget.duration) ? event.currentTarget.duration : 0)}
          onProgress={updateBuffered}
          onSeeking={(event) => setCurrentTime(event.currentTarget.currentTime)}
          onSeeked={(event) => { setCurrentTime(event.currentTarget.currentTime); setIsLoading(false); }}
          onPlaying={() => {
            setIsLoading(false);
            setPlaybackError("");
          }}
          onError={(event) => { logVideoDiagnostics(`reel:${reel.id}`, "error", event.currentTarget); handleVideoError(event); }}
          onPlay={(event) => {
            logVideoDiagnostics(`reel:${reel.id}`, "play", event.currentTarget);
            pauseOtherVideos(event.currentTarget);
            setIsPlaying(true);
            onView(reel);
          }}
          onPause={(event) => { logVideoDiagnostics(`reel:${reel.id}`, "pause", event.currentTarget); setIsPlaying(false); }}
          onVolumeChange={(event) => {
            logVideoDiagnostics(`reel:${reel.id}`, "volumechange", event.currentTarget);
            setPlaybackMuted(event.currentTarget.muted);
            setVolume(event.currentTarget.volume);
          }}
          onClick={handleVideoTap}
          onDoubleClick={(event) => {
            event.stopPropagation();
            if (singleTapTimer.current) window.clearTimeout(singleTapTimer.current);
            toggleFullscreen();
          }}
        />
        {audioAvailable === false && <span className="media-no-audio" role="status">This video does not contain an audio track.</span>}
        {active && isLoading && !playbackError && (
          <div className="reel-loading" role="status" aria-label="Loading reel">
            <LoaderCircle size={38} />
          </div>
        )}
        {playbackError && (
          <div className="reel-playback-error" role="alert">
            {playbackError}
            <button type="button" onClick={(event) => { event.stopPropagation(); retryReel(); }}>Retry</button>
          </div>
        )}
        {showLikeAnimation && (
          <div className="reel-double-like" aria-hidden="true">
            <Heart size={78} fill="currentColor" />
          </div>
        )}
        {!isPlaying && (
          <button
            type="button"
            className="reel-play-overlay"
            aria-label="Play reel"
            onClick={() => {
              playReelWithSound();
            }}
          >
            <Play size={34} fill="white" />
          </button>
        )}
        <div className="reel-player-controls">
          <button
            type="button"
            aria-label={isPlaying ? "Pause reel" : "Play reel"}
            onClick={() => {
              const video = videoRef.current;
              if (!video) return;
              if (video.paused) {
                playReelWithSound();
              }
              else video.pause();
            }}
          >
            {isPlaying ? <Pause size={18} /> : <Play size={18} />}
          </button>
          <div className="reel-volume-control">
            <button type="button" aria-label={playbackMuted ? "Unmute reel" : "Mute reel"} onClick={toggleMute}>
              {playbackMuted || audioAvailable === false ? <VolumeX size={18} /> : <Volume2 size={18} />}
            </button>
            <input
              type="range"
              min="0"
              max="1"
              step="0.05"
              value={playbackMuted ? 0 : volume}
              onChange={changeVolume}
              aria-label="Reel volume"
            />
          </div>
          <button type="button" aria-label="Full-screen reel" onClick={toggleFullscreen}>
            <Expand size={18} />
          </button>
        </div>
        <VideoTimeline
          currentTime={currentTime}
          duration={duration}
          bufferedEnd={bufferedEnd}
          onSeek={seekReel}
          className="reel-timeline"
        />
        <div className="reel-navigation-controls">
          <button type="button" onClick={() => onNavigate(-1)} aria-label="Previous reel">
            <ChevronUp size={21} />
          </button>
          <button type="button" onClick={() => onNavigate(1)} aria-label="Next reel">
            <ChevronDown size={21} />
          </button>
        </div>
        <div className="reel-overlay-copy">
          <div className="reel-creator-row">
            <div className="avatar post-avatar">
              {reel.authorPhoto
                ? <img src={reel.authorPhoto} alt="" className="post-avatar-image" />
                : <span>{(reel.author || "L").charAt(0).toUpperCase()}</span>}
            </div>
            <div className="reel-creator">
              <strong>{reel.author || "Likeup User"}</strong>
              {reel.authorUsername && <small>@{reel.authorUsername}</small>}
            </div>
            {!isOwner && user?.id && (
              <button
                type="button"
                className={`reel-follow-button${isFollowing ? " following" : ""}`}
                onClick={() => onFollow(reel.authorId)}
              >
                {isFollowing ? "Following" : isRequested ? "Requested" : "Follow"}
              </button>
            )}
          </div>
          {reel.caption && (
            <div className={`reel-caption${captionExpanded ? " expanded" : ""}`}>
              <p>{formatCaption(reel.caption)}</p>
              {reel.caption.length > 120 && (
                <button type="button" onClick={() => setCaptionExpanded((expanded) => !expanded)}>
                  {captionExpanded ? "Show less" : "More"}
                </button>
              )}
            </div>
          )}
          <p className="reel-music">
            <Music2 size={15} />
            {reel.musicName || "Original audio"}
          </p>
        </div>
      </div>

      <aside className="reel-actions">
        <button
          type="button"
          onClick={() => setShowCreatorProfile(true)}
          aria-label={`View ${reel.author || "creator"} profile`}
        >
          <UserRound size={22} />
          <span>Profile</span>
        </button>
        <button type="button" className={isLiked ? "liked" : ""} onClick={toggleLike} aria-label="Like reel">
          <Heart size={23} fill={isLiked ? "currentColor" : "none"} />
          <span>{likeCount}</span>
        </button>
        <button
          type="button"
          onClick={() => setShowComments((shown) => !shown)}
          aria-label="Show reel comments"
        >
          <MessageCircle size={23} />
          <span>{comments.length}</span>
        </button>
        <button
          type="button"
          onClick={() => {
            setShowOptionsMenu((showing) => !showing);
            setShowShareMenu(false);
          }}
          aria-label="Reel options"
          aria-expanded={showOptionsMenu}
        >
          <MoreVertical size={22} />
          <span>More</span>
        </button>
        <button
          type="button"
          onClick={() => setShowShareMenu((showing) => !showing)}
          aria-label="Share reel"
          aria-expanded={showShareMenu}
        >
          <Share2 size={22} />
          <span>Share</span>
        </button>
        <button
          type="button"
          className={isSaved ? "saved" : ""}
          onClick={toggleSave}
          aria-label={isSaved ? "Unsave reel" : "Save reel"}
        >
          <Bookmark size={22} fill={isSaved ? "currentColor" : "none"} />
          <span>{isSaved ? "Saved" : "Save"}</span>
        </button>
        <span className="reel-view-count" aria-label={`${Number(reel.views) || 0} views`}>
          {(Number(reel.views) || 0).toLocaleString()} views
        </span>
        {isOwner && (
          <button type="button" className="reel-delete-button" onClick={deleteReel} aria-label="Delete reel">
            <Trash2 size={20} />
            <span>Delete</span>
          </button>
        )}
      </aside>

      {showShareMenu && (
        <div className="reel-share-menu" role="menu" aria-label="Share options">
          <button type="button" role="menuitem" onClick={shareReel}>
            <Share2 size={17} /> Share with…
          </button>
          <button type="button" role="menuitem" onClick={copyReelLink}>
            <Copy size={17} /> Copy reel link
          </button>
        </div>
      )}
      {showOptionsMenu && (
        <div className="reel-options-menu" role="menu" aria-label="Reel options">
          <button type="button" role="menuitem" onClick={() => { toggleSave(); setShowOptionsMenu(false); }}>
            <Bookmark size={16} /> {isSaved ? "Unsave reel" : "Save reel"}
          </button>
          {!isOwner && (
            <button type="button" role="menuitem" onClick={() => { setReportStatus(""); setShowReportDialog(true); setShowOptionsMenu(false); }}>
              <Flag size={16} /> Report reel
            </button>
          )}
          {isOwner && (
            <button type="button" role="menuitem" onClick={() => { setShowOptionsMenu(false); deleteReel(); }}>
              <Trash2 size={16} /> Delete reel
            </button>
          )}
        </div>
      )}

      {showComments && (
        <>
        <button
          type="button"
          className="reel-comments-backdrop"
          onClick={() => setShowComments(false)}
          aria-label="Close comments drawer"
        />
        <section className="reel-comments" role="dialog" aria-modal="true" aria-label="Reel comments">
          <div className="reel-comments-heading">
            <strong>Comments ({comments.length})</strong>
            <button type="button" onClick={() => setShowComments(false)} aria-label="Close comments">
              <X size={19} />
            </button>
          </div>
          <div className="reel-comment-list">
            {comments.filter((item) => !item.parentCommentId).map((item) => renderComment(item))}
          </div>
          {replyingTo && (
            <div className="reel-replying-to">
              Replying to {replyingTo.author || "Likeup User"}
              <button type="button" onClick={() => setReplyingTo(null)} aria-label="Cancel reply"><X size={14} /></button>
            </div>
          )}
          <form className="reel-comment-form" onSubmit={submitComment}>
            <input
              value={comment}
              onChange={(event) => setComment(event.target.value)}
              maxLength={500}
              placeholder="Add a comment..."
              aria-label="Add a comment"
            />
            <button type="submit" disabled={!comment.trim()} aria-label="Send comment">
              <Send size={17} />
            </button>
          </form>
        </section>
        </>
      )}
      {showCreatorProfile && (
        <div className="reel-modal-backdrop" role="presentation" onClick={(event) => {
          if (event.target === event.currentTarget) setShowCreatorProfile(false);
        }}>
          <section className="reel-creator-modal" role="dialog" aria-modal="true" aria-label="Creator profile">
            <button type="button" className="reel-modal-close" onClick={() => setShowCreatorProfile(false)} aria-label="Close creator profile">
              <X size={19} />
            </button>
            <div className="reel-creator-profile-avatar">
              {reel.authorPhoto
                ? <img src={reel.authorPhoto} alt="" />
                : <span>{(reel.author || "L").charAt(0).toUpperCase()}</span>}
            </div>
            <h2>{reel.author || "Likeup User"}</h2>
            {reel.authorUsername && <p>@{reel.authorUsername}</p>}
            <small>{reel.authorBio || "Likeup creator"}</small>
            {!isOwner && user?.id && (
              <button type="button" className={`reel-follow-button${isFollowing ? " following" : ""}`} onClick={() => onFollow(reel.authorId)}>
                {isFollowing ? "Following" : isRequested ? "Requested" : "Follow Creator"}
              </button>
            )}
          </section>
        </div>
      )}
      {showReportDialog && (
        <div className="reel-modal-backdrop" role="presentation" onClick={(event) => {
          if (event.target === event.currentTarget) setShowReportDialog(false);
        }}>
          <section className="reel-report-modal" role="dialog" aria-modal="true" aria-label="Report reel">
            <header>
              <h2><Flag size={18} /> Report reel</h2>
              <button type="button" onClick={() => setShowReportDialog(false)} aria-label="Close report dialog"><X size={18} /></button>
            </header>
            {reportStatus ? (
              <>
                <p role="status">{reportStatus}</p>
                <button type="button" className="primary-button" onClick={() => setShowReportDialog(false)}>Done</button>
              </>
            ) : (
              <form onSubmit={submitReport}>
                <p>Why are you reporting this reel?</p>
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
    </article>
  );
}

function Reels({ posts = [], user, onUpdatePost, onDeletePost }) {
  const { openLoginModal } = useAuth();
  const location = useLocation();
  const [reelFeed, setReelFeed] = useState({ loaded: false, items: [], page: 0, pages: 1, loading: true, error: "" });
  const [feedRetry, setFeedRetry] = useState(0);
  const reels = useMemo(() => (reelFeed.loaded ? reelFeed.items : posts)
    .filter((post) => (
      post.type === "reel" || post.postType === "reel"
    ) && (
      post.visibility !== "private" || (post.authorId || post.userId) === user?.id
    ))
    .sort((a, b) => new Date(b.createdAt || b.time || 0).getTime()
      - new Date(a.createdAt || a.time || 0).getTime()), [posts, reelFeed.items, reelFeed.loaded, user?.id]);
  const feedRef = useRef(null);
  const viewedIds = useRef(new Set());
  const [mutedPreference, setMutedPreference] = useState(() => getPreferredMediaMuted(true));
  const [activeIndex, setActiveIndex] = useState(0);
  const currentActiveIndex = Math.min(activeIndex, Math.max(reels.length - 1, 0));
  const { followingIds, requestedIds, toggleFollow } = useFollow(user?.id, user?.following || []);
  const loadingNextPage = useRef(false);

  useEffect(() => {
    let active = true;
    api.get("/reels", { params: { page: 1, limit: 30 } })
      .then(({ data }) => {
        if (!active) return;
        const items = (Array.isArray(data?.data) ? data.data : []).filter((post) => post?._id).map(databasePostToContent);
        setReelFeed({ loaded: true, items, page: data?.pagination?.page || 1, pages: data?.pagination?.pages || 1, loading: false, error: "" });
        setActiveIndex(0);
      })
      .catch((error) => {
        if (active) setReelFeed((current) => ({ ...current, loaded: false, loading: false, error: error.response?.data?.message || "Reels could not be loaded. Check your connection and retry." }));
      });
    return () => { active = false; };
  }, [feedRetry]);

  const updateReel = useCallback((id, patch) => {
    setReelFeed((current) => ({ ...current, items: current.items.map((item) => item.id === String(id) ? { ...item, ...patch } : item) }));
    try { onUpdatePost?.(id, patch); } catch { /* ReelCard persists supported interactions through the API. */ }
  }, [onUpdatePost]);

  const deleteReel = useCallback(async (id) => {
    await api.delete(`/posts/${encodeURIComponent(id)}`);
    setReelFeed((current) => ({ ...current, items: current.items.filter((item) => item.id !== String(id)) }));
    try { onDeletePost?.(id); } catch { /* The database deletion has already succeeded. */ }
  }, [onDeletePost]);

  useEffect(() => {
    if (!reelFeed.loaded || loadingNextPage.current || reelFeed.page >= reelFeed.pages || currentActiveIndex < reels.length - 3) return undefined;
    let active = true;
    const nextPage = reelFeed.page + 1;
    loadingNextPage.current = true;
    api.get("/reels", { params: { page: nextPage, limit: 30 } })
      .then(({ data }) => {
        if (!active) return;
        const items = (Array.isArray(data?.data) ? data.data : []).filter((post) => post?._id).map(databasePostToContent);
        setReelFeed((current) => ({
          ...current,
          items: [...current.items, ...items.filter((item) => !current.items.some((existing) => existing.id === item.id))],
          page: data?.pagination?.page || nextPage,
          pages: data?.pagination?.pages || current.pages,
          error: "",
        }));
      })
      .catch((error) => {
        if (active) setReelFeed((current) => ({ ...current, error: error.response?.data?.message || "More reels could not be loaded." }));
      })
      .finally(() => { loadingNextPage.current = false; });
    return () => { active = false; };
  }, [currentActiveIndex, reelFeed.loaded, reelFeed.page, reelFeed.pages, reels.length]);

  useEffect(() => {
    if (feedRef.current) feedRef.current.scrollTop = 0;
  }, [reels.length]);

  useEffect(() => {
    if (!feedRef.current) return undefined;
    const cards = feedRef.current.querySelectorAll(".reel-card");
    const observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting && entry.intersectionRatio >= 0.6) {
          const index = Array.from(cards).indexOf(entry.target);
          if (index >= 0) setActiveIndex(index);
        }
      });
    }, { root: feedRef.current, threshold: [0.6] });
    cards.forEach((card) => observer.observe(card));
    return () => observer.disconnect();
  }, [reels]);

  useEffect(() => {
    const reelId = new URLSearchParams(location.search).get("reel");
    if (!reelId) return undefined;
    const frame = window.requestAnimationFrame(() => {
      const target = Array.from(
        feedRef.current?.querySelectorAll(".reel-card") || []
      ).find((card) => card.dataset.reelId === reelId);
      target?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [location.search, reels]);

  const handleView = useCallback(async (reel) => {
    if (viewedIds.current.has(String(reel.id))) return;
    viewedIds.current.add(String(reel.id));
    try {
      const { data } = await api.post(`/reels/${encodeURIComponent(reel.id)}/view`);
      updateReel(reel.id, { views: Number(data?.data?.views) || (Number(reel.views) || 0) + 1 });
    } catch { viewedIds.current.delete(String(reel.id)); }
  }, [updateReel]);

  async function handleFollow(authorId) {
    if (!user?.id) { openLoginModal("Login to follow this creator"); return; }
    if (!authorId) return;
    try { await toggleFollow(authorId); }
    catch (error) { notify(error.message || "Follow status could not be saved."); }
  }

  const navigateReel = useCallback((direction) => {
    const nextIndex = Math.max(0, Math.min(reels.length - 1, currentActiveIndex + direction));
    if (nextIndex === currentActiveIndex) return;
    feedRef.current?.querySelectorAll(".reel-card")[nextIndex]?.scrollIntoView({
      behavior: "smooth",
      block: "start",
    });
    setActiveIndex(nextIndex);
  }, [currentActiveIndex, reels.length]);

  useEffect(() => {
    function handleKeyDown(event) {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      if (document.querySelector(".reel-modal-backdrop, .reel-comments, .reel-share-menu, .reel-options-menu")) return;
      if (event.target instanceof HTMLElement
        && (["INPUT", "TEXTAREA", "SELECT"].includes(event.target.tagName) || event.target.isContentEditable)) return;
      if (event.key === "ArrowDown" || event.key === "PageDown") {
        event.preventDefault();
        navigateReel(1);
      } else if (event.key === "ArrowUp" || event.key === "PageUp") {
        event.preventDefault();
        navigateReel(-1);
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [navigateReel]);

  return (
    <div className="page-section reels-page">
      <p className="eyebrow">SHORT VIDEO EXPERIENCE</p>
      <h1>Likeup Reels</h1>
      <p className="muted">Swipe up or down on mobile · Use ↑ / ↓ keys on desktop.</p>
      <Link to="/create?type=reel" className="secondary-button">
        <Clapperboard size={18} /> Create a Reel
      </Link>

      {reelFeed.error && (
        <div className="feed-sync-error" role="alert">
          <span>{reelFeed.error}</span>
          <button type="button" className="secondary-button" onClick={() => {
            setReelFeed((current) => ({ ...current, loading: true, error: "" }));
            setFeedRetry((count) => count + 1);
          }}>Retry</button>
        </div>
      )}
      {reels.length === 0 ? (
        <div className="empty-card">
          <h2>{reelFeed.loading ? "Loading Reels…" : reelFeed.error ? "Reels could not be loaded" : "No Reels Yet"}</h2>
          <p>{reelFeed.loading ? "Finding published reels from your community." : reelFeed.error || "Published reels appear here. Upload a reel from the Create page."}</p>
          {!reelFeed.loading && !reelFeed.error && <Link to="/create?type=reel" className="primary-button">Go to Create Reel</Link>}
        </div>
      ) : (
        <div className="reels-feed" ref={feedRef} aria-label="Reels feed">
          {reels.map((reel, index) => (
            <ReelCard
              key={reel.id}
              reel={reel}
              user={user}
              active={index === currentActiveIndex}
              isFollowing={followingIds.has(String(reel.authorId))}
              isRequested={requestedIds.has(String(reel.authorId))}
              onFollow={handleFollow}
              onUpdatePost={updateReel}
              onDeletePost={deleteReel}
              onView={handleView}
              onNavigate={navigateReel}
              mutedPreference={mutedPreference}
              onMutePreferenceChange={setMutedPreference}
            />
          ))}
        </div>
      )}
      {reelFeed.loaded && reelFeed.page < reelFeed.pages && <p className="muted" role="status">Scroll near the last Reel to load more.</p>}
    </div>
  );
}

export default Reels;
