import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import {
  ImagePlus,
  Video,
  Clapperboard,
  WalletCards,
  ArrowUpRight,
  X,
  MapPin,
  BarChart3,
  Plus,
  Search,
  Sparkles,
} from "lucide-react";

import StoryList from "../components/StoryList";
import VideoCard from "../components/VideoCard";
import api from "../utils/api";

const MAX_IMAGES = 10;
const MAX_IMAGE_SIZE = 1024 * 1024;
const MAX_POST_MEDIA_SIZE = 3 * 1024 * 1024;
const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"];

function loadFollowingIds(userId) {
  if (!userId) return [];
  try {
    const stored = JSON.parse(localStorage.getItem(`likeup_following_${userId}`) || "[]");
    return Array.isArray(stored) ? stored.map(String) : [];
  } catch {
    return [];
  }
}

function Home({ posts = [], user, onAddPost, onUpdatePost, onDeletePost }) {
  const location = useLocation();
  const navigate = useNavigate();
  const searchParams = new URLSearchParams(location.search);
  const isExploreView = location.pathname === "/explore" || searchParams.get("view") === "explore";
  const exploreSearch = searchParams.get("search") || "";
  const exploreSort = searchParams.get("sort") === "latest" ? "latest" : "trending";
  const exploreType = searchParams.get("type") || "all";
  const exploreCategory = searchParams.get("category") || "all";
  const [caption, setCaption] = useState("");
  const [selectedImages, setSelectedImages] = useState([]);
  const [locationTag, setLocationTag] = useState("");
  const [pollQuestion, setPollQuestion] = useState("");
  const [pollOptions, setPollOptions] = useState(["", ""]);
  const [showPollEditor, setShowPollEditor] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [postError, setPostError] = useState("");
  const [visiblePostsCount, setVisiblePostsCount] = useState(6);
  const [isFeedLoading, setIsFeedLoading] = useState(true);
  const [, setFollowVersion] = useState(0);
  const [blockedUserIds, setBlockedUserIds] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(`likeup_chat_blocked_${user?.id}`) || "[]");
      return Array.isArray(saved) ? saved.map(String) : [];
    } catch {
      return [];
    }
  });
  const previewUrls = useRef([]);
  const loadMoreRef = useRef(null);

  useEffect(() => {
    function syncBlockedUsers(event) {
      if (event.type === "storage" && event.key !== `likeup_chat_blocked_${user?.id}`) return;
      try {
        const saved = JSON.parse(localStorage.getItem(`likeup_chat_blocked_${user?.id}`) || "[]");
        setBlockedUserIds(Array.isArray(saved) ? saved.map(String) : []);
      } catch {
        setBlockedUserIds([]);
      }
    }
    window.addEventListener("storage", syncBlockedUsers);
    window.addEventListener("likeup-block-change", syncBlockedUsers);
    return () => {
      window.removeEventListener("storage", syncBlockedUsers);
      window.removeEventListener("likeup-block-change", syncBlockedUsers);
    };
  }, [user?.id]);

  useEffect(() => {
    const syncFollowing = (event) => {
      if (event.type === "storage" && event.key !== `likeup_following_${user?.id}`) return;
      if (event.detail?.userId && event.detail.userId !== String(user?.id)) return;
      setFollowVersion((version) => version + 1);
    };
    window.addEventListener("storage", syncFollowing);
    window.addEventListener("likeup-follow-change", syncFollowing);
    window.addEventListener("likeup-follow-state-sync", syncFollowing);
    return () => {
      window.removeEventListener("storage", syncFollowing);
      window.removeEventListener("likeup-follow-change", syncFollowing);
      window.removeEventListener("likeup-follow-state-sync", syncFollowing);
    };
  }, [user?.id]);

  const followingIds = new Set(loadFollowingIds(user?.id));
  const visibleContent = posts
    .filter((post) => {
      const authorId = String(post.authorId || post.userId || "");
      if (blockedUserIds.includes(authorId)) return false;
      if (user?.id && authorId === String(user.id)) return true;
      const audience = post.audience
        || (post.visibility === "private" ? "private" : "public");
      if (audience === "private") return false;
      if (audience === "followers") return followingIds.has(authorId);
      return true;
    });
  const sortedPosts = visibleContent
    .filter((post) => post.type === "post" || post.postType === "post")
    .sort(
    (a, b) => new Date(b.createdAt || b.time || 0).getTime()
      - new Date(a.createdAt || a.time || 0).getTime()
  );
  const normalizedSearch = exploreSearch.trim().toLowerCase();
  const exploreCategories = [...new Set(visibleContent.map((post) => String(post.category || "General").trim()).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b)).slice(0, 8);
  const explorePosts = visibleContent
    .filter((post) => {
      const type = post.postType || post.type || "post";
      const isPhoto = post.mediaType === "image" || (Array.isArray(post.mediaUrls) && post.mediaUrls.length > 0);
      if (exploreType === "photos" && !isPhoto) return false;
      if (exploreType === "videos" && type !== "video") return false;
      if (exploreType === "reels" && type !== "reel") return false;
      return exploreCategory === "all" || String(post.category || "General") === exploreCategory;
    })
    .filter((post) => !normalizedSearch || [
      post.title,
      post.caption,
      post.category,
      post.author,
      post.authorUsername,
      ...(Array.isArray(post.hashtags) ? post.hashtags : []),
    ].some((value) => String(value || "").toLowerCase().includes(normalizedSearch)))
    .sort((a, b) => {
      if (exploreSort === "latest") {
        return new Date(b.createdAt || b.time || 0).getTime()
          - new Date(a.createdAt || a.time || 0).getTime();
      }
      const popularity = (post) => (
        (Array.isArray(post.likedBy) ? post.likedBy.length : Number(post.likes) || 0) * 5
        + (Number(post.views) || 0)
        + (Array.isArray(post.comments) ? post.comments.length : 0) * 2
      );
      return popularity(b) - popularity(a)
        || new Date(b.createdAt || b.time || 0).getTime()
          - new Date(a.createdAt || a.time || 0).getTime();
    });
  const displayedPosts = isExploreView ? explorePosts : sortedPosts;
  const popularCreators = [...visibleContent.reduce((creators, post) => {
    const creatorId = String(post.authorId || post.userId || "");
    if (!creatorId) return creators;
    const creator = creators.get(creatorId) || {
      id: creatorId,
      name: post.author || "LikeUp creator",
      username: post.authorUsername || "",
      photo: post.authorPhoto || "",
      postCount: 0,
      score: 0,
    };
    creator.postCount += 1;
    creator.score += (Number(post.views) || 0) + (Array.isArray(post.likedBy) ? post.likedBy.length : Number(post.likes) || 0) * 5;
    creators.set(creatorId, creator);
    return creators;
  }, new Map()).values()].sort((a, b) => b.score - a.score || b.postCount - a.postCount).slice(0, 5);
  const trendingTagCounts = new Map();
  visibleContent.forEach((post) => {
    const tags = [
      ...(post.caption?.match(/#[\p{L}\p{N}_]+/gu) || []),
      ...(Array.isArray(post.hashtags) ? post.hashtags.map((tag) => `#${String(tag).replace(/^#/, "")}`) : []),
    ];
    [...new Set(tags.map((tag) => tag.toLowerCase()))].forEach((tag) => {
      const existing = trendingTagCounts.get(tag) || { tag, count: 0 };
      existing.count += 1;
      trendingTagCounts.set(tag, existing);
    });
  });
  const trendingTags = [...trendingTagCounts.values()]
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag))
    .slice(0, 6)
    .map(({ tag }) => tag);

  useEffect(() => () => {
    previewUrls.current.forEach((url) => URL.revokeObjectURL(url));
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => setIsFeedLoading(false), 350);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    const sentinel = loadMoreRef.current;
    if (!sentinel || visiblePostsCount >= displayedPosts.length) return undefined;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        setVisiblePostsCount((count) => Math.min(count + 6, displayedPosts.length));
      }
    }, { rootMargin: "250px" });
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [displayedPosts.length, visiblePostsCount]);

  function handleImageSelection(event) {
    const incoming = Array.from(event.target.files || []);
    event.target.value = "";
    if (!incoming.length) return;

    const allFiles = [...selectedImages.map((item) => item.file), ...incoming];
    if (incoming.some((file) => !IMAGE_TYPES.includes(file.type))) {
      setPostError("Choose JPG, PNG, WEBP or GIF images.");
      return;
    }
    if (allFiles.length > MAX_IMAGES) {
      setPostError(`A post can contain up to ${MAX_IMAGES} images.`);
      return;
    }
    if (allFiles.some((file) => file.size > MAX_IMAGE_SIZE)) {
      setPostError("Each image must be no larger than 1 MB.");
      return;
    }
    if (allFiles.reduce((total, file) => total + file.size, 0) > MAX_POST_MEDIA_SIZE) {
      setPostError("Selected images must total no more than 3 MB.");
      return;
    }

    const additions = incoming.map((file) => ({
      file,
      preview: URL.createObjectURL(file),
    }));
    previewUrls.current = [...previewUrls.current, ...additions.map((item) => item.preview)];
    setSelectedImages((current) => [...current, ...additions]);
    setPostError("");
  }

  function removeImage(preview) {
    URL.revokeObjectURL(preview);
    previewUrls.current = previewUrls.current.filter((url) => url !== preview);
    setSelectedImages((current) => current.filter((item) => item.preview !== preview));
  }

  async function publishPost(event) {
    event.preventDefault();
    setPostError("");

    if (!user?.id || user.isGuest) {
      setPostError("Sign in or create an account to publish a post.");
      return;
    }
    const validPollOptions = pollOptions.map((option) => option.trim()).filter(Boolean);
    if (!selectedImages.length && !caption.trim()
      && !(pollQuestion.trim() && validPollOptions.length >= 2)) {
      setPostError("Write a caption, select a photo or add a poll.");
      return;
    }
    if (pollQuestion.trim() && validPollOptions.length < 2) {
      setPostError("A poll needs a question and at least two options.");
      return;
    }
    if (typeof onAddPost !== "function") {
      setPostError("Post service is not connected.");
      return;
    }

    setPublishing(true);
    try {
      const formData = new FormData();
      selectedImages.forEach(({ file }) => formData.append("files", file, file.name));
      formData.append("postType", "post");
      formData.append("caption", caption.trim());
      formData.append("title", "");
      formData.append("visibility", "public");
      formData.append("location", locationTag.trim());
      formData.append("category", "General");
      formData.append("hashtags", (caption.match(/#[\p{L}\p{N}_]+/gu) || []).join(" "));
      if (pollQuestion.trim()) {
        formData.append("poll", JSON.stringify({
          question: pollQuestion.trim(),
          options: validPollOptions.map((text) => ({ text })),
        }));
      }

      const { data } = await api.post("/posts", formData, {
        headers: { "Content-Type": undefined },
      });
      const savedPost = data?.data;
      if (!savedPost?._id) throw new Error("The server did not return the saved post.");
      const media = (savedPost.media || []).map((item) => ({
        type: item.resourceType || "image",
        url: item.url,
        publicId: item.publicId,
        thumbnailUrl: item.thumbnailUrl || "",
      }));
      const mediaUrls = media.filter((item) => item.type === "image").map((item) => item.url);

      onAddPost({
        id: String(savedPost._id),
        author: savedPost.author?.name || user.name || "Likeup User",
        authorUsername: savedPost.author?.username || user.username || "",
        authorPhoto: savedPost.author?.profilePhoto || user.profilePhoto || "",
        authorId: String(savedPost.author?._id || user.id),
        title: "",
        caption: savedPost.caption || caption.trim(),
        location: savedPost.location || locationTag.trim(),
        poll: savedPost.poll?.question ? {
          question: savedPost.poll.question,
          options: (savedPost.poll.options || []).map((option) => ({
            id: String(option._id || ""),
            text: option.text,
            votes: (option.votes || []).map(String),
          })),
        } : null,
        mediaUrl: media[0]?.url || "",
        mediaUrls,
        mediaType: media[0]?.type || "text",
        postType: "post",
        category: "General",
        media,
        visibility: savedPost.visibility || "public",
        likes: savedPost.likes || 0,
        likedBy: (savedPost.likedBy || []).map(String),
        comments: savedPost.comments || [],
        savedBy: [],
        createdAt: Date.now(),
      });

      selectedImages.forEach((item) => URL.revokeObjectURL(item.preview));
      previewUrls.current = [];
      setSelectedImages([]);
      setCaption("");
      setLocationTag("");
      setPollQuestion("");
      setPollOptions(["", ""]);
      setShowPollEditor(false);
    } catch (error) {
      setPostError(error.message || "Publishing failed. Please try again.");
    } finally {
      setPublishing(false);
    }
  }

  useEffect(() => {
    const postId = new URLSearchParams(location.search).get("post");
    if (!postId) return undefined;

    const frame = window.requestAnimationFrame(() => {
      const postElement = document.getElementById(`post-${postId}`);
      if (!postElement) return;
      postElement.scrollIntoView({ behavior: "smooth", block: "center" });
      postElement.classList.add("post-highlight");
      window.setTimeout(() => postElement.classList.remove("post-highlight"), 1800);
    });

    return () => window.cancelAnimationFrame(frame);
  }, [location.search]);

  return (
    <div className="page-section">

      <section className="hero-card">
        <p className="eyebrow">WELCOME TO YOUR COMMUNITY</p>
        <h1>Welcome to Likeup 🚀</h1>
        <p>Connect, Create, Share and Discover.</p>

        <Link to="/create" className="primary-button">
          <ImagePlus size={18} />
          Create Post
        </Link>
      </section>

      <Link to="/payments" className="payments-front-card">
        <span className="payments-front-icon"><WalletCards size={28} /></span>
        <span className="payments-front-copy">
          <strong>Likeup Payments</strong>
          <small>Send, receive and manage payments</small>
        </span>
        <span className="payments-front-action">
          Open Payments <ArrowUpRight size={17} />
        </span>
      </Link>

      {/* Stories */}

      <section className="card">
        <StoryList posts={visibleContent} user={user} />
      </section>

      {user?.id ? (
        <form className="card create-form" onSubmit={publishPost}>
          <div className="post-header">
            <div className="avatar post-avatar">
              {user.profilePhoto ? (
                <img src={user.profilePhoto} alt="" className="post-avatar-image" />
              ) : (
                <span>{(user.name || "Y").charAt(0).toUpperCase()}</span>
              )}
            </div>
            <div className="post-author">
              <strong>{user.name || "Your profile"}</strong>
              {user.username && <small>@{user.username}</small>}
            </div>
          </div>

          <label className="field-label" htmlFor="home-post-caption">
            Caption / Description
          </label>
          <textarea
            id="home-post-caption"
            rows={3}
            maxLength={2000}
            value={caption}
            onChange={(event) => setCaption(event.target.value)}
            placeholder="What's on your mind?"
          />
          <p className="muted">{caption.length}/2000</p>
          <label className="field-label" htmlFor="home-post-location">
            <MapPin size={16} /> Location (optional)
          </label>
          <input
            id="home-post-location"
            className="create-text-input"
            value={locationTag}
            onChange={(event) => setLocationTag(event.target.value)}
            maxLength={100}
            placeholder="Add a location"
          />
          <p className="muted">Use #hashtags and @mentions in your caption.</p>

          {showPollEditor ? (
            <section className="home-poll-editor" aria-label="Create a poll">
              <div className="home-poll-editor-heading">
                <strong><BarChart3 size={17} /> Add a poll</strong>
                <button type="button" onClick={() => { setShowPollEditor(false); setPollQuestion(""); setPollOptions(["", ""]); }}>
                  <X size={17} /> Remove poll
                </button>
              </div>
              <input
                value={pollQuestion}
                onChange={(event) => setPollQuestion(event.target.value)}
                maxLength={180}
                placeholder="Ask a question..."
                aria-label="Poll question"
              />
              {pollOptions.map((option, index) => (
                <div className="home-poll-option-input" key={index}>
                  <input
                    value={option}
                    onChange={(event) => setPollOptions((current) => current.map((item, itemIndex) => (
                      itemIndex === index ? event.target.value : item
                    )))}
                    maxLength={100}
                    placeholder={`Option ${index + 1}`}
                    aria-label={`Poll option ${index + 1}`}
                  />
                  {pollOptions.length > 2 && (
                    <button type="button" onClick={() => setPollOptions((current) => current.filter((_, itemIndex) => itemIndex !== index))} aria-label={`Remove option ${index + 1}`}>
                      <X size={16} />
                    </button>
                  )}
                </div>
              ))}
              {pollOptions.length < 4 && (
                <button type="button" className="home-poll-add-option" onClick={() => setPollOptions((current) => [...current, ""])}>
                  <Plus size={15} /> Add option
                </button>
              )}
            </section>
          ) : (
            <button type="button" className="home-add-poll" onClick={() => setShowPollEditor(true)}>
              <BarChart3 size={17} /> Add Poll
            </button>
          )}

          {selectedImages.length > 0 && (
            <div className="create-media-grid">
              {selectedImages.map(({ file, preview }, index) => (
                <div className="create-media-preview" key={preview}>
                  <img src={preview} alt={`Selected image ${index + 1}`} />
                  <button
                    type="button"
                    className="remove-preview"
                    aria-label={`Remove ${file.name}`}
                    onClick={() => removeImage(preview)}
                  >
                    <X size={18} />
                  </button>
                  <small>{file.name}</small>
                </div>
              ))}
            </div>
          )}

          <div className="form-footer">
            <label className="secondary-button">
              <ImagePlus size={18} />
              Add photos ({selectedImages.length}/{MAX_IMAGES})
              <input
                type="file"
                accept={IMAGE_TYPES.join(",")}
                multiple
                hidden
                onChange={handleImageSelection}
              />
            </label>
            <button type="submit" className="primary-button" disabled={publishing}>
              {publishing ? "Publishing..." : "Publish Post"}
            </button>
          </div>
          <p className="notice">Up to 10 photos · 1 MB each · 3 MB total.</p>
          {postError && <div className="auth-message auth-error">{postError}</div>}
        </form>
      ) : (
        <section className="card">
          <p>Log in to share a post with your community.</p>
          <Link to="/login" className="primary-button">Log in to post</Link>
        </section>
      )}

      {/* Create shortcuts */}

      <div className="card home-create-shortcuts">

        <Link to="/create">
          <ImagePlus size={20} />
          Create Post
        </Link>

        <Link to="/create">
          <Video size={20} />
          Upload Video
        </Link>

        <Link to="/create">
          <Clapperboard size={20} />
          Create Reel
        </Link>

      </div>

      {/* Published Posts */}

      <nav className="home-feed-tabs" aria-label="Feed view">
        <Link
          to="/"
          className={`home-feed-tab${!isExploreView ? " active" : ""}`}
          aria-current={!isExploreView ? "page" : undefined}
        >
          For you
        </Link>
        <Link
          to="/?view=explore"
          className={`home-feed-tab${isExploreView ? " active" : ""}`}
          aria-current={isExploreView ? "page" : undefined}
        >
          <ArrowUpRight size={16}/> Explore &amp; Trending
        </Link>
      </nav>

      {isExploreView && (
        <section className="card home-explore-panel" aria-label="Explore trending content">
          <div className="home-explore-heading">
            <div>
              <p className="eyebrow">DISCOVER LIKEUP</p>
              <h2>Explore &amp; Trending</h2>
            </div>
            <div className="home-explore-sort" role="group" aria-label="Sort explore content">
              <Link
                to={`/?view=explore&sort=trending${exploreSearch ? `&search=${encodeURIComponent(exploreSearch)}` : ""}`}
                className={exploreSort === "trending" ? "active" : ""}
              >
                Trending
              </Link>
              <Link
                to={`/?view=explore&sort=latest${exploreSearch ? `&search=${encodeURIComponent(exploreSearch)}` : ""}`}
                className={exploreSort === "latest" ? "active" : ""}
              >
                Latest
              </Link>
            </div>
          </div>
          <form className="home-explore-search" onSubmit={(event) => {
            event.preventDefault();
            const query = String(new FormData(event.currentTarget).get("search") || "").trim();
            navigate(`/explore${query ? `?search=${encodeURIComponent(query)}` : ""}`);
          }}>
            <Search size={18}/>
            <input type="search" name="search" defaultValue={exploreSearch} placeholder="Search posts, creators, hashtags" aria-label="Search Explore" />
            <button type="submit">Search</button>
          </form>
          <div className="home-explore-discovery-links" aria-label="Explore media">
            <Link to="/videos"><Video size={17}/> Discover videos <ArrowUpRight size={14}/></Link>
            <Link to="/reels"><Clapperboard size={17}/> Explore Reels <ArrowUpRight size={14}/></Link>
          </div>
          <div className="home-explore-filters" role="group" aria-label="Filter Explore by content type">
            {[{ id: "all", label: "All" }, { id: "photos", label: "Photos" }, { id: "videos", label: "Videos" }, { id: "reels", label: "Reels" }].map((filter) => (
              <Link key={filter.id} to={`/explore?type=${filter.id}${exploreSearch ? `&search=${encodeURIComponent(exploreSearch)}` : ""}${exploreCategory !== "all" ? `&category=${encodeURIComponent(exploreCategory)}` : ""}`} className={exploreType === filter.id ? "active" : ""}>{filter.label}</Link>
            ))}
          </div>
          {exploreCategories.length > 0 && (
            <div className="home-explore-categories" aria-label="Trending content categories">
              <button type="button" className={exploreCategory === "all" ? "active" : ""} onClick={() => navigate(`/explore?type=${exploreType}`)}>All categories</button>
              {exploreCategories.map((category) => (
                <button type="button" key={category} className={exploreCategory === category ? "active" : ""} onClick={() => navigate(`/explore?type=${exploreType}&category=${encodeURIComponent(category)}${exploreSearch ? `&search=${encodeURIComponent(exploreSearch)}` : ""}`)}>{category}</button>
              ))}
            </div>
          )}
          {exploreSearch && (
            <p className="home-explore-query">
              Results for <strong>{exploreSearch}</strong>
              <Link to="/?view=explore" aria-label="Clear content search"><X size={15}/></Link>
            </p>
          )}
          {trendingTags.length > 0 && (
            <div className="home-trending-tags" aria-label="Trending hashtags">
              {trendingTags.map((tag) => (
                <Link
                  to={`/?view=explore&search=${encodeURIComponent(tag)}`}
                  key={tag.toLowerCase()}
                >
                  {tag}
                </Link>
              ))}
            </div>
          )}
          {popularCreators.length > 0 && (
            <div className="home-popular-creators">
              <div><p className="eyebrow"><Sparkles size={14}/> COMMUNITY PICKS</p><h3>Popular creators</h3></div>
              <div className="home-popular-creators-grid">
                {popularCreators.map((creator) => (
                  <Link to={creator.username ? `/user/${encodeURIComponent(creator.username)}` : `/profile?user=${encodeURIComponent(creator.id)}`} key={creator.id}>
                    <span className="home-popular-creator-avatar">{creator.photo ? <img src={creator.photo} alt=""/> : creator.name.charAt(0).toUpperCase()}</span>
                    <span><strong>{creator.name}</strong><small>@{creator.username || "likeup"} · {creator.postCount} posts</small></span>
                    <ArrowUpRight size={15}/>
                  </Link>
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      <div className="section-heading">
        <h2>{isExploreView ? "Discover content" : "LikeUp Post Feed"}</h2>
        <span className="muted">
          {displayedPosts.length} {displayedPosts.length === 1 ? "item" : "items"}
        </span>
      </div>

      {displayedPosts.length === 0 ? (

        <div className="empty-card">
          <ImagePlus size={42} />
          <h2>{isFeedLoading ? "Loading your feed…" : exploreSearch ? "No matching content" : "No Posts Yet"}</h2>
          <p>
            {isFeedLoading
              ? "Finding the latest posts from your community."
              : exploreSearch
                ? "Try another search term or explore the latest community posts."
                : "Create your first post and it will appear here."}
          </p>

          {!isFeedLoading && !exploreSearch && (
            <Link to="/create" className="primary-button">
              Create Your First Post
            </Link>
          )}
        </div>

      ) : (

        <>
        {isFeedLoading && (
          <div className="feed-skeleton" aria-label="Loading posts">
            <span />
            <span />
            <span />
          </div>
        )}
        <div className={isExploreView ? "videos-feed videos-grid home-explore-results" : undefined}>
        {displayedPosts.slice(0, visiblePostsCount).map((post) => (
          <VideoCard
            key={post.id}
            post={post}
            user={user}
            onUpdatePost={onUpdatePost}
            onDeletePost={onDeletePost}
          />
        ))}
        </div>
        {visiblePostsCount < displayedPosts.length && (
          <div ref={loadMoreRef} className="feed-load-more" aria-live="polite">
            Loading more posts…
          </div>
        )}
        </>

      )}

    </div>
  );
}

export default Home;
