import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowUpRight,
  Cake,
  Compass,
  Hash,
  MessageCircle,
  Plus,
  Sparkles,
  TrendingUp,
  UserPlus,
  Users,
  WalletCards,
} from "lucide-react";
import api from "../utils/api";
import { useAuth } from "../context/AuthContext";
import useFollow from "../hooks/useFollow";

function countLikes(post) {
  return Array.isArray(post.likedBy)
    ? post.likedBy.length
    : Array.isArray(post.likes) ? post.likes.length : Number(post.likes) || 0;
}

function getHashtags(post) {
  const inCaption = post.caption?.match(/#[\p{L}\p{N}_]+/gu) || [];
  const fromList = Array.isArray(post.hashtags) ? post.hashtags : [];
  return [...inCaption, ...fromList]
    .map((tag) => String(tag).replace(/^#/, "").trim())
    .filter((tag) => /^[\p{L}\p{N}_]+$/u.test(tag));
}

function getUpcomingBirthdays(accounts) {
  const today = new Date();
  const thisYear = today.getFullYear();
  return accounts
    .map((account) => {
      const birthday = account.birthday || account.dateOfBirth;
      if (!birthday) return null;
      const parsed = new Date(birthday);
      if (Number.isNaN(parsed.getTime())) return null;
      let nextBirthday = new Date(thisYear, parsed.getMonth(), parsed.getDate());
      nextBirthday.setHours(0, 0, 0, 0);
      const currentDay = new Date(today.getFullYear(), today.getMonth(), today.getDate());
      if (nextBirthday < currentDay) nextBirthday = new Date(thisYear + 1, parsed.getMonth(), parsed.getDate());
      return { account, nextBirthday };
    })
    .filter((item) => item && (item.nextBirthday.getTime() - new Date(thisYear, today.getMonth(), today.getDate()).getTime()) < 32 * 86400000)
    .sort((a, b) => a.nextBirthday - b.nextBirthday)
    .slice(0, 3);
}

function RightSidebar({ posts = [], user }) {
  const [accounts, setAccounts] = useState([]);
  const [accountError, setAccountError] = useState("");
  const [followError, setFollowError] = useState("");
  const { isAuthenticated, isLoading } = useAuth();
  const { followingIds, requestedIds, toggleFollow } = useFollow(user?.id, user?.following || []);

  useEffect(() => {
    if (isLoading || !isAuthenticated) return undefined;

    let active = true;
    api.get("/chat/users")
      .then(({ data }) => {
        if (active) { setAccounts((data?.data || []).map((account) => ({ ...account, id: String(account.id) }))); setAccountError(""); }
      })
      .catch((error) => { if (active) setAccountError(error.message || "Suggested accounts could not be loaded."); });
    return () => { active = false; };
  }, [isAuthenticated, isLoading]);

  const availableAccounts = useMemo(
    () => (isAuthenticated ? accounts : []),
    [accounts, isAuthenticated]
  );

  const visibleAccountError = isAuthenticated ? accountError : "";

  const suggestions = availableAccounts
    .filter((account) => String(account.id) !== String(user?.id) && !followingIds.has(String(account.id)))
    .slice(0, 4);

  const hashtags = useMemo(() => {
    const counts = new Map();
    posts.forEach((post) => getHashtags(post).forEach((tag) => {
      const key = tag.toLowerCase();
      const entry = counts.get(key) || { label: tag, count: 0 };
      entry.count += 1;
      counts.set(key, entry);
    }));
    return [...counts.entries()]
      .sort((a, b) => b[1].count - a[1].count || a[1].label.localeCompare(b[1].label))
      .slice(0, 5)
      .map(([tag, value]) => ({ tag, ...value }));
  }, [posts]);

  const topics = useMemo(() => {
    const counts = new Map();
    posts.forEach((post) => {
      const topic = String(post.category || "").trim();
      if (!topic) return;
      const key = topic.toLowerCase();
      const entry = counts.get(key) || { label: topic, count: 0 };
      entry.count += 1;
      counts.set(key, entry);
    });
    return [...counts.values()]
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
      .slice(0, 4);
  }, [posts]);

  const popularCreators = useMemo(() => {
    const creatorStats = new Map();
    posts.forEach((post) => {
      const id = String(post.userId || post.authorId || "");
      if (!id) return;
      const stats = creatorStats.get(id) || { id, posts: 0, engagement: 0 };
      stats.posts += 1;
      stats.engagement += countLikes(post) + (Number(post.views) || 0);
      creatorStats.set(id, stats);
    });
    return [...creatorStats.values()]
      .map((stats) => ({
        ...stats,
        account: availableAccounts.find((account) => String(account.id) === stats.id),
      }))
      .filter(({ account }) => account)
      .sort((a, b) => b.engagement - a.engagement)
      .slice(0, 3);
  }, [availableAccounts, posts]);

  const birthdays = useMemo(
    () => getUpcomingBirthdays(availableAccounts),
    [availableAccounts]
  );

  async function followCreator(account) {
    setFollowError("");
    try {
      await toggleFollow(account.id);
    } catch (error) {
      setFollowError(error.message || "Could not follow this creator.");
    }
  }

  return (
    <aside className="right-sidebar" aria-label="Community discovery">
      <section className="card">
        <h3>Suggested Friends</h3>
        {visibleAccountError && <p className="right-sidebar-error" role="alert">{visibleAccountError}</p>}
        {!visibleAccountError && suggestions.length === 0 && (
          <p className="muted right-sidebar-empty">No new suggestions right now.</p>
        )}
        {suggestions.map((account) => (
          <div className="right-sidebar-person" key={account.id}>
            <Link to={`/profile?user=${encodeURIComponent(account.id)}`} className="right-sidebar-person-link">
              <span className="right-sidebar-avatar">
                {account.profilePhoto
                  ? <img src={account.profilePhoto} alt=""/>
                  : account.name?.charAt(0)?.toUpperCase() || "U"}
              </span>
              <span className="right-sidebar-person-copy">
                <strong>{account.name || "Likeup User"}</strong>
                <small>@{account.username || "likeup_user"}</small>
              </span>
            </Link>
            <button type="button" className="right-sidebar-follow" onClick={() => followCreator(account)} aria-label={`${requestedIds.has(String(account.id)) ? "Cancel follow request to" : "Follow"} ${account.name || account.username}`} title={requestedIds.has(String(account.id)) ? "Cancel follow request" : "Follow account"}>
              {requestedIds.has(String(account.id)) ? <span>Requested</span> : <UserPlus size={16}/>}
            </button>
          </div>
        ))}
        {followError && <p className="right-sidebar-error" role="alert">{followError}</p>}
        {!visibleAccountError && <Link className="right-sidebar-more" to="/profile"><Users size={15}/> Find people</Link>}
      </section>

      <section className="card">
        <h3><TrendingUp size={17}/> Trending Hashtags</h3>
        {hashtags.length ? hashtags.map(({ tag, label, count }) => (
          <Link className="right-sidebar-trend" key={tag} to={`/videos?search=${encodeURIComponent(`#${label}`)}`}>
            <span className="right-sidebar-trend-icon"><Hash size={16}/></span>
            <span><strong>#{label}</strong><small>{count} {count === 1 ? "post" : "posts"}</small></span>
          </Link>
        )) : <p className="muted right-sidebar-empty">Hashtags will trend as the community shares posts.</p>}
      </section>

      <section className="card">
        <h3><Sparkles size={17}/> Trending Topics</h3>
        {topics.length ? topics.map(({ label, count }) => (
          <Link className="right-sidebar-topic" key={label} to={`/videos?search=${encodeURIComponent(label)}`}>
            <strong>{label}</strong>
            <small>{count} {count === 1 ? "post" : "posts"}</small>
          </Link>
        )) : <p className="muted right-sidebar-empty">Topics appear here when creators add categories.</p>}
      </section>

      <section className="card">
        <h3><Users size={17}/> Popular Creators</h3>
        {popularCreators.length ? popularCreators.map(({ id, account, posts: postCount }) => (
          <Link to={`/profile?user=${encodeURIComponent(id)}`} className="right-sidebar-person-link right-sidebar-creator" key={id}>
            <span className="right-sidebar-avatar">
              {account.profilePhoto ? <img src={account.profilePhoto} alt=""/> : account.name?.charAt(0)?.toUpperCase() || "U"}
            </span>
            <span className="right-sidebar-person-copy">
              <strong>{account.name || "Likeup User"}</strong>
              <small>@{account.username || "likeup_user"} · {postCount} {postCount === 1 ? "post" : "posts"}</small>
            </span>
            <ArrowUpRight size={15}/>
          </Link>
        )) : <p className="muted right-sidebar-empty">Creator highlights will appear as posts get engagement.</p>}
      </section>

      <section className="card">
        <h3><Cake size={17}/> Birthdays & Events</h3>
        {birthdays.length ? birthdays.map(({ account, nextBirthday }) => (
          <Link to={`/profile?user=${encodeURIComponent(account.id)}`} className="right-sidebar-event" key={account.id}>
            <span className="right-sidebar-event-date">{nextBirthday.toLocaleDateString(undefined, { month: "short", day: "numeric" })}</span>
            <span><strong>{account.name || "Likeup User"}</strong><small>Birthday</small></span>
          </Link>
        )) : (
          <div className="right-sidebar-event-empty">
            <span className="right-sidebar-event-icon"><Cake size={17}/></span>
            <span><strong>No upcoming birthdays</strong><small>Community events will show up here.</small></span>
          </div>
        )}
      </section>

      <section className="card right-sidebar-sponsored">
        <span className="right-sidebar-sponsored-label">Sponsored · Demo</span>
        <h3>Sponsored Content</h3>
        <p className="muted">A space for community-friendly promotions. No ads are currently displayed.</p>
        <span className="right-sidebar-sponsored-badge"><Sparkles size={14}/> Placeholder</span>
      </section>

      <section className="card">
        <h3>Quick Links</h3>
        <Link to="/create" className="quick-link"><Plus size={19}/> Create a Post</Link>
        <Link to="/chat" className="quick-link"><MessageCircle size={19}/> Open Messages</Link>
        <Link to="/payments" className="quick-link"><WalletCards size={19}/> Likeup Payments</Link>
        <Link to="/profile" className="quick-link"><Users size={19}/> My Profile</Link>
        <Link to="/videos?sort=popular" className="quick-link"><Compass size={19}/> Explore Videos</Link>
      </section>

      <p className="footer-note">About · Privacy · Terms · Help<br/>© 2026 Likeup</p>
    </aside>
  );
}

export default RightSidebar;
