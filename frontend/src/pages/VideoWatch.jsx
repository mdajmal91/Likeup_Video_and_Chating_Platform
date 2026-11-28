import { confirmAction, notify } from "../utils/feedback";
import api from "../utils/api";
import { databasePostToContent } from "../utils/postMapper";
import { describeVideoError, detectAudioTrackPresence, getPlayableVideoUrl, getVideoPosterUrl, getPreferredMediaMuted, logVideoDiagnostics, pauseOtherVideos, savePreferredMediaMuted, safeMediaUrl, withMediaRetry } from "../utils/media";
import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import VideoTimeline from "../components/VideoTimeline";
import useFollow from "../hooks/useFollow";
import {
  ArrowLeft,
  ArrowRight,
  BookmarkPlus,
  Expand,
  Gauge,
  Heart,
  MessageCircle,
  Pause,
  PictureInPicture,
  Play,
  Share2,
  ThumbsDown,
  UserPlus,
  Send,
  Trash2,
  Volume2,
  VolumeX,
} from "lucide-react";

function getTimestamp() {
  return Date.now();
}

function loadHistory(key) {
  try {
    const stored = JSON.parse(localStorage.getItem(key) || "[]");
    return Array.isArray(stored) ? stored : [];
  } catch {
    return [];
  }
}

function loadIds(key) {
  try {
    const stored = JSON.parse(localStorage.getItem(key) || "[]");
    return Array.isArray(stored) ? stored.map(String) : [];
  } catch {
    return [];
  }
}

