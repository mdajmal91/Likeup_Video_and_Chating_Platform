import { useEffect, useMemo, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import {
  ArrowUpRight,
  Bookmark,
  Camera,
  Check,
  Copy,
  Edit,
  Eye,
  Flag,
  Grid3X3,
  Heart,
  LockKeyhole,
  MapPin,
  MoreVertical,
  Play,
  Settings,
  Share2,
  Shield,
  UserPlus,
  Users,
  UserRound,
  Video,
  X,
} from "lucide-react";
import VideoCard from "../components/VideoCard";
import { useAuth } from "../context/AuthContext";
import api from "../utils/api";
import useFollow from "../hooks/useFollow";

const PROFILE_TABS = [
  { id: "posts", label: "Posts", icon: Grid3X3 },
  { id: "photos", label: "Photos", icon: Camera },
  { id: "videos", label: "Videos", icon: Video },
  { id: "reels", label: "Reels", icon: Play },
  { id: "liked", label: "Liked", icon: Heart },
  { id: "saved", label: "Saved", icon: Bookmark },
];

const IMAGE_MAX_SIZE = 512 * 1024;
const COVER_MAX_SIZE = 1024 * 1024;

function readImage(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error(`Could not read ${file.name}.`));
    reader.readAsDataURL(file);
  });
}

function readFollowingIds(userId, account) {
  const following = new Set((account?.following || []).map(String));
  if (!userId) return following;
  try {
    const saved = JSON.parse(localStorage.getItem(`likeup_following_${userId}`) || "[]");
    if (Array.isArray(saved)) saved.forEach((id) => following.add(String(id)));
  } catch {
    return following;
  }
  return following;
}

function getContentType(post) {
  return post.type || post.postType || (post.mediaType === "video" ? "video" : "post");
}

function createEditForm(user) {
  return {
    name: user?.name || "",
    username: user?.username || "",
    bio: user?.bio || "",
    location: user?.location || "",
    website: user?.website || "",
    profilePhoto: user?.profilePhoto || "",
    coverPhoto: user?.coverPhoto || "",
    isPrivate: Boolean(user?.isPrivate),
  };
}

