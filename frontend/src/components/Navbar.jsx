import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Bell,
  ChevronDown,
  CircleHelp,
  Clock3,
  Compass,
  LogOut,
  Menu,
  Home,
  MessageCircle,
  Moon,
  PlusSquare,
  Search,
  Settings as SettingsIcon,
  Sun,
  UserCircle,
  Video,
  WalletCards,
  X,
} from "lucide-react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { loadSharedContent } from "../utils/contentStorage";
import { getUsers } from "../utils/storage";
import { notify } from "../utils/feedback";
import api from "../utils/api";

const HISTORY_LIMIT = 6;

function readSearchHistory(key) {
  try {
    const stored = JSON.parse(localStorage.getItem(key) || "[]");
    return Array.isArray(stored)
      ? stored.filter((query) => typeof query === "string").slice(0, HISTORY_LIMIT)
      : [];
  } catch {
    return [];
  }
}

function getPublicAccounts() {
  try {
    return getUsers().map(({ id, name, username, profilePhoto, isPrivate }) => ({
      id: String(id),
      name: name || "Likeup User",
      username: username || "",
      profilePhoto: profilePhoto || "",
      isPrivate: Boolean(isPrivate),
    }));
  } catch (error) {
    return { error: error.message || "Accounts could not be loaded.", accounts: [] };
  }
}

function loadNotifications() {
  try {
    return { posts: loadSharedContent(), error: "" };
  } catch (error) {
    return { posts: [], error: error.message || "Updates could not be loaded." };
  }
}

function contentLabel(post) {
  if (post.type === "video") return "shared a video";
  if (post.type === "reel") return "shared a reel";
  return "shared a post";
}

function contentTarget(post) {
  if (post.type === "video") return `/watch/${encodeURIComponent(post.id)}`;
  if (post.type === "reel") return `/reels?reel=${encodeURIComponent(post.id)}`;
  return `/?post=${encodeURIComponent(post.id)}`;
}

