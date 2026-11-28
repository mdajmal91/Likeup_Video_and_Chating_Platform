import { Link, useParams } from "react-router-dom";
import { useMemo, useState } from "react";
import { UserRound } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import VideoCard from "../components/VideoCard";
import useFollow from "../hooks/useFollow";

export default function PublicProfile({ posts = [] }) {
  const { username = "" } = useParams();
  const { user, openLoginModal } = useAuth();
  const { followingIds, requestedIds, toggleFollow } = useFollow(user?.id, user?.following || []);
  const [followError, setFollowError] = useState("");
  const profilePosts = useMemo(() => posts.filter((post) => (
    String(post.authorUsername || "").toLowerCase() === username.toLowerCase()
      && post.visibility !== "private" && post.audience !== "followers"
  )), [posts, username]);
  const profile = profilePosts[0];
  const isOwnProfile = Boolean(profile?.authorId && String(profile.authorId) === String(user?.id));
  const isFollowing = Boolean(profile?.authorId && followingIds.has(String(profile.authorId)));
  const isRequested = Boolean(profile?.authorId && requestedIds.has(String(profile.authorId)));

  async function handleFollow() {
    if (!user?.id || user.isGuest) { openLoginModal("Sign in to follow this profile"); return; }
    if (!profile?.authorId || isOwnProfile) return;
    try { await toggleFollow(profile.authorId); setFollowError(""); }
    catch (error) { setFollowError(error.message || "Follow status could not be updated."); }
  }

  return (
    <section className="page-section public-profile-page">
      <Link to="/" className="secondary-button">Back to Likeup</Link>
      <header className="card public-profile-header">
        <div className="public-profile-avatar">{profile?.authorPhoto ? <img src={profile.authorPhoto} alt=""/> : <UserRound size={34}/>}</div>
        <div><p className="eyebrow">PUBLIC PROFILE</p><h1>{profile?.author || `@${username}`}</h1><p className="muted">@{username}</p></div>
        {!isOwnProfile && <button type="button" className="primary-button" disabled={!profile?.authorId} onClick={handleFollow}>{isFollowing ? "Following" : isRequested ? "Requested" : "Follow"}</button>}
      </header>
      {followError && <p className="auth-message auth-error" role="alert">{followError}</p>}
      <h2>Public posts</h2>
      {profilePosts.length ? profilePosts.map((post) => <VideoCard key={post.id} post={post} user={user} />) : <div className="card"><h3>No public posts yet</h3><p className="muted">This creator has not shared public posts.</p></div>}
    </section>
  );
}
