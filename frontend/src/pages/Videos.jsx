import { notify } from "../utils/feedback";
import { useEffect, useMemo, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { BookmarkPlus, Clapperboard, Play, Search, LayoutGrid, List } from "lucide-react";
import VideoCard from "../components/VideoCard";
import api from "../utils/api";
import { databasePostToContent } from "../utils/postMapper";
import { getVideoPosterUrl } from "../utils/media";

const CATEGORIES = [
  "Education",
  "Entertainment",
  "Technology",
  "Gaming",
  "Music",
  "Sports",
  "News",
];

function loadHistory(key) {
  try {
    const history = JSON.parse(localStorage.getItem(key) || "[]");
    return Array.isArray(history) ? history : [];
  } catch {
    return [];
  }
}

function loadWatchLater(key) {
  try {
    const savedIds = JSON.parse(localStorage.getItem(key) || "[]");
    return Array.isArray(savedIds) ? savedIds.map(String) : [];
  } catch {
    return [];
  }
}

function Videos({ posts = [], user, onUpdatePost, onDeletePost }) {
  const location = useLocation();
  const navigate = useNavigate();
  const [searchState, setSearchState] = useState(() => ({
    locationSearch: location.search,
    value: new URLSearchParams(location.search).get("search") || "",
  }));
  const search = searchState.locationSearch === location.search
    ? searchState.value
    : new URLSearchParams(location.search).get("search") || "";
  const setSearch = (value) => setSearchState({ locationSearch: location.search, value });
  const [category, setCategory] = useState("All");
  const [discoveryTab, setDiscoveryTab] = useState("Trending");
  const [sortState, setSortState] = useState(() => ({
    locationSearch: location.search,
    value: new URLSearchParams(location.search).get("sort") === "popular" ? "popular" : "latest",
  }));
  const sortBy = sortState.locationSearch === location.search
    ? sortState.value
    : new URLSearchParams(location.search).get("sort") === "popular" ? "popular" : "latest";
  const setSortBy = (value) => setSortState({ locationSearch: location.search, value });
  const [layout, setLayout] = useState("grid");
  const [isLoading, setIsLoading] = useState(true);
  const [feedRetry, setFeedRetry] = useState(0);
  const [remoteFeed, setRemoteFeed] = useState({ loaded: false, items: [], page: 0, pages: 1, error: "" });
  const [pagination, setPagination] = useState({ key: "", count: 8 });
  const historyKey = `likeup_watch_history_${user?.id || "guest"}`;
  const watchLaterKey = `likeup_watch_later_${user?.id || "guest"}`;
  const history = useMemo(() => loadHistory(historyKey), [historyKey]);
  const [watchLaterIds, setWatchLaterIds] = useState(() => loadWatchLater(watchLaterKey));
  const showWatchLater = new URLSearchParams(location.search).get("watchLater") === "1";

  async function deleteVideoPost(id) {
    await api.delete(`/posts/${encodeURIComponent(id)}`);
    setRemoteFeed((current) => ({ ...current, items: current.items.filter((item) => item.id !== String(id)) }));
    try { onDeletePost?.(id); } catch { /* The database deletion has already succeeded. */ }
  }

  function toggleWatchLaterView() {
    const params = new URLSearchParams(location.search);
    if (showWatchLater) params.delete("watchLater");
    else params.set("watchLater", "1");
    const nextSearch = params.toString();
    navigate({ pathname: location.pathname, search: nextSearch ? `?${nextSearch}` : "" });
  }

  const allVideos = useMemo(() => (remoteFeed.loaded ? remoteFeed.items : posts).filter((post) => {
    const isVideo = post.type === "video"
      || post.postType === "video"
      || (!post.type && !post.postType && post.mediaType === "video");
    const isVisible = post.visibility !== "private"
      || (post.authorId || post.userId) === user?.id;
    return isVideo && isVisible;
  }), [posts, remoteFeed.items, remoteFeed.loaded, user?.id]);

  useEffect(() => {
    let active = true;
    setIsLoading(true);
    api.get("/videos", { params: { page: 1, limit: 50 } })
      .then(({ data }) => {
        if (!active) return;
        const items = (Array.isArray(data?.data) ? data.data : []).filter((post) => post?._id).map(databasePostToContent);
        setRemoteFeed({ loaded: true, items, page: data?.pagination?.page || 1, pages: data?.pagination?.pages || 1, error: "" });
      })
      .catch((error) => {
        if (active) setRemoteFeed((current) => ({ ...current, loaded: false, error: error.response?.data?.message || "Videos could not be loaded. Check your connection and retry." }));
      })
      .finally(() => { if (active) setIsLoading(false); });
    return () => { active = false; };
  }, [feedRetry]);

  const rankedVideos = useMemo(() => [...allVideos].sort((a, b) => {
    const score = (video) => (Number(video.views) || 0)
      + (Array.isArray(video.likedBy) ? video.likedBy.length : Number(video.likes) || 0) * 5;
    return score(b) - score(a);
  }), [allVideos]);

  const videoPosts = useMemo(() => allVideos.filter((post) => {
    const query = search.trim().toLowerCase();
    const matchesSearch = [
      post.title,
      post.caption,
      post.author,
      post.authorUsername,
      post.category,
    ].some((value) => (value || "").toLowerCase().includes(query));
    const matchesCategory = category === "All" || post.category === category;
    const matchesWatchLater = !showWatchLater || watchLaterIds.includes(String(post.id));
    return matchesSearch && matchesCategory && matchesWatchLater;
  }).sort((a, b) => sortBy === "popular"
    ? ((Number(b.views) || 0) + (Array.isArray(b.likedBy) ? b.likedBy.length : Number(b.likes) || 0) * 5)
      - ((Number(a.views) || 0) + (Array.isArray(a.likedBy) ? a.likedBy.length : Number(a.likes) || 0) * 5)
    : new Date(b.createdAt || b.time || 0).getTime() - new Date(a.createdAt || a.time || 0).getTime()),
  [allVideos, search, category, showWatchLater, watchLaterIds, sortBy]);
  const paginationKey = `${category}\u0000${search}\u0000${showWatchLater}\u0000${sortBy}`;
  const visibleCount = pagination.key === paginationKey ? pagination.count : 8;
  const visibleVideos = videoPosts.slice(0, visibleCount);

  const historyVideos = history
    .map((item) => posts.find((post) => String(post.id) === String(item.id)))
    .filter((post) => post && (
      post.type === "video"
      || post.postType === "video"
      || (!post.type && !post.postType && post.mediaType === "video")
    ) && (post.visibility !== "private" || (post.authorId || post.userId) === user?.id))
    .slice(0, 5);
  const relatedCategory = category !== "All" ? category : videoPosts[0]?.category;
  const relatedVideos = videoPosts
    .filter((post) => post.category === relatedCategory)
    .slice(0, 3);
  const recommendedVideos = allVideos
    .filter((video) => video.category === (category === "All" ? videoPosts[0]?.category : category))
    .slice(0, 3);
  const discoveryItems = {
    Trending: rankedVideos.slice(0, 3),
    Recommended: recommendedVideos,
    History: historyVideos.slice(0, 3),
    Related: relatedVideos.slice(0, 3),
  }[discoveryTab];

  function toggleWatchLater(videoId) {
    const normalizedId = String(videoId);
    const nextIds = watchLaterIds.includes(normalizedId)
      ? watchLaterIds.filter((id) => id !== normalizedId)
      : [...watchLaterIds, normalizedId];
    try {
      localStorage.setItem(watchLaterKey, JSON.stringify(nextIds));
      setWatchLaterIds(nextIds);
    } catch {
      notify("Watch Later could not be saved in this browser.");
    }
  }

  return (
    <div className="page-section">
      <p className="eyebrow">WATCH AND DISCOVER</p>
      <h1>Likeup Videos</h1>
      <p className="muted">Published videos from your community appear here.</p>
      <Link to="/create?type=video" className="secondary-button">
        <Clapperboard size={18} /> Create a Video
      </Link>
      <button
        type="button"
        className={`secondary-button videos-watch-later-toggle${showWatchLater ? " active" : ""}`}
        onClick={toggleWatchLaterView}
      >
        <BookmarkPlus size={18} />
        {showWatchLater ? "Show All Videos" : `Watch Later (${watchLaterIds.length})`}
      </button>

      {allVideos.length > 0 && (
        <section className="videos-discovery-strip" aria-label="Video discovery">
          <div className="videos-discovery-header">
            <h2>Discover videos</h2>
            <div className="videos-discovery-tabs" role="tablist" aria-label="Video collections">
              {["Trending", "Recommended", "History", "Related"].map((tab) => (
                <button
                  type="button"
                  key={tab}
                  role="tab"
                  aria-selected={discoveryTab === tab}
                  className={discoveryTab === tab ? "active" : ""}
                  onClick={() => setDiscoveryTab(tab)}
                >{tab}</button>
              ))}
            </div>
          </div>
          {discoveryItems.length ? (
            <div className="videos-discovery-row">
              {discoveryItems.map((video) => (
                <button key={video.id} type="button" className="videos-discovery-item" onClick={() => navigate(`/watch/${video.id}`)}>
                  <span className="videos-discovery-thumb">
                    {getVideoPosterUrl(video.mediaUrl, video.thumbnailUrl)
                      ? <img src={getVideoPosterUrl(video.mediaUrl, video.thumbnailUrl)} alt="" loading="lazy" />
                      : <video src={video.mediaUrl} preload="none" muted />}
                    <span className="videos-discovery-play"><Play size={15} fill="currentColor" /></span>
                  </span>
                  <span className="videos-discovery-copy">
                    <strong>{video.title || video.caption || "Likeup Video"}</strong>
                    <small>{video.author || "Likeup User"} · {video.category || "Video"}</small>
                  </span>
                </button>
              ))}
            </div>
          ) : <p className="videos-discovery-empty">No videos in {discoveryTab.toLowerCase()} yet.</p>}
        </section>
      )}

      <div className="video-search">
        <Search size={18} />
        <input
          placeholder="Search uploaded videos..."
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          aria-label="Search uploaded videos"
          list="video-search-suggestions"
        />
        <datalist id="video-search-suggestions">
          {[...new Set(allVideos.flatMap((video) => [video.title, video.author, video.category]).filter(Boolean))]
            .slice(0, 20)
            .map((suggestion) => <option key={suggestion} value={suggestion} />)}
        </datalist>
      </div>
      {search.trim() && (
        <div className="video-search-suggestions" aria-label="Search suggestions">
          <span>Suggestions</span>
          {[...new Set(allVideos.flatMap((video) => [video.title, video.author, video.category]).filter((value) => (
            value.toLowerCase().includes(search.trim().toLowerCase())
          )))].slice(0, 5).map((suggestion) => (
            <button type="button" key={suggestion} onClick={() => setSearch(suggestion)}>{suggestion}</button>
          ))}
        </div>
      )}

      <div className="video-categories">
        {["All", ...CATEGORIES].map((item) => (
          <button
            type="button"
            key={item}
            className={category === item ? "video-category active" : "video-category"}
            onClick={() => setCategory(item)}
          >
            {item}
          </button>
        ))}
      </div>

      <div className="videos-toolbar">
        <label>
          Sort videos
          <select value={sortBy} onChange={(event) => setSortBy(event.target.value)}>
            <option value="latest">Latest</option>
            <option value="popular">Popular</option>
          </select>
        </label>
        <div className="videos-layout-toggle" aria-label="Video layout">
          <button type="button" className={layout === "list" ? "active" : ""} onClick={() => setLayout("list")} aria-label="List view">
            <List size={17} />
          </button>
          <button type="button" className={layout === "grid" ? "active" : ""} onClick={() => setLayout("grid")} aria-label="Grid view">
            <LayoutGrid size={17} />
          </button>
        </div>
      </div>

      <div className={`videos-feed${layout === "grid" ? " videos-grid" : ""}`}>
        {isLoading && (
          <div className="videos-loading-skeleton" aria-label="Loading videos">
            <span /><span /><span />
          </div>
        )}
        {videoPosts.length === 0 ? (
          <div className="empty-card">
            <h2>{isLoading
              ? "Loading videos…"
              : showWatchLater
              ? "No Videos in Watch Later"
              : allVideos.length > 0
                ? "No Videos Match"
                : "No Uploaded Videos Yet"}
            </h2>
            <p>
              {isLoading
                ? "Finding published videos from your community."
                : showWatchLater
                ? "Save a video to your Watch Later list to find it here."
                : allVideos.length > 0
                  ? "Try another search or category."
                  : "Published videos will appear here. Upload from the Create page."}
            </p>
            {allVideos.length === 0 && (
              <Link to="/create?type=video" className="primary-button">Go to Create Video</Link>
            )}
          </div>
        ) : visibleVideos.map((post) => (
          <VideoCard
            key={post.id}
            post={post}
            user={user}
            onUpdatePost={(id, patch) => {
              setRemoteFeed((current) => ({ ...current, items: current.items.map((item) => item.id === String(id) ? { ...item, ...patch } : item) }));
              try { onUpdatePost?.(id, patch); } catch { /* VideoCard persists supported interactions through the API. */ }
            }}
            onDeletePost={deleteVideoPost}
            videoFeed
            isWatchLater={watchLaterIds.includes(String(post.id))}
            onToggleWatchLater={toggleWatchLater}
          />
        ))}
      </div>
      {remoteFeed.error && (
        <div className="feed-sync-error" role="alert">
          <span>{remoteFeed.error}</span>
          <button type="button" className="secondary-button" onClick={() => setFeedRetry((count) => count + 1)}>Retry</button>
        </div>
      )}
      {(visibleCount < videoPosts.length || (remoteFeed.loaded && remoteFeed.page < remoteFeed.pages)) && (
        <button
          type="button"
          className="secondary-button videos-load-more"
          disabled={isLoading}
          onClick={async () => {
            if (visibleCount < videoPosts.length) {
              setPagination({ key: paginationKey, count: visibleCount + 8 });
              return;
            }
            const nextPage = remoteFeed.page + 1;
            setIsLoading(true);
            try {
              const { data } = await api.get("/videos", { params: { page: nextPage, limit: 50 } });
              const items = (Array.isArray(data?.data) ? data.data : []).filter((post) => post?._id).map(databasePostToContent);
              setRemoteFeed((current) => ({
                loaded: true,
                items: [...current.items, ...items.filter((item) => !current.items.some((existing) => existing.id === item.id))],
                page: data?.pagination?.page || nextPage,
                pages: data?.pagination?.pages || current.pages,
                error: "",
              }));
              setPagination({ key: paginationKey, count: visibleCount + 8 });
            } catch (error) {
              setRemoteFeed((current) => ({ ...current, error: error.response?.data?.message || "More videos could not be loaded." }));
            } finally { setIsLoading(false); }
          }}
        >
          {isLoading ? "Loading videos…" : "Load more videos"}
        </button>
      )}
    </div>
  );
}

export default Videos;