function Navbar() {
  const { user, isAuthenticated, logout } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const searchRef = useRef(null);
  const headerRef = useRef(null);
  const searchKey = `likeup_nav_search_${user?.id || "guest"}`;
  const [query, setQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchHistoryState, setSearchHistoryState] = useState(() => ({
    key: searchKey,
    items: readSearchHistory(searchKey),
  }));
  const searchHistory = searchHistoryState.key === searchKey
    ? searchHistoryState.items
    : readSearchHistory(searchKey);
  const [accountsResult] = useState(getPublicAccounts);
  const [contentResult, setContentResult] = useState(loadNotifications);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [theme, setTheme] = useState(() => {
    try {
      const savedTheme = localStorage.getItem("likeup_theme");
      return savedTheme === "light" ? "light" : "dark";
    } catch {
      return "dark";
    }
  });
  useEffect(() => {
    if (searchHistoryState.key !== searchKey) return;
    try {
      localStorage.setItem(searchKey, JSON.stringify(searchHistory));
    } catch {
      return;
    }
  }, [searchHistory, searchHistoryState.key, searchKey]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    window.dispatchEvent(new CustomEvent("likeup-theme-change", { detail: theme }));
    try {
      localStorage.setItem("likeup_theme", theme);
    } catch {
      return;
    }
  }, [theme]);

  useEffect(() => {
    const syncTheme = (event) => setTheme(event.detail === "light" ? "light" : "dark");
    window.addEventListener("likeup-theme-change", syncTheme);
    return () => window.removeEventListener("likeup-theme-change", syncTheme);
  }, []);

  useEffect(() => {
    function syncContent(event) {
      if (event.type === "storage" && event.key && event.key !== "likeup_posts_feed_v1") return;
      setContentResult(loadNotifications());
    }
    window.addEventListener("storage", syncContent);
    window.addEventListener("likeup-content-change", syncContent);
    return () => {
      window.removeEventListener("storage", syncContent);
      window.removeEventListener("likeup-content-change", syncContent);
    };
  }, []);

  useEffect(() => {
    if (!isAuthenticated) return undefined;
    let active = true;
    const refreshCount = () => api.get("/notifications", { params: { page: 1, limit: 1 } })
      .then(({ data }) => { if (active) setUnreadCount(Number(data?.unreadCount) || 0); })
      .catch(() => {});
    void refreshCount();
    window.addEventListener("likeup-notifications-updated", refreshCount);
    return () => { active = false; window.removeEventListener("likeup-notifications-updated", refreshCount); };
  }, [isAuthenticated, location.pathname, user?.id]);

  useEffect(() => {
    function openSidebarNotifications() {
      setSearchOpen(false);
      setProfileMenuOpen(false);
      setHelpOpen(false);
      setNotificationsOpen(false);
      navigate("/notifications");
    }

    window.addEventListener("likeup-open-notifications", openSidebarNotifications);
    return () => window.removeEventListener("likeup-open-notifications", openSidebarNotifications);
  }, [navigate]);

  useEffect(() => {
    function closeMenus(event) {
      if (headerRef.current && !headerRef.current.contains(event.target)) {
        setSearchOpen(false);
        setNotificationsOpen(false);
        setProfileMenuOpen(false);
        setHelpOpen(false);
      }
    }
    function closeOnEscape(event) {
      if (event.key === "Escape") {
        setSearchOpen(false);
        setNotificationsOpen(false);
        setProfileMenuOpen(false);
        setHelpOpen(false);
      }
    }
    document.addEventListener("mousedown", closeMenus);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("mousedown", closeMenus);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, []);

  const knownAccounts = Array.isArray(accountsResult) ? accountsResult : [];
  const currentAccount = user?.id ? [{
    id: String(user.id),
    name: user.name || "Likeup User",
    username: user.username || "",
    profilePhoto: user.profilePhoto || "",
    isPrivate: Boolean(user.isPrivate),
  }] : [];
  const publicAccounts = [...knownAccounts, ...currentAccount]
    .filter((account, index, list) => (
      (!account.isPrivate || String(account.id) === String(user?.id))
      && list.findIndex((item) => item.id === account.id) === index
    ));
  const searchMatches = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    if (!normalizedQuery) return { accounts: [], content: [] };
    const accounts = publicAccounts
      .filter((account) => `${account.name} ${account.username}`.toLowerCase().includes(normalizedQuery))
      .slice(0, 4);
    const content = contentResult.posts
      .filter((post) => {
        const ownerId = String(post.userId || post.authorId || "");
        const isPrivate = post.visibility === "private" || post.audience === "private";
        const matchesText = [
          post.caption,
          post.title,
          post.author,
          post.authorUsername,
          post.category,
          ...(Array.isArray(post.hashtags) ? post.hashtags : []),
        ].some((value) => String(value || "").toLowerCase().includes(normalizedQuery));
        const isPublic = post.audience !== "followers" && !isPrivate;
        return matchesText && (isPublic || ownerId === String(user?.id));
      })
      .slice(0, 5);
    return { accounts, content };
  }, [contentResult.posts, publicAccounts, query, user?.id]);

  // Only backend-persisted notifications contribute to the unread badge.
  const notificationUnreadCount = isAuthenticated ? unreadCount : 0;

  function rememberSearch(value) {
    const normalized = value.trim();
    if (!normalized) return;
    setSearchHistoryState((previousState) => {
      const previous = previousState.key === searchKey ? previousState.items : readSearchHistory(searchKey);
      return {
        key: searchKey,
        items: [
          normalized,
          ...previous.filter((item) => item.toLowerCase() !== normalized.toLowerCase()),
        ].slice(0, HISTORY_LIMIT),
      };
    });
  }

  function openSearchResult(path, searchTerm = query) {
    rememberSearch(searchTerm);
    setSearchOpen(false);
    setQuery("");
    navigate(path);
  }

  function submitSearch(event) {
    event.preventDefault();
    if (!query.trim()) {
      searchRef.current?.focus();
      return;
    }
    openSearchResult(`/?view=explore&search=${encodeURIComponent(query.trim())}`);
  }

  function showNotifications() {
    setNotificationsOpen((open) => !open);
    setSearchOpen(false);
    setProfileMenuOpen(false);
    setHelpOpen(false);
  }

  function toggleTheme() {
    setTheme((current) => current === "dark" ? "light" : "dark");
  }

  const handleLogout = useCallback(async () => {
    setProfileMenuOpen(false);
    try {
      await logout();
    } catch {
      notify("Signed out on this device, but the server could not confirm session removal.", "error");
    }
    navigate("/login", { replace: true });
  }, [logout, navigate]);

  useEffect(() => {
    const openHelp = () => { setHelpOpen(true); setProfileMenuOpen(false); setSearchOpen(false); setNotificationsOpen(false); };
    const logout = () => { void handleLogout(); };
    window.addEventListener("likeup-open-help", openHelp);
    window.addEventListener("likeup-logout", logout);
    return () => {
      window.removeEventListener("likeup-open-help", openHelp);
      window.removeEventListener("likeup-logout", logout);
    };
  }, [handleLogout]);

  return (
    <header className="topbar" ref={headerRef}>
      <Link to="/" className="brand" aria-label="LikeUp home" onClick={() => setSearchOpen(false)}>
        <svg className="brand-mark" viewBox="0 0 40 40" aria-hidden="true">
          <defs><linearGradient id="likeup-brand-gradient" x1="4" y1="4" x2="36" y2="36" gradientUnits="userSpaceOnUse"><stop stopColor="#56A2FF"/><stop offset="1" stopColor="#A875FF"/></linearGradient></defs>
          <rect x="1" y="1" width="38" height="38" rx="13" fill="url(#likeup-brand-gradient)"/>
          <path d="M12 20.3c2.2-4.3 5.1-6.4 8.3-6.4s6.1 2.1 8.2 6.4c-2.1 4.3-5 6.4-8.2 6.4s-6.1-2.1-8.3-6.4Z" fill="none" stroke="white" strokeWidth="2" strokeLinejoin="round"/>
          <circle cx="20.2" cy="20.3" r="2.5" fill="white"/>
          <path d="m28.1 11.8 1.1 2.3 2.4 1.1-2.4 1-1.1 2.4-1-2.4-2.4-1 2.4-1.1 1-2.3Z" fill="white"/>
        </svg>
        <span className="brand-wordmark">LIKE<span>UP</span></span>
      </Link>

      <div className={`navbar-search-wrap${searchOpen ? " is-open" : ""}`}>
        <form className="search-box navbar-search-box" role="search" onSubmit={submitSearch}>
          <Search size={19} aria-hidden="true"/>
          <input
            ref={searchRef}
            type="search"
            placeholder="Search people, videos, posts..."
            aria-label="Search Likeup"
            aria-expanded={searchOpen}
            aria-controls="navbar-search-panel"
            value={query}
            onFocus={() => { setSearchOpen(true); setNotificationsOpen(false); setProfileMenuOpen(false); }}
            onChange={(event) => { setQuery(event.target.value); setSearchOpen(true); }}
          />
          <button type="submit" className="navbar-search-submit" aria-label="Submit search">
            <Search size={16}/>
          </button>
          {query && (
            <button type="button" className="navbar-search-clear" aria-label="Clear search" onClick={() => { setQuery(""); searchRef.current?.focus(); }}>
              <X size={15}/>
            </button>
          )}
        </form>

        {searchOpen && (
          <div className="navbar-popover navbar-search-panel" id="navbar-search-panel">
            {query.trim() ? (
              <>
                {searchMatches.accounts.length > 0 && (
                  <section>
                    <h2>People</h2>
                    {searchMatches.accounts.map((account) => (
                      <button type="button" className="navbar-search-result" key={account.id} onClick={() => openSearchResult(`/profile?user=${encodeURIComponent(account.id)}`)}>
                        <span className="navbar-result-avatar">
                          {account.profilePhoto ? <img src={account.profilePhoto} alt=""/> : account.name.charAt(0).toUpperCase()}
                        </span>
                        <span><strong>{account.name}</strong><small>@{account.username}</small></span>
                      </button>
                    ))}
                  </section>
                )}
                {searchMatches.content.length > 0 && (
                  <section>
                    <h2>Posts & videos</h2>
                    {searchMatches.content.map((post) => (
                      <button type="button" className="navbar-search-result" key={post.id} onClick={() => openSearchResult(contentTarget(post))}>
                        <span className="navbar-search-result-icon"><Compass size={17}/></span>
                        <span><strong>{post.title || post.caption || contentLabel(post)}</strong><small>{contentLabel(post)}{post.category ? ` · ${post.category}` : ""}</small></span>
                      </button>
                    ))}
                  </section>
                )}
                {!searchMatches.accounts.length && !searchMatches.content.length && (
                  <p className="navbar-search-empty">
                    {accountsResult.error || contentResult.error || "No matches yet. Try a name, username, hashtag, or video title."}
                  </p>
                )}
                {contentResult.error && <p className="navbar-inline-error" role="status">{contentResult.error}</p>}
              </>
            ) : (
              <section>
                <div className="navbar-popover-heading">
                  <h2>Recent searches</h2>
                  {searchHistory.length > 0 && <button type="button" onClick={() => setSearchHistoryState({ key: searchKey, items: [] })}>Clear</button>}
                </div>
                {searchHistory.map((item) => (
                  <div className="navbar-history-row" key={item}>
                    <button type="button" onClick={() => setQuery(item)}><Clock3 size={15}/><span>{item}</span></button>
                    <button type="button" aria-label={`Remove ${item} from search history`} onClick={() => setSearchHistoryState((state) => ({ key: searchKey, items: (state.key === searchKey ? state.items : readSearchHistory(searchKey)).filter((entry) => entry !== item) }))}><X size={14}/></button>
                  </div>
                ))}
                {searchHistory.length === 0 && <p className="navbar-search-empty">Your recent searches will appear here.</p>}
              </section>
            )}
          </div>
        )}
      </div>

      <nav className="navbar-mobile-tabs" aria-label="Mobile shortcuts">
        <Link to="/" className={location.pathname === "/" ? "active" : ""} aria-label="Home" title="Home"><Home size={21} /></Link>
        <Link to="/videos" className={location.pathname === "/videos" ? "active" : ""} aria-label="Videos" title="Videos"><Video size={21} /></Link>
        <Link to="/payments" className={location.pathname === "/payments" ? "active" : ""} aria-label="Payments" title="Payments"><WalletCards size={21} /></Link>
        <Link to="/chat" className={location.pathname === "/chat" ? "active" : ""} aria-label="Chat" title="Chat"><MessageCircle size={21} /></Link>
        <button type="button" aria-label={`Notifications${notificationUnreadCount ? `, ${notificationUnreadCount} unread` : ""}`} onClick={() => navigate("/notifications")}>
          <Bell size={21} />{notificationUnreadCount > 0 && <span className="navbar-mobile-badge">{notificationUnreadCount > 9 ? "9+" : notificationUnreadCount}</span>}
        </button>
        <button type="button" aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} theme`} onClick={toggleTheme}>
          {theme === "dark" ? <Sun size={21} /> : <Moon size={21} />}
        </button>
      </nav>

      <nav className="navbar-desktop-tabs" aria-label="Main shortcuts">
        <Link to="/" className={location.pathname === "/" ? "active" : ""} aria-label="Home" title="Home"><Home size={22} /></Link>
        <Link to="/videos" className={location.pathname === "/videos" ? "active" : ""} aria-label="Videos" title="Videos"><Video size={22} /></Link>
        <Link to="/payments" className={location.pathname === "/payments" ? "active" : ""} aria-label="Payments" title="Payments"><WalletCards size={22} /></Link>
        <Link to="/chat" className={location.pathname === "/chat" ? "active" : ""} aria-label="Chat" title="Chat"><MessageCircle size={22} /></Link>
        <div className="navbar-main-notifications-wrap">
        <button type="button" aria-label={`Notifications${notificationUnreadCount ? `, ${notificationUnreadCount} unread` : ""}`} onClick={showNotifications}>
          <Bell size={22} />{notificationUnreadCount > 0 && <span className="navbar-mobile-badge">{notificationUnreadCount > 9 ? "9+" : notificationUnreadCount}</span>}
        </button>
          {notificationsOpen && (
            <div className="navbar-popover navbar-notifications-panel navbar-main-notifications">
              <div className="navbar-popover-heading"><strong>Notifications</strong><span>{notificationUnreadCount} unread</span></div>
              <p className="navbar-search-empty">Your likes and comments activity is available in the notifications page.</p>
              <Link to="/notifications" className="navbar-notification-item" onClick={() => setNotificationsOpen(false)}>View notifications</Link>
            </div>
          )}
        </div>
        <button type="button" aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} theme`} onClick={toggleTheme}>
          {theme === "dark" ? <Sun size={22} /> : <Moon size={22} />}
        </button>
      </nav>

      <nav className="top-actions" aria-label="Quick actions">
        {isAuthenticated ? (
          <>
            <Link to="/create" className="icon-button navbar-desktop-action" aria-label="Create" title="Create"><PlusSquare size={20}/></Link>
            <Link to="/chat" className="icon-button navbar-desktop-action" aria-label="Messages" title="Messages"><MessageCircle size={20}/></Link>
            <div className="navbar-control-wrap navbar-notifications-wrap">
              <button type="button" className="icon-button" aria-label={`Notifications${notificationUnreadCount ? `, ${notificationUnreadCount} unread` : ""}`} title="Notifications" aria-expanded={notificationsOpen} onClick={() => { showNotifications(); setSearchOpen(false); setProfileMenuOpen(false); setHelpOpen(false); }}>
                <Bell size={20}/>
                {notificationUnreadCount > 0 && <span className="navbar-badge">{notificationUnreadCount > 9 ? "9+" : notificationUnreadCount}</span>}
              </button>
              {notificationsOpen && (
                <div className="navbar-popover navbar-notifications-panel">
                  <div className="navbar-popover-heading"><h2>Notifications</h2><span>{notificationUnreadCount} unread</span></div>
                  <p className="navbar-search-empty">Your likes and comments activity is available in the notifications page.</p>
                  <Link to="/notifications" className="navbar-notification-item" onClick={() => setNotificationsOpen(false)}>View notifications</Link>
                </div>
              )}
            </div>
            <div className="navbar-control-wrap navbar-desktop-action">
              <button type="button" className="icon-button" aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"} title="Toggle theme" onClick={toggleTheme}>
                {theme === "dark" ? <Sun size={20}/> : <Moon size={20}/>}
              </button>
            </div>
            <div className="navbar-control-wrap navbar-help-wrap">
              <button type="button" className="icon-button navbar-desktop-action" aria-label="Help" title="Help" aria-expanded={helpOpen} onClick={() => { setHelpOpen((open) => !open); setProfileMenuOpen(false); setSearchOpen(false); setNotificationsOpen(false); }}>
                <CircleHelp size={20}/>
              </button>
            </div>
            <div className="navbar-control-wrap navbar-profile-wrap">
              <button type="button" className="nav-user-link navbar-profile-trigger" aria-label="Open profile menu" aria-expanded={profileMenuOpen} onClick={() => { setProfileMenuOpen((open) => !open); setHelpOpen(false); setSearchOpen(false); setNotificationsOpen(false); }}>
                {user?.profilePhoto ? <img src={user.profilePhoto} alt="" /> : <UserCircle size={21}/>}
                <span>{user?.name || "Profile"}</span><ChevronDown size={15}/>
              </button>
              {profileMenuOpen && (
                <div className="navbar-popover navbar-profile-menu">
                  <div className="navbar-menu-user">
                    {user?.profilePhoto ? <img src={user.profilePhoto} alt=""/> : <UserCircle size={25}/>}
                    <span><strong>{user?.name || "LikeUp User"}</strong><small>{user?.username ? `@${user.username}` : "Your LikeUp account"}</small></span>
                  </div>
                  <Link to="/profile" onClick={() => setProfileMenuOpen(false)}><UserCircle size={16}/> View profile</Link>
                  <Link to="/create" onClick={() => setProfileMenuOpen(false)}><PlusSquare size={16}/> Create</Link>
                  <Link to="/chat" onClick={() => setProfileMenuOpen(false)}><MessageCircle size={16}/> Messages</Link>
                  <Link to="/payments" onClick={() => setProfileMenuOpen(false)}><Compass size={16}/> Payments</Link>
                  <Link to="/settings" onClick={() => setProfileMenuOpen(false)}><SettingsIcon size={16}/> Settings</Link>
                  <button type="button" className="navbar-menu-theme" onClick={toggleTheme}>{theme === "dark" ? <Sun size={16}/> : <Moon size={16}/>} Switch to {theme === "dark" ? "light" : "dark"} theme</button>
                  <button type="button" onClick={() => { setProfileMenuOpen(false); setHelpOpen(true); }}><CircleHelp size={16}/> Help</button>
                  <button type="button" className="navbar-logout-item" onClick={handleLogout}><LogOut size={16}/> Log out</button>
                </div>
              )}
            </div>
          </>
        ) : (
          <>
            <button type="button" className="icon-button navbar-guest-theme" aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"} title="Toggle theme" onClick={toggleTheme}>
              {theme === "dark" ? <Sun size={20}/> : <Moon size={20}/>}
            </button>
            <div className="navbar-control-wrap navbar-help-wrap">
              <button type="button" className="icon-button navbar-guest-help-button" aria-label="Help" title="Help" aria-expanded={helpOpen} onClick={() => { setHelpOpen((open) => !open); setSearchOpen(false); }}>
                <CircleHelp size={20}/>
              </button>
            </div>
            <Link to="/login" className="nav-auth-button">Login</Link>
            <Link to="/register" className="nav-auth-button nav-register-button">Register</Link>
          </>
        )}
        <button type="button" className="icon-button navbar-mobile-menu-trigger" aria-label="Open navigation menu" onClick={() => window.dispatchEvent(new Event("likeup-open-mobile-menu"))}>
          <Menu size={20} />
        </button>
      </nav>
      {helpOpen && (
        <div className="navbar-help-backdrop" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setHelpOpen(false);
        }}>
          <section className="navbar-help-dialog" role="dialog" aria-modal="true" aria-labelledby="navbar-help-title">
            <button type="button" className="navbar-help-close" aria-label="Close help and about" onClick={() => setHelpOpen(false)}><X size={19}/></button>
            <span className="navbar-help-mark"><CircleHelp size={23}/></span>
            <p className="eyebrow">LIKEUP SUPPORT</p>
            <h2 id="navbar-help-title">Help &amp; About</h2>
            <p>Likeup is a place to connect, create, and share with your community. Your posts, chats, and demo settings are stored in this browser.</p>
            <div className="navbar-help-actions">
              <Link to={isAuthenticated ? "/chat" : "/login"} onClick={() => setHelpOpen(false)}><MessageCircle size={17}/>{isAuthenticated ? "Open messages" : "Sign in to Likeup"}</Link>
              <Link to="/profile" onClick={() => setHelpOpen(false)}><UserCircle size={17}/> Account and profile</Link>
            </div>
            <small>Likeup · Community demo</small>
          </section>
        </div>
      )}
    </header>
  );
}

export default Navbar;