function Profile({ posts = [], user, onUpdatePost, onDeletePost }) {
  const { updateProfile } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const queryUserId = new URLSearchParams(location.search).get("user");
  const settingsRequested = new URLSearchParams(location.search).get("settings") === "1";
  const [accounts, setAccounts] = useState([]);
  const [accountsLoading, setAccountsLoading] = useState(true);
  const [accountError, setAccountError] = useState("");
  const [remoteProfileState, setRemoteProfileState] = useState(() => ({ id: queryUserId || "", data: null, loading: Boolean(queryUserId), error: "" }));
  const { followingIds, requestedIds, toggleFollow } = useFollow(user?.id, user?.following || []);
  const [blockedIds, setBlockedIds] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(`likeup_chat_blocked_${user?.id}`) || "[]");
      return Array.isArray(saved) ? saved.map(String) : [];
    } catch {
      return [];
    }
  });
  const [activeTabState, setActiveTabState] = useState(() => {
    const requestedTab = new URLSearchParams(location.search).get("tab");
    return {
      search: location.search,
      tab: PROFILE_TABS.some(({ id }) => id === requestedTab) ? requestedTab : "posts",
    };
  });
  const requestedTab = new URLSearchParams(location.search).get("tab");
  const activeTab = activeTabState.search === location.search
    ? activeTabState.tab
    : PROFILE_TABS.some(({ id }) => id === requestedTab) ? requestedTab : "posts";
  const [showEditProfileState, setShowEditProfile] = useState(false);
  const [showProfileMenu, setShowProfileMenu] = useState(false);
  const [showProfilePreview, setShowProfilePreview] = useState(false);
  const [showPeopleList, setShowPeopleList] = useState("");
  const [peopleSearch, setPeopleSearch] = useState("");
  const [profileStatus, setProfileStatus] = useState("");
  const [profileError, setProfileError] = useState("");
  const [copyStatus, setCopyStatus] = useState("");
  const [editForm, setEditForm] = useState(() => createEditForm(user));
  const [savingProfile, setSavingProfile] = useState(false);
  const [showReportProfile, setShowReportProfile] = useState(false);
  const [showBlockProfile, setShowBlockProfile] = useState(false);
  const [profileReportReason, setProfileReportReason] = useState("Spam");
  const [moderationStatus, setModerationStatus] = useState("");

  useEffect(() => {
    let active = true;
    api.get("/chat/users")
      .then(({ data }) => {
        if (!active) return;
        const directory = (data?.data || []).map((account) => ({ ...account, id: String(account.id) }));
        setAccounts([...directory, ...(user?.id ? [{ ...user, id: String(user.id) }] : [])]);
        setAccountError("");
      })
      .catch((error) => { if (active) setAccountError(error.message || "People could not be loaded."); })
      .finally(() => { if (active) setAccountsLoading(false); });
    return () => { active = false; };
  }, [user]);

  useEffect(() => {
    if (!queryUserId || String(queryUserId) === String(user?.id)) return undefined;
    let active = true;
    api.get(`/chat/users/${encodeURIComponent(queryUserId)}`)
      .then(({ data }) => {
        if (active) setRemoteProfileState({ id: String(queryUserId), data: data?.data || null, loading: false, error: "" });
      })
      .catch((error) => {
        if (active) setRemoteProfileState({ id: String(queryUserId), data: null, loading: false, error: error.message || "This profile could not be loaded." });
      });
    return () => { active = false; };
  }, [queryUserId, user?.id]);

  const profileLoading = Boolean(queryUserId && String(queryUserId) !== String(user?.id)
    && (remoteProfileState.id !== String(queryUserId) || remoteProfileState.loading));
  const profileUser = !queryUserId || String(queryUserId) === String(user?.id)
    ? user
    : remoteProfileState.id === String(queryUserId) ? remoteProfileState.data : null;
  const isOwnProfile = !queryUserId || String(queryUserId) === String(user?.id);
  const showEditProfile = showEditProfileState || (settingsRequested && isOwnProfile);
  const isProfileBlocked = blockedIds.includes(String(profileUser?.id || ""));
  const isFollowing = Boolean(profileUser?.id && followingIds.has(String(profileUser.id)));
  const allUserPosts = posts
    .filter((post) => String(post.userId || post.authorId) === String(profileUser?.id))
    .sort((a, b) => new Date(b.createdAt || b.time || 0).getTime()
      - new Date(a.createdAt || a.time || 0).getTime());
  const canViewProfile = isOwnProfile || !profileUser?.isPrivate || isFollowing;
  const visibleUserPosts = allUserPosts.filter((post) => {
    if (isOwnProfile) return true;
    if (post.visibility === "private" || post.audience === "private") return false;
    return post.audience !== "followers" || isFollowing;
  });
  const tabContent = useMemo(() => {
    if (activeTab === "liked") {
      return isOwnProfile
        ? posts.filter((post) => Array.isArray(post.likedBy) && post.likedBy.includes(user?.id))
        : [];
    }
    if (activeTab === "saved") {
      return isOwnProfile
        ? posts.filter((post) => Array.isArray(post.savedBy) && post.savedBy.includes(user?.id))
        : [];
    }
    return visibleUserPosts.filter((post) => {
      const type = getContentType(post);
      if (activeTab === "photos") return post.mediaType === "image" || (Array.isArray(post.mediaUrls) && post.mediaUrls.length > 0);
      if (activeTab === "videos") return type === "video";
      if (activeTab === "reels") return type === "reel";
      return type === "post" && post.mediaType !== "image" && !(Array.isArray(post.mediaUrls) && post.mediaUrls.length > 0);
    });
  }, [activeTab, isOwnProfile, posts, user?.id, visibleUserPosts]);

  const followers = accounts.filter((account) => (
    (profileUser?.followers || []).map(String).includes(String(account.id))
  ));
  const followingAccounts = accounts.filter((account) => (
    Array.from(readFollowingIds(profileUser?.id, profileUser)).includes(String(account.id))
  ));
  const peopleToShow = (showPeopleList === "followers" ? followers : followingAccounts)
    .filter((account) => `${account.name || ""} ${account.username || ""}`.toLowerCase()
      .includes(peopleSearch.trim().toLowerCase()));
  const userDirectory = accounts.filter((account) => String(account.id) !== String(user?.id));

  function selectTab(tab) {
    setActiveTabState({ search: location.search, tab });
  }

  function closeEditProfile() {
    setShowEditProfile(false);
    if (settingsRequested) navigate("/profile", { replace: true });
  }

  async function refreshAccounts() {
    try {
      const { data } = await api.get("/chat/users");
      const directory = (data?.data || []).map((account) => ({ ...account, id: String(account.id) }));
      setAccounts([...directory, ...(user?.id ? [{ ...user, id: String(user.id) }] : [])]);
      setAccountError("");
    } catch (error) {
      setAccountError(error.message || "People could not be loaded.");
    }
  }

  async function handleFollow(targetId) {
    try {
      const result = await toggleFollow(targetId);
      setProfileStatus(result.status === "requested"
        ? "Follow request sent."
        : result.status === "following" ? "You are now following this account." : "Follow request cancelled.");
      if (queryUserId && String(targetId) === String(queryUserId)) {
        const { data } = await api.get(`/chat/users/${encodeURIComponent(queryUserId)}`);
        setRemoteProfileState({ id: String(queryUserId), data: data?.data || null, loading: false, error: "" });
      }
      await refreshAccounts();
    } catch (followError) {
      setProfileError(followError.message || "Follow status could not be updated.");
    }
  }

  function beginEdit() {
    setProfileError("");
    setProfileStatus("");
    setEditForm(createEditForm(user));
    setShowEditProfile(true);
    setShowProfileMenu(false);
  }

  async function handlePhotoChange(event, field) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    const maxSize = field === "coverPhoto" ? COVER_MAX_SIZE : IMAGE_MAX_SIZE;
    if (!file.type.startsWith("image/")) {
      setProfileError("Choose a valid image file.");
      return;
    }
    if (file.size > maxSize) {
      setProfileError(`Image must be ${field === "coverPhoto" ? "4 MB" : "2 MB"} or smaller.`);
      return;
    }
    try {
      const dataUrl = await readImage(file);
      setEditForm((current) => ({ ...current, [field]: dataUrl }));
      setProfileError("");
    } catch (error) {
      setProfileError(error.message || "Image could not be loaded.");
    }
  }

  async function saveProfile(event) {
    event.preventDefault();
    if (!editForm?.name.trim()) {
      setProfileError("Name is required.");
      return;
    }
    if (user?.isGuest && editForm.username.trim() !== (user.username || "")) {
      setProfileError("Guest accounts cannot change their username. Register an account to customize it.");
      return;
    }

    setSavingProfile(true);
    try {
      await updateProfile({
        name: editForm.name.trim(),
        username: editForm.username.trim(),
        bio: editForm.bio.trim(),
        location: editForm.location.trim(),
        website: editForm.website.trim(),
        profilePhoto: editForm.profilePhoto,
        coverPhoto: editForm.coverPhoto,
        isPrivate: editForm.isPrivate,
      });
      refreshAccounts();
      closeEditProfile();
      setProfileStatus("Profile updated.");
      setProfileError("");
    } catch (error) {
      setProfileError(error.message || "Profile could not be updated.");
    } finally {
      setSavingProfile(false);
    }
  }

  function reportProfile(event) {
    event.preventDefault();
    try {
      const key = `likeup_profile_reports_${user?.id || "guest"}`;
      const reports = JSON.parse(localStorage.getItem(key) || "[]");
      if (!Array.isArray(reports)) throw new Error("Saved report data is invalid.");
      if (reports.some((report) => String(report.userId) === String(profileUser?.id))) {
        setModerationStatus("You have already reported this profile from this account.");
        return;
      }
      localStorage.setItem(key, JSON.stringify([
        ...reports,
        { userId: String(profileUser?.id), reason: profileReportReason, reportedAt: Date.now() },
      ]));
      setModerationStatus("Report saved in this browser demo; it was not sent to a moderation team.");
    } catch (error) {
      setModerationStatus(error.message || "Could not save your report.");
    }
  }

  function toggleProfileBlock() {
    try {
      const key = `likeup_chat_blocked_${user?.id}`;
      const latest = JSON.parse(localStorage.getItem(key) || "[]");
      if (!Array.isArray(latest)) throw new Error("Saved blocked-account data is invalid.");
      const normalizedId = String(profileUser?.id || "");
      const next = latest.map(String).includes(normalizedId)
        ? latest.map(String).filter((id) => id !== normalizedId)
        : [...latest.map(String), normalizedId];
      localStorage.setItem(key, JSON.stringify(next));
      setBlockedIds(next);
      window.dispatchEvent(new Event("likeup-block-change"));
      setShowBlockProfile(false);
      setModerationStatus(next.includes(normalizedId) ? "This account is blocked." : "This account was unblocked.");
    } catch (error) {
      setProfileError(error.message || "Could not update blocked accounts.");
      setShowBlockProfile(false);
    }
  }

  async function shareProfile() {
    const url = new URL(`/profile?user=${encodeURIComponent(profileUser?.id || user?.id)}`, window.location.origin).toString();
    try {
      if (navigator.share) {
        await navigator.share({
          title: `${profileUser?.name || "Likeup user"} on Likeup`,
          text: `View @${profileUser?.username || "likeup_user"}'s profile`,
          url,
        });
      } else if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
        setCopyStatus("Profile link copied.");
      } else {
        throw new Error("Sharing is not supported in this browser.");
      }
    } catch (error) {
      if (error.name !== "AbortError") setProfileError(error.message || "Profile could not be shared.");
    }
  }

  async function copyUserId() {
    try {
      await navigator.clipboard.writeText(String(profileUser?.id || ""));
      setCopyStatus("User ID copied.");
    } catch (error) {
      setProfileError(error.message || "User ID could not be copied.");
    }
    setShowProfileMenu(false);
  }

  function openPeopleList(type) {
    setPeopleSearch("");
    setShowPeopleList(type);
  }

  function closeOtherProfile() {
    navigate("/profile", { replace: true });
    setProfileError("");
    selectTab("posts");
  }

  if (queryUserId && !profileUser) {
    return (
      <div className="page-section profile-page">
        <div className="card empty-card">
          {profileLoading || accountsLoading ? <><Users size={38}/><h2>Loading profile…</h2><p>Getting profile details from LikeUp.</p></> : <><Users size={38}/><h2>{remoteProfileState.error ? "Profile unavailable" : "Profile not found"}</h2><p>{remoteProfileState.error || "This user account is not available."}</p></>}
          {accountError && <p role="alert">{accountError}</p>}
          <Link to="/profile" className="primary-button">Go to my profile</Link>
        </div>
      </div>
    );
  }

  return (
    <div className="page-section profile-page">
      {profileStatus && <p className="auth-message profile-status" role="status">{profileStatus}</p>}
      {profileError && <p className="auth-message auth-error profile-status" role="alert">{profileError}</p>}

      <section className="card profile-header">
        <div
          className={`profile-cover${profileUser?.coverPhoto ? " has-image" : ""}`}
          style={profileUser?.coverPhoto ? { backgroundImage: `url("${profileUser.coverPhoto}")` } : undefined}
        >
          <span className="profile-cover-shade"/>
          <button type="button" className="profile-preview-trigger" onClick={() => setShowProfilePreview(true)}>
            <Eye size={16}/> Preview profile
          </button>
        </div>

        <div className="profile-info">
          <div className="profile-avatar">
            {profileUser?.profilePhoto
              ? <img src={profileUser.profilePhoto} alt={`${profileUser.name || "User"} profile`} />
              : <UserRound size={42}/>}
          </div>
          <div className="profile-name">
            <h1>{profileUser?.name || "Your Name"}</h1>
            <p className="muted">@{profileUser?.username || "likeup_user"}</p>
          </div>

          {isOwnProfile ? (
            <>
              <button type="button" className="secondary-button" onClick={beginEdit}>
                <Edit size={17}/> Edit Profile
              </button>
              <Link to="/create" className="secondary-button">
                <Camera size={17}/> Create
              </Link>
            </>
          ) : (
            <>
              <button type="button" className="primary-button profile-follow-button" onClick={() => handleFollow(profileUser.id)} disabled={!user?.id || String(profileUser?.id) === String(user?.id)}>
                <UserPlus size={17}/>{isFollowing ? "Following" : requestedIds.has(String(profileUser?.id)) ? "Requested" : "Follow"}
              </button>
              <button type="button" className="secondary-button" onClick={closeOtherProfile}>
                <X size={16}/> Close
              </button>
            </>
          )}

          <div className="profile-menu-wrap">
            <button type="button" className="secondary-button profile-menu-button" aria-label="Profile menu" aria-expanded={showProfileMenu} onClick={() => setShowProfileMenu((shown) => !shown)}>
              <MoreVertical size={18}/>
            </button>
            {showProfileMenu && (
              <div className="profile-menu">
                <button type="button" onClick={shareProfile}><Share2 size={16}/> Share profile</button>
                <button type="button" onClick={() => { setShowProfilePreview(true); setShowProfileMenu(false); }}><Eye size={16}/> Profile preview</button>
                <button type="button" onClick={copyUserId}><Copy size={16}/> Copy user ID</button>
                {isOwnProfile && (
                  <button type="button" onClick={() => { beginEdit(); setShowProfileMenu(false); }}>
                    <Settings size={16}/> Account privacy
                  </button>
                )}
                {!isOwnProfile && (
                  <>
                    <button type="button" onClick={() => { setModerationStatus(""); setProfileError(""); setShowReportProfile(true); setShowProfileMenu(false); }}>
                      <Flag size={16}/> Report profile
                    </button>
                    <button type="button" onClick={() => { setShowBlockProfile(true); setShowProfileMenu(false); }}>
                      <Shield size={16}/>{isProfileBlocked ? "Unblock profile" : "Block profile"}
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
        </div>

        <p className="profile-bio">{profileUser?.bio || "Welcome to my Likeup Profile!"}</p>
        {isOwnProfile && (
          <div className="profile-private-details" aria-label="Private account details">
            <span><strong>Email</strong><small>{profileUser?.email || "Not added"}</small></span>
            <span><strong>Mobile</strong><small>{profileUser?.mobile || "Not added"}</small></span>
            <span><strong>Location</strong><small>{profileUser?.location || "Not added"}</small></span>
          </div>
        )}
        {!isOwnProfile && profileUser?.location && <p className="profile-location"><MapPin size={15}/>{profileUser.location}</p>}
        {profileUser?.website && (
          <a className="profile-website" href={profileUser.website} target="_blank" rel="noreferrer">
            {profileUser.website.replace(/^https?:\/\//, "")}<ArrowUpRight size={14}/>
          </a>
        )}
        {profileUser?.isPrivate && <p className="profile-private-label"><LockKeyhole size={15}/> Private account</p>}
        <div className="profile-id-row">
          <span>User ID: <code>{profileUser?.id}</code></span>
          <button type="button" onClick={copyUserId} aria-label="Copy user ID"><Copy size={14}/></button>
          {copyStatus && <small role="status">{copyStatus}</small>}
        </div>

        <div className="profile-stats">
          <span><strong>{allUserPosts.length}</strong> Posts</span>
          <button type="button" onClick={() => openPeopleList("followers")}><strong>{profileUser?.followersCount ?? (profileUser?.followers || []).length}</strong> Followers</button>
          <button type="button" onClick={() => openPeopleList("following")}><strong>{profileUser?.followingCount ?? followingAccounts.length}</strong> Following</button>
        </div>
      </section>

      {!isOwnProfile && (
        <section className="card profile-discover">
          <h2>Likeup users</h2>
          <div className="profile-user-directory">
            {userDirectory.map((account) => (
              <Link key={account.id} to={`/profile?user=${encodeURIComponent(account.id)}`} className="profile-directory-user">
                <span className="profile-directory-avatar">
                  {account.profilePhoto ? <img src={account.profilePhoto} alt=""/> : account.name?.charAt(0).toUpperCase()}
                </span>
                <span><strong>{account.name}</strong><small>@{account.username}</small></span>
              </Link>
            ))}
          </div>
        </section>
      )}

      {canViewProfile ? (
        <section className="profile-content-section">
          <div className="profile-tabs" role="tablist" aria-label="Profile content">
            {PROFILE_TABS.map(({ id, label, icon: Icon }) => (
              <button
                type="button"
                key={id}
                role="tab"
                aria-selected={activeTab === id}
                className={activeTab === id ? "active" : ""}
                onClick={() => selectTab(id)}
              >
                <Icon size={17}/>{label}
              </button>
            ))}
          </div>

          {tabContent.length === 0 ? (
            <div className="card empty-card profile-empty">
              <Edit size={36}/>
              <h2>{activeTab === "posts" ? "No Posts Yet" : `No ${PROFILE_TABS.find((tab) => tab.id === activeTab)?.label || "content"} Yet`}</h2>
              <p>{activeTab === "liked" || activeTab === "saved" ? "Content you like or save will appear here." : "Share your first moment with the community."}</p>
              {isOwnProfile && <Link to="/create" className="primary-button">Create Content</Link>}
            </div>
          ) : (
            <div className="profile-posts">
              {tabContent.map((post) => (
                <VideoCard
                  key={post.id}
                  post={post}
                  user={user}
                  onUpdatePost={onUpdatePost}
                  onDeletePost={onDeletePost}
                  videoFeed={activeTab === "videos"}
                />
              ))}
            </div>
          )}
        </section>
      ) : (
        <section className="card profile-locked">
          <LockKeyhole size={38}/>
          <h2>This account is private</h2>
          <p>Follow this account to see their posts and videos.</p>
        </section>
      )}

      {isOwnProfile && userDirectory.length > 0 && (
        <section className="card profile-discover">
          <h2>Discover people</h2>
          <div className="profile-user-directory">
            {userDirectory.slice(0, 6).map((account) => (
              <div key={account.id} className="profile-directory-user">
                <Link to={`/profile?user=${encodeURIComponent(account.id)}`} className="profile-directory-link">
                  <span className="profile-directory-avatar">
                    {account.profilePhoto ? <img src={account.profilePhoto} alt=""/> : account.name?.charAt(0).toUpperCase()}
                  </span>
                  <span><strong>{account.name}</strong><small>@{account.username}</small></span>
                </Link>
                <button
                  type="button"
                  className="profile-directory-follow"
                  onClick={() => handleFollow(account.id)}
                >
                  {followingIds.has(String(account.id)) ? "Following" : requestedIds.has(String(account.id)) ? "Requested" : "Follow"}
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {moderationStatus && (
        <p className="auth-message profile-status" role="status">{moderationStatus}</p>
      )}

      {showReportProfile && (
        <div className="profile-modal-backdrop" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setShowReportProfile(false);
        }}>
          <section className="profile-people-modal profile-moderation-modal" role="dialog" aria-modal="true" aria-labelledby="profile-report-title">
            <header>
              <h2 id="profile-report-title"><Flag size={18}/> Report profile</h2>
              <button type="button" onClick={() => setShowReportProfile(false)} aria-label="Close report dialog"><X size={19}/></button>
            </header>
            {moderationStatus ? (
              <>
                <p role="status">{moderationStatus}</p>
                <button type="button" className="primary-button" onClick={() => setShowReportProfile(false)}>Done</button>
              </>
            ) : (
              <form onSubmit={reportProfile}>
                <p>Why are you reporting @{profileUser?.username || "this user"}?</p>
                <label htmlFor="profile-report-reason">Reason</label>
                <select id="profile-report-reason" className="profile-edit-input" value={profileReportReason} onChange={(event) => setProfileReportReason(event.target.value)}>
                  <option>Spam</option>
                  <option>Harassment or bullying</option>
                  <option>Inappropriate content</option>
                  <option>Impersonation</option>
                  <option>Other</option>
                </select>
                {profileError && <p className="auth-message auth-error" role="alert">{profileError}</p>}
                <button type="submit" className="primary-button">Submit report</button>
              </form>
            )}
          </section>
        </div>
      )}

      {showBlockProfile && (
        <div className="profile-modal-backdrop" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setShowBlockProfile(false);
        }}>
          <section className="profile-people-modal profile-moderation-modal" role="dialog" aria-modal="true" aria-labelledby="profile-block-title">
            <header>
              <h2 id="profile-block-title"><Shield size={18}/>{isProfileBlocked ? "Unblock profile?" : "Block profile?"}</h2>
              <button type="button" onClick={() => setShowBlockProfile(false)} aria-label="Close block dialog"><X size={19}/></button>
            </header>
            <p>{isProfileBlocked
              ? `You’ll see ${profileUser?.name || "this user"}’s posts and be able to chat again.`
              : `${profileUser?.name || "This user"}’s content will be hidden from your home feed and chat will be blocked.`}</p>
            <div className="profile-edit-actions">
              <button type="button" className="secondary-button" onClick={() => setShowBlockProfile(false)}>Cancel</button>
              <button type="button" className="primary-button" onClick={toggleProfileBlock}>{isProfileBlocked ? "Unblock" : "Block"}</button>
            </div>
          </section>
        </div>
      )}

      {showEditProfile && editForm && (
        <div className="profile-modal-backdrop" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget && !savingProfile) closeEditProfile();
        }}>
          <section className="profile-edit-modal" role="dialog" aria-modal="true" aria-labelledby="edit-profile-title">
            <header>
              <div><p className="eyebrow">YOUR ACCOUNT</p><h2 id="edit-profile-title">Edit Profile</h2></div>
              <button type="button" onClick={closeEditProfile} aria-label="Close edit profile"><X size={19}/></button>
            </header>
            <form onSubmit={saveProfile}>
              <label className="profile-cover-upload">
                <span className="profile-edit-cover" style={editForm.coverPhoto ? { backgroundImage: `url("${editForm.coverPhoto}")` } : undefined}>
                  <Camera size={18}/> Change cover photo
                </span>
                <input type="file" accept="image/*" onChange={(event) => handlePhotoChange(event, "coverPhoto")} disabled={savingProfile}/>
              </label>
              <div className="profile-edit-avatar-row">
                <span className="profile-edit-avatar">
                  {editForm.profilePhoto ? <img src={editForm.profilePhoto} alt="Profile preview"/> : <UserRound size={32}/>}
                </span>
                <label className="secondary-button">
                  <Camera size={15}/> Change profile photo
                  <input type="file" accept="image/*" onChange={(event) => handlePhotoChange(event, "profilePhoto")} disabled={savingProfile}/>
                </label>
                <small>Profile photo up to 512 KB; cover up to 1 MB.</small>
              </div>
              <label htmlFor="profile-name">Name</label>
              <input id="profile-name" className="profile-edit-input" value={editForm.name} maxLength={60} onChange={(event) => setEditForm((current) => ({ ...current, name: event.target.value }))} required/>
              <label htmlFor="profile-username">Username</label>
              <input id="profile-username" className="profile-edit-input" value={editForm.username} maxLength={30} onChange={(event) => setEditForm((current) => ({ ...current, username: event.target.value }))} disabled={Boolean(user?.isGuest)} required/>
              <small className="profile-field-hint">3–30 letters, numbers, dots, or underscores.</small>
              <label htmlFor="profile-bio-input">Bio</label>
              <textarea id="profile-bio-input" className="profile-edit-input" value={editForm.bio} maxLength={240} onChange={(event) => setEditForm((current) => ({ ...current, bio: event.target.value }))}/>
              <label htmlFor="profile-location-input">Location</label>
              <input id="profile-location-input" className="profile-edit-input" value={editForm.location} maxLength={100} onChange={(event) => setEditForm((current) => ({ ...current, location: event.target.value }))} placeholder="City or region"/>
              <label htmlFor="profile-website">Website link</label>
              <input id="profile-website" className="profile-edit-input" type="url" placeholder="https://example.com" value={editForm.website} onChange={(event) => setEditForm((current) => ({ ...current, website: event.target.value }))}/>
              <label className="profile-privacy-option">
                <span><Shield size={17}/><span><strong>Private account</strong><small>Only your followers can view your posts.</small></span></span>
                <input type="checkbox" checked={editForm.isPrivate} onChange={(event) => setEditForm((current) => ({ ...current, isPrivate: event.target.checked }))}/>
              </label>
              {profileError && <p className="auth-message auth-error" role="alert">{profileError}</p>}
              <div className="profile-edit-actions">
                <button type="button" className="secondary-button" onClick={closeEditProfile} disabled={savingProfile}>Cancel</button>
                <button type="submit" className="primary-button" disabled={savingProfile}><Check size={17}/>{savingProfile ? "Saving…" : "Save Profile"}</button>
              </div>
            </form>
          </section>
        </div>
      )}

      {showPeopleList && (
        <div className="profile-modal-backdrop" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setShowPeopleList("");
        }}>
          <section className="profile-people-modal" role="dialog" aria-modal="true" aria-label={`${showPeopleList} list`}>
            <header>
              <h2>{showPeopleList === "followers" ? "Followers" : "Following"}</h2>
              <button type="button" onClick={() => setShowPeopleList("")} aria-label="Close people list"><X size={19}/></button>
            </header>
            <input className="profile-edit-input" type="search" placeholder="Search people" value={peopleSearch} onChange={(event) => setPeopleSearch(event.target.value)}/>
            <div className="profile-people-list">
              {peopleToShow.map((account) => (
                <Link key={account.id} to={`/profile?user=${encodeURIComponent(account.id)}`} onClick={() => setShowPeopleList("")}>
                  <span className="profile-directory-avatar">
                    {account.profilePhoto ? <img src={account.profilePhoto} alt=""/> : account.name?.charAt(0).toUpperCase()}
                  </span>
                  <span><strong>{account.name}</strong><small>@{account.username}</small></span>
                </Link>
              ))}
              {peopleToShow.length === 0 && <p className="muted">No {showPeopleList} to show.</p>}
            </div>
          </section>
        </div>
      )}

      {showProfilePreview && (
        <div className="profile-modal-backdrop" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setShowProfilePreview(false);
        }}>
          <section className="profile-preview-modal" role="dialog" aria-modal="true" aria-label="Profile preview">
            <button type="button" className="profile-preview-close" onClick={() => setShowProfilePreview(false)} aria-label="Close profile preview"><X size={19}/></button>
            <div className="profile-preview-cover" style={profileUser?.coverPhoto ? { backgroundImage: `url("${profileUser.coverPhoto}")` } : undefined}/>
            <div className="profile-preview-details">
              <span className="profile-preview-avatar">
                {profileUser?.profilePhoto ? <img src={profileUser.profilePhoto} alt=""/> : <UserRound size={32}/>}
              </span>
              <h2>{profileUser?.name}</h2>
              <p>@{profileUser?.username}</p>
              <p>{profileUser?.bio || "Welcome to my Likeup Profile!"}</p>
              <small>{allUserPosts.length} posts · {(profileUser?.followers || []).length} followers · {followingAccounts.length} following</small>
              {profileUser?.website && <a href={profileUser.website} target="_blank" rel="noreferrer">{profileUser.website}</a>}
              {!isOwnProfile && <button type="button" className="primary-button" onClick={() => handleFollow(profileUser.id)}>{isFollowing ? "Following" : requestedIds.has(String(profileUser?.id)) ? "Requested" : "Follow"}</button>}
              {isOwnProfile && <button type="button" className="primary-button" onClick={() => { setShowProfilePreview(false); beginEdit(); }}>Edit Profile</button>}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

export default Profile;