function VideoWatch({ posts = [], user, onUpdatePost, onDeletePost }) {
  const { id } = useParams();
  const navigate = useNavigate();
  const playerRef = useRef(null);
  const playerContainerRef = useRef(null);
  const viewCountedRef = useRef("");
  const historyKey = `likeup_watch_history_${user?.id || "guest"}`;
  const videos = posts.filter((post) => (
    post.mediaType === "video" || post.type === "video" || post.type === "reel"
  ) && (
    post.visibility !== "private" || (post.authorId || post.userId) === user?.id
  ));
  const localVideo = videos.find((post) => String(post.id) === String(id));
  const [remoteVideo, setRemoteVideo] = useState(null);
  const [remoteVideoState, setRemoteVideoState] = useState({ id: "", loading: true, error: "" });
  const [remoteLoadAttempt, setRemoteLoadAttempt] = useState(0);
  useEffect(() => {
    if (localVideo) return undefined;
    let active = true;
    api.get(`/videos/${encodeURIComponent(id)}`)
      .then(({ data }) => {
        if (!active || !data?.data?._id) return;
        setRemoteVideo(databasePostToContent(data.data));
        setRemoteVideoState({ id: String(id), loading: false, error: "" });
      })
      .catch((error) => {
        if (active) setRemoteVideoState({ id: String(id), loading: false, error: error.response?.data?.message || "This video could not be loaded." });
      });
    return () => { active = false; };
  }, [id, localVideo, remoteLoadAttempt]);
  const remoteLoading = !localVideo && (remoteVideoState.id !== String(id) || remoteVideoState.loading);
  const currentIndex = videos.findIndex((post) => String(post.id) === String(id));
  const video = localVideo || (String(remoteVideo?.id) === String(id) ? remoteVideo : null);
  const likedBy = Array.isArray(video?.likedBy) ? video.likedBy : [];
  const dislikedBy = Array.isArray(video?.dislikedBy) ? video.dislikedBy : [];
  const comments = Array.isArray(video?.comments) ? video.comments : [];
  const isLiked = likedBy.includes(user?.id);
  const isDisliked = dislikedBy.includes(user?.id);
  const likeCount = (Number(video?.legacyLikeCount) || 0)
    + (Array.isArray(video?.likedBy) ? likedBy.length : Number(video?.likes) || 0);
  const dislikeCount = dislikedBy.length;
  const isOwner = Boolean(user?.id && video?.authorId === user.id);
  const [comment, setComment] = useState("");
  const [replyTo, setReplyTo] = useState(null);
  const [history, setHistory] = useState(() => loadHistory(historyKey));
  const [isPlaying, setIsPlaying] = useState(false);
  const [hasEnded, setHasEnded] = useState(false);
  const [isPlayerLoading, setIsPlayerLoading] = useState(true);
  const [playbackError, setPlaybackError] = useState("");
  const [playbackRetry, setPlaybackRetry] = useState(0);
  const [isMuted, setIsMuted] = useState(() => getPreferredMediaMuted(false));
  const [audioState, setAudioState] = useState({ videoId: String(video?.id || ""), available: null });
  const audioAvailable = audioState.videoId === String(video?.id || "") ? audioState.available : null;
  const [volume, setVolume] = useState(1);
  const [audioTrackCount, setAudioTrackCount] = useState("unavailable");
  const showAudioDebug = new URLSearchParams(window.location.search).get("debug") === "1";
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(Number(video?.duration) || 0);
  const [bufferedEnd, setBufferedEnd] = useState(0);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [quality, setQuality] = useState("auto");
  const [descriptionExpanded, setDescriptionExpanded] = useState(false);
  const [watchLaterIds, setWatchLaterIds] = useState(() => loadIds(`likeup_watch_later_${user?.id || "guest"}`));
  const { followingIds, requestedIds, toggleFollow: toggleServerFollow } = useFollow(user?.id, user?.following || []);
  const isSavedForLater = watchLaterIds.includes(String(video?.id));
  const isFollowing = followingIds.has(String(video?.authorId || ""));
  const isRequested = requestedIds.has(String(video?.authorId || ""));

  function recordWatch() {
    if (!video) return;
    const nextHistory = [
      { id: video.id, watchedAt: getTimestamp() },
      ...loadHistory(historyKey).filter((item) => String(item.id) !== String(video.id)),
    ].slice(0, 30);

    try {
      localStorage.setItem(historyKey, JSON.stringify(nextHistory));
      setHistory(nextHistory);
    } catch (error) {
      console.error("Could not save watch history.", error);
    }
  }

  function handleVideoError(event) {
    const player = event.currentTarget;
    const message = describeVideoError(player.error);
    setIsPlayerLoading(false);
    setIsPlaying(false);
    setPlaybackError(message);
    console.error("Video playback failed", {
      postId: video?.id,
      url: safeMediaUrl(player.currentSrc || video?.mediaUrl),
      mediaErrorCode: player.error?.code || null,
      mediaErrorMessage: player.error?.message || "",
      networkState: player.networkState,
      readyState: player.readyState,
    });
  }

  function retryPlayback() {
    const player = playerRef.current;
    if (!player) return;
    setPlaybackError("");
    setPlaybackRetry((attempt) => attempt + 1);
    setIsPlayerLoading(true);
    player.load();
    player.play().catch((error) => {
      console.error("Video retry request failed", { postId: player.dataset.postId || "", url: safeMediaUrl(player.currentSrc), message: error?.message || "play() rejected" });
    });
  }

  const relatedVideos = [
    ...videos.filter((item) => item.id !== video?.id && item.category === video?.category),
    ...videos.filter((item) => item.id !== video?.id && item.category !== video?.category),
  ];
  const watchedVideos = history
    .filter((item) => String(item.id) !== String(video?.id))
    .map((item) => posts.find((post) => String(post.id) === String(item.id)))
    .filter((item) => item && (
      item.mediaType === "video" || item.type === "video" || item.type === "reel"
    ) && (
      item.visibility !== "private" || (item.authorId || item.userId) === user?.id
    ))
    .slice(0, 5);

  function update(patch) {
    setRemoteVideo((current) => current && String(current.id) === String(video?.id) ? { ...current, ...patch } : current);
    try {
      onUpdatePost?.(video.id, patch);
    } catch { /* Page-specific actions are persisted by their API requests. */ }
  }

  async function toggleLike() {
    if (!user?.id) {
      notify("Please login or continue as guest to like videos.");
      return;
    }
    try {
      const { data } = await api.post(`/posts/${encodeURIComponent(video.id)}/${isLiked ? "unlike" : "like"}`);
      update({
        likedBy: isLiked ? likedBy.filter((userId) => userId !== user.id) : [...likedBy, user.id],
        likes: data?.data?.likes,
        dislikedBy: dislikedBy.filter((userId) => userId !== user.id),
      });
    } catch (error) { notify(error.message || "Video like could not be saved."); }
  }

  function toggleDislike() {
    if (!user?.id) {
      notify("Please log in to rate videos.");
      return;
    }
    update({
      likedBy: likedBy.filter((userId) => userId !== user.id),
      dislikedBy: isDisliked
        ? dislikedBy.filter((userId) => userId !== user.id)
        : [...dislikedBy, user.id],
    });
  }

  async function addComment(event) {
    event.preventDefault();
    const text = comment.trim();
    if (!text || !user?.id) return;
    try {
      const { data } = await api.post(`/posts/${encodeURIComponent(video.id)}/comments`, { text, parentCommentId: replyTo?.id || null });
      const item = data?.data?.comments;
      if (!item?._id) throw new Error("The server did not return the saved comment.");
      update({ comments: [...comments, {
        id: String(item._id), userId: String(item.user?._id || user.id), author: item.user?.name || user.name || "LikeUp User",
        username: item.user?.username || user.username || "", text: item.text,
        parentCommentId: String(item.parentCommentId || ""), createdAt: item.createdAt,
      }] });
      setComment("");
      setReplyTo(null);
    } catch (error) { notify(error.message || "Video comment could not be saved."); }
  }

  async function removeComment(commentId) {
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
    } catch (error) { notify(error.message || "Video comment could not be deleted."); }
  }

  async function handleShare() {
    const url = window.location.href;
    try {
      if (navigator.share) {
        await navigator.share({
          title: video.title || video.caption || "Likeup Video",
          text: video.caption || "Watch this video on Likeup",
          url,
        });
      } else if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
        notify("Video link copied to clipboard.");
      } else {
        window.prompt("Copy this video link:", url);
      }
    } catch (error) {
      if (error?.name !== "AbortError") {
        notify("Could not share the video. Please try again.");
      }
    }
  }

  const togglePlayback = useCallback(() => {
    const player = playerRef.current;
    if (!player) return;
    if (player.paused) {
      if (player.ended) player.currentTime = 0;
      setHasEnded(false);
      player.muted = false;
      if (player.volume === 0) player.volume = 1;
      setIsMuted(false);
      setVolume(player.volume);
      savePreferredMediaMuted(false);
      player.play().catch((error) => {
        const message = describeVideoError(player.error);
        setPlaybackError(message);
        setIsPlayerLoading(false);
        console.error("Video play request failed", {
          postId: player.dataset.postId || "",
          url: safeMediaUrl(player.currentSrc),
          message: error?.message || "play() rejected",
          mediaErrorCode: player.error?.code || null,
          networkState: player.networkState,
          readyState: player.readyState,
        });
      });
    } else {
      player.pause();
    }
  }, [setHasEnded, setIsMuted, setVolume, setPlaybackError, setIsPlayerLoading]);

  const toggleMute = useCallback(() => {
    const player = playerRef.current;
    if (!player) return;
    player.muted = !player.muted;
    if (!player.muted && player.volume === 0) {
      player.volume = 1;
      setVolume(player.volume);
    }
    setIsMuted(player.muted);
    savePreferredMediaMuted(player.muted);
    if (!player.muted && player.paused) player.play().catch((error) => {
      setPlaybackError(describeVideoError(player.error));
      setIsPlayerLoading(false);
      console.warn("Video unmute playback request failed", { postId: video?.id, message: error?.message || "play() rejected" });
    });
  }, [setVolume, setIsMuted, setPlaybackError, setIsPlayerLoading, video?.id]);

  function changeVolume(event) {
    const nextVolume = Number(event.target.value);
    setVolume(nextVolume);
    if (!playerRef.current) return;
    playerRef.current.volume = nextVolume;
    playerRef.current.muted = nextVolume === 0;
    setIsMuted(nextVolume === 0);
    savePreferredMediaMuted(nextVolume === 0);
  }

  function seekTo(nextTime) {
    const player = playerRef.current;
    if (!player || !Number.isFinite(player.duration) || !Number.isFinite(nextTime)) return;
    player.currentTime = nextTime;
    setCurrentTime(nextTime);
  }

  function updateBuffered(event) {
    const player = event.currentTarget;
    try {
      setBufferedEnd(player.buffered.length ? player.buffered.end(player.buffered.length - 1) : 0);
    } catch { setBufferedEnd(0); }
  }

  function changePlaybackRate(event) {
    const nextRate = Number(event.target.value);
    setPlaybackRate(nextRate);
    if (playerRef.current) playerRef.current.playbackRate = nextRate;
  }

  const toggleFullscreen = useCallback(async () => {
    const player = playerRef.current;
    if (!player) return;
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await (playerContainerRef.current || player).requestFullscreen();
      }
    } catch {
      notify("Fullscreen is unavailable in this browser.");
    }
  }, []);

  const togglePictureInPicture = useCallback(async () => {
    const player = playerRef.current;
    if (!player || !document.pictureInPictureEnabled) {
      notify("Picture-in-Picture is unavailable in this browser.");
      return;
    }
    try {
      if (document.pictureInPictureElement) await document.exitPictureInPicture();
      else await player.requestPictureInPicture();
    } catch {
      notify("Picture-in-Picture could not be started.");
    }
  }, []);

  function toggleWatchLater() {
    if (!user?.id) {
      notify("Please log in to save videos to Watch Later.");
      return;
    }
    const key = `likeup_watch_later_${user.id}`;
    const next = isSavedForLater
      ? watchLaterIds.filter((savedId) => savedId !== String(video.id))
      : [...watchLaterIds, String(video.id)];
    try {
      localStorage.setItem(key, JSON.stringify(next));
      setWatchLaterIds(next);
    } catch {
      notify("Watch Later could not be saved in this browser.");
    }
  }

  async function toggleFollow() {
    if (!user?.id || !video.authorId || video.authorId === user.id) return;
    try { await toggleServerFollow(video.authorId); }
    catch (error) { notify(error.message || "Creator follow status could not be saved."); }
  }

  async function deleteVideo() {
    if (!isOwner || !await confirmAction("Delete this video? This cannot be undone.", {
      title: "Delete video",
      confirmLabel: "Delete video",
      destructive: true,
    })) return;
    try {
      await api.delete(`/posts/${encodeURIComponent(video.id)}`);
      try { onDeletePost?.(video.id); } catch { /* The database deletion has already succeeded. */ }
      navigate("/videos", { replace: true });
    } catch (error) {
      notify(error.message || "Could not delete the video.");
    }
  }

  function navigateVideo(nextVideo) {
    navigate(`/watch/${nextVideo.id}`);
  }

  useEffect(() => {
    function handleKeyDown(event) {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.target instanceof HTMLElement
        && (["INPUT", "TEXTAREA", "SELECT", "BUTTON"].includes(event.target.tagName) || event.target.isContentEditable)) return;
      const player = playerRef.current;
      if (!player) return;
      if (event.code === "Space" || event.key.toLowerCase() === "k") {
        event.preventDefault();
        togglePlayback();
      } else if (event.key.toLowerCase() === "m") {
        toggleMute();
      } else if (event.key.toLowerCase() === "f") {
        toggleFullscreen();
      } else if (event.key.toLowerCase() === "p") {
        togglePictureInPicture();
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        player.currentTime = Math.min(player.duration || Infinity, player.currentTime + 5);
      } else if (event.key === "ArrowLeft") {
        event.preventDefault();
        player.currentTime = Math.max(0, player.currentTime - 5);
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        player.volume = Math.min(1, player.volume + 0.1);
        player.muted = false;
        setVolume(player.volume);
        setIsMuted(false);
      } else if (event.key === "ArrowDown") {
        event.preventDefault();
        player.volume = Math.max(0, player.volume - 0.1);
        player.muted = player.volume === 0;
        setVolume(player.volume);
        setIsMuted(player.muted);
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [video?.id, toggleMute, togglePlayback, toggleFullscreen, togglePictureInPicture]);

  if (!video) {
    return (
      <div className="empty-card">
        <h2>{remoteLoading ? "Loading video…" : "Video Not Found"}</h2>
        <p>{remoteLoading ? "Loading the published video from LikeUp." : remoteVideoState.error || "This video may have been removed or is unavailable."}</p>
        <button className="primary-button" onClick={() => navigate("/videos")}>
          Back to Videos
        </button>
        {!remoteLoading && remoteVideoState.error && <button type="button" className="secondary-button" onClick={() => setRemoteLoadAttempt((count) => count + 1)}>Retry loading video</button>}
      </div>
    );
  }

  function renderComment(item, isReply = false) {
    const replies = comments.filter((entry) => entry.parentCommentId === item.id);
    return (
      <div key={item.id} className={isReply ? "watch-comment-item watch-comment-reply" : "watch-comment-item"}>
        <div className="avatar">{(item.author || "A").charAt(0).toUpperCase()}</div>
        <div className="watch-comment-copy">
          <strong>{item.author || "Likeup User"}</strong>
          {item.username && <small>@{item.username}</small>}
          <p>{item.text}</p>
          {user?.id && (
            <button type="button" className="watch-comment-reply-button" onClick={() => setReplyTo(item)}>
              Reply
            </button>
          )}
        </div>
        {(item.userId === user?.id || isOwner) && (
          <button type="button" className="comment-delete" aria-label="Delete comment" onClick={() => removeComment(item.id)}>
            <Trash2 size={15} />
          </button>
        )}
        {replies.map((reply) => renderComment(reply, true))}
      </div>
    );
  }

  const authorAvatar = video.authorPhoto
    ? <img src={video.authorPhoto} alt="" className="post-avatar-image" />
    : <span>{(video.author || "A").charAt(0).toUpperCase()}</span>;

  return (
    <div className="watch-page">
      <div className="watch-topbar">
        <button className="secondary-button" onClick={() => navigate("/videos")}>
          <ArrowLeft size={18} /> Back to Videos
        </button>
        <h2>Likeup Watch</h2>
      </div>

      <div className="watch-layout">
        <main className="watch-main">
          <div className="watch-player" ref={playerContainerRef}>
            <video
              ref={playerRef}
              key={video.id}
              data-post-id={video.id}
              src={withMediaRetry(video.mediaUrl, playbackRetry)}
              poster={getVideoPosterUrl(video.mediaUrl, video.thumbnailUrl) || undefined}
              playsInline
              muted={isMuted}
              preload="metadata"
              onLoadStart={() => { setIsPlayerLoading(true); setPlaybackError(""); }}
              onLoadedMetadata={(event) => {
                logVideoDiagnostics(`watch:${video.id}`, "loadedmetadata", event.currentTarget);
                setDuration(event.currentTarget.duration || 0);
                setCurrentTime(event.currentTarget.currentTime || 0);
                setAudioTrackCount(typeof event.currentTarget.audioTracks?.length === "number" ? event.currentTarget.audioTracks.length : "unavailable");
                const detected = detectAudioTrackPresence(event.currentTarget);
                if (detected !== null) setAudioState({ videoId: String(video.id), available: detected });
              }}
              onLoadedData={(event) => { logVideoDiagnostics(`watch:${video.id}`, "loadeddata", event.currentTarget); setIsPlayerLoading(false); }}
              onCanPlay={(event) => { logVideoDiagnostics(`watch:${video.id}`, "canplay", event.currentTarget); setIsPlayerLoading(false); setPlaybackError(""); }}
              onWaiting={() => setIsPlayerLoading(true)}
              onPlaying={() => { setIsPlayerLoading(false); setPlaybackError(""); }}
              onError={(event) => { logVideoDiagnostics(`watch:${video.id}`, "error", event.currentTarget); handleVideoError(event); }}
              onTimeUpdate={(event) => setCurrentTime(event.currentTarget.currentTime)}
              onDurationChange={(event) => setDuration(event.currentTarget.duration || 0)}
              onProgress={updateBuffered}
              onSeeking={(event) => setCurrentTime(event.currentTarget.currentTime)}
              onSeeked={(event) => setCurrentTime(event.currentTarget.currentTime)}
              onPlay={(event) => {
                logVideoDiagnostics(`watch:${video.id}`, "play", event.currentTarget);
                pauseOtherVideos(event.currentTarget);
                setHasEnded(false);
                setIsPlaying(true);
                recordWatch();
                if (viewCountedRef.current !== String(video.id)) {
                  viewCountedRef.current = String(video.id);
                  api.post(`/videos/${encodeURIComponent(video.id)}/view`)
                    .then(({ data }) => update({ views: Number(data?.data?.views) || (Number(video.views) || 0) + 1 }))
                    .catch(() => { viewCountedRef.current = ""; });
                }
              }}
              onPause={(event) => { logVideoDiagnostics(`watch:${video.id}`, "pause", event.currentTarget); setIsPlaying(false); }}
              onEnded={(event) => {
                setHasEnded(true);
                setIsPlaying(false);
                setCurrentTime(event.currentTarget.duration || duration);
              }}
              onVolumeChange={(event) => {
                logVideoDiagnostics(`watch:${video.id}`, "volumechange", event.currentTarget);
                setIsMuted(event.currentTarget.muted);
                setVolume(event.currentTarget.volume);
              }}
              onDoubleClick={toggleFullscreen}
            />
            {audioAvailable === false && <span className="watch-no-audio" role="status">This video does not contain an audio track.</span>}
            {showAudioDebug && <output className="watch-audio-debug">muted: {String(isMuted)} · volume: {volume} · hasAudio: {String(audioAvailable ?? "unknown")} · audioTracks: {audioTrackCount}</output>}
            {isPlayerLoading && !playbackError && (
              <div className="watch-video-loading" role="status">Loading video…</div>
            )}
            {playbackError && (
              <div className="watch-video-error" role="alert">
                <p>{playbackError}</p>
                <button type="button" className="secondary-button" onClick={retryPlayback}>Retry playback</button>
              </div>
            )}
            <div className="watch-custom-controls" aria-label="Video controls">
              <button type="button" onClick={togglePlayback} aria-label={isPlaying ? "Pause video" : hasEnded ? "Replay video" : "Play video"} title="Play/Pause (Space)">
                {isPlaying ? <Pause size={17} /> : <Play size={17} />}
              </button>
              <button type="button" onClick={toggleMute} aria-label={isMuted ? "Unmute video" : "Mute video"} title="Mute (M)">
                {isMuted || audioAvailable === false ? <VolumeX size={17} /> : <Volume2 size={17} />}
              </button>
              <input
                className="watch-volume-slider"
                type="range"
                min="0"
                max="1"
                step="0.05"
                value={isMuted ? 0 : volume}
                onChange={changeVolume}
                aria-label="Volume"
              />
              <VideoTimeline currentTime={currentTime} duration={duration} bufferedEnd={bufferedEnd} onSeek={seekTo} className="watch-timeline" />
              <label className="watch-control-select" title="Playback speed">
                <Gauge size={15}/>
                <select value={playbackRate} onChange={changePlaybackRate} aria-label="Playback speed">
                  {[0.5, 0.75, 1, 1.25, 1.5, 2].map((rate) => <option key={rate} value={rate}>{rate}×</option>)}
                </select>
              </label>
              <label className="watch-control-select" title="Quality selector — single uploaded source">
                <select value={quality} onChange={(event) => setQuality(event.target.value)} aria-label="Video quality">
                  <option value="auto">Auto</option>
                  <option value="original">Original</option>
                </select>
              </label>
              <button type="button" onClick={togglePictureInPicture} aria-label="Picture in picture" title="Picture-in-Picture (P)">
                <PictureInPicture size={17}/>
              </button>
              <button type="button" onClick={toggleFullscreen} aria-label="Fullscreen video" title="Fullscreen (F)">
                <Expand size={17}/>
              </button>
            </div>
          </div>
          <p className="watch-keyboard-help">Keyboard: Space/K play/pause · ←/→ seek 5 sec · ↑/↓ volume · M mute · F fullscreen · P PiP</p>

          <section className="watch-video-info">
            <div className="watch-title-row">
              <div>
                <h1>{video.title || video.caption || "Likeup Community Video"}</h1>
                {video.category && <span className="watch-category">{video.category}</span>}
              </div>
              {isOwner && (
                <button type="button" className="watch-delete-button" onClick={deleteVideo}>
                  <Trash2 size={17} /> Delete
                </button>
              )}
            </div>

            <div className="watch-author-row">
              <div className="avatar post-avatar">{authorAvatar}</div>
              <div className="watch-author">
                <strong>{video.author || "Likeup User"}</strong>
                <small>
                  {video.authorUsername ? `@${video.authorUsername} · ` : ""}
                  {video.createdAt ? new Date(video.createdAt).toLocaleString() : "Recently uploaded"}
                </small>
              </div>
              {video.authorId && video.authorId !== user?.id && (
                <button className={`secondary-button watch-follow-button${isFollowing ? " following" : ""}`} onClick={toggleFollow}>
                  <UserPlus size={16}/> {isFollowing ? "Following" : isRequested ? "Requested" : "Follow"}
                </button>
              )}
            </div>

            <div className="watch-actions">
              <button className={isLiked ? "liked" : ""} onClick={toggleLike}>
                <Heart size={20} fill={isLiked ? "currentColor" : "none"} />
                {isLiked ? "Liked" : "Like"} · {likeCount}
              </button>
              <button className={isDisliked ? "disliked" : ""} onClick={toggleDislike}>
                <ThumbsDown size={19} /> Dislike · {dislikeCount}
              </button>
              <button onClick={() => document.getElementById("watch-comments")?.scrollIntoView({ behavior: "smooth" })}>
                <MessageCircle size={20} /> Comment · {comments.length}
              </button>
              <button onClick={handleShare}><Share2 size={20} /> Share</button>
              <button className={isSavedForLater ? "watch-later-active" : ""} onClick={toggleWatchLater}>
                <BookmarkPlus size={19}/> {isSavedForLater ? "Saved" : "Watch Later"}
              </button>
            </div>

            <div className={`watch-description${descriptionExpanded ? " expanded" : " collapsed"}`}>
              <strong>Video Description</strong>
              <p>{video.caption || "Enjoy this video on Likeup!"}</p>
              {(video.caption || "").length > 220 && (
                <button type="button" className="watch-description-toggle" onClick={() => setDescriptionExpanded((expanded) => !expanded)}>
                  {descriptionExpanded ? "Show less" : "Show more"}
                </button>
              )}
            </div>
          </section>

          <section className="card watch-comments" id="watch-comments">
            <h3>Comments ({comments.length})</h3>
            {replyTo && (
              <div className="watch-reply-bar">
                <span>Replying to {replyTo.author || "Likeup User"}: {replyTo.text}</span>
                <button type="button" onClick={() => setReplyTo(null)} aria-label="Cancel reply">×</button>
              </div>
            )}
            <form className="comment-form" onSubmit={addComment}>
              <input
                type="text"
                maxLength={500}
                placeholder={replyTo ? "Write a reply..." : "Write a comment..."}
                value={comment}
                onChange={(event) => setComment(event.target.value)}
              />
              <button type="submit" disabled={!comment.trim()} aria-label="Send comment">
                <Send size={18} />
              </button>
            </form>
            {comments.filter((item) => !item.parentCommentId).map((item) => renderComment(item))}
          </section>
        </main>

        <aside className="watch-related">
          <h3>Related Videos</h3>
          {relatedVideos.length ? relatedVideos.map((item, index) => (
            <button key={item.id} className="related-video" onClick={() => navigateVideo(item)}>
              <div className="related-thumbnail">
                {item.thumbnailUrl
                  ? <img src={item.thumbnailUrl} alt="" />
                  : <video src={item.mediaUrl} preload="metadata" muted />}
                <span><Play size={16} fill="white" /></span>
              </div>
              <div className="related-info">
                <strong>{item.title || item.caption || `Likeup Video ${index + 1}`}</strong>
                <small>{item.author || "Likeup User"} · {item.category || "Video"}</small>
              </div>
            </button>
          )) : <p className="watch-empty-note">No related videos yet.</p>}

          <div className="watch-navigation">
            <button className="secondary-button" onClick={() => currentIndex > 0 && navigateVideo(videos[currentIndex - 1])} disabled={currentIndex <= 0}>
              <ArrowLeft size={17} /> Previous
            </button>
            <button className="primary-button" onClick={() => currentIndex < videos.length - 1 && navigateVideo(videos[currentIndex + 1])} disabled={currentIndex >= videos.length - 1}>
              Next <ArrowRight size={17} />
            </button>
          </div>

          <div className="watch-history">
            <h3>Watch History</h3>
            {watchedVideos.length ? watchedVideos.map((item) => (
              <button key={item.id} className="history-video" onClick={() => navigateVideo(item)}>
                <span>{item.title || item.caption || "Likeup Video"}</span>
                <small>{item.author || "Likeup User"}</small>
              </button>
            )) : <p className="watch-empty-note">Videos you watch appear here.</p>}
          </div>
        </aside>
      </div>
    </div>
  );
}

export default VideoWatch;
