import { useEffect, useState } from "react";
import {
  Bell,
  Bookmark,
  Clock3,
  ChevronLeft,
  ChevronRight,
  Clapperboard,
  Compass,
  Home,
  HelpCircle,
  LogOut,
  MessageCircle,
  PlusSquare,
  Settings,
  Video,
  WalletCards,
  UserRound,
} from "lucide-react";
import { NavLink } from "react-router-dom";
import { useAuth } from "../context/AuthContext";

const menuItems = [
  { name: "Home", path: "/", icon: Home, end: true },
  { name: "Videos", path: "/videos", icon: Video, end: true },
  { name: "Reels", path: "/reels", icon: Clapperboard, end: true },
  { name: "Create", path: "/create", icon: PlusSquare, end: true },
  { name: "Chat", path: "/chat", icon: MessageCircle, end: true },
  { name: "Payments", path: "/payments", icon: WalletCards, end: true },
  { name: "Profile", path: "/profile", icon: UserRound, end: true },
  { name: "Explore", path: "/?view=explore", icon: Compass },
  { name: "Saved", path: "/profile?tab=saved", icon: Bookmark, matchPath: "/profile" },
  { name: "Watch later", path: "/videos?watchLater=1", icon: Clock3, matchPath: "/videos" },
  { name: "Settings", path: "/settings", icon: Settings, matchPath: "/settings" },
];

function readCollapsedPreference() {
  try {
    return localStorage.getItem("likeup_sidebar_collapsed") === "true";
  } catch {
    return false;
  }
}

function Sidebar() {
  const { user } = useAuth();
  const [collapsed, setCollapsed] = useState(readCollapsedPreference);
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    const openDrawer = () => setMobileOpen(true);
    const closeOnEscape = (event) => { if (event.key === "Escape") setMobileOpen(false); };
    window.addEventListener("likeup-open-mobile-menu", openDrawer);
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      window.removeEventListener("likeup-open-mobile-menu", openDrawer);
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem("likeup_sidebar_collapsed", String(collapsed));
    } catch {
      return;
    }
  }, [collapsed]);

  function toggleCollapsed() {
    setCollapsed((current) => !current);
  }

  function openNotifications() {
    window.dispatchEvent(new Event("likeup-open-notifications"));
  }

  return (
    <>
    {mobileOpen && <button type="button" className="mobile-drawer-overlay" aria-label="Close navigation menu" onClick={() => setMobileOpen(false)} />}
    <aside className={`sidebar${collapsed ? " is-collapsed" : ""}${mobileOpen ? " mobile-drawer-panel" : ""}`} aria-label="Main sidebar">
      <div className="sidebar-heading-row">
        <h2 className="sidebar-title">Menu</h2>
        <button
          type="button"
          className="sidebar-collapse-button"
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          aria-expanded={!collapsed}
          title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          onClick={toggleCollapsed}
        >
          {collapsed ? <ChevronRight size={18}/> : <ChevronLeft size={18}/>}
        </button>
      </div>

      <nav className="sidebar-menu" aria-label="Main navigation">
        {menuItems.map(({ name, path, icon: Icon, end, matchPath }) => (
          <NavLink
            key={name}
            to={path}
            end={end}
            title={collapsed ? name : undefined}
            aria-label={collapsed ? name : undefined}
            className={({ isActive }) => {
              const pathname = window.location.pathname;
              const searchParams = new URLSearchParams(window.location.search);
              const isSelected = matchPath
                ? pathname === matchPath
                : isActive;
              const isExplore = name === "Explore" && pathname === "/"
                && searchParams.get("view") === "explore";
              const isHome = name === "Home" && pathname === "/"
                && searchParams.get("view") !== "explore";
              const isVideos = name === "Videos" && pathname === "/videos"
                && searchParams.get("sort") !== "popular"
                && searchParams.get("watchLater") !== "1";
              const isWatchLater = name === "Watch later" && pathname === "/videos"
                && searchParams.get("watchLater") === "1";
              const isSaved = name === "Saved" && pathname === "/profile"
                && new URLSearchParams(window.location.search).get("tab") === "saved";
              const isSettings = name === "Settings" && pathname === "/settings";
              const isProfile = name === "Profile" && pathname === "/profile"
                && !["saved", "settings"].includes(searchParams.get("tab"))
                && searchParams.get("settings") !== "1";
              const active = name === "Explore"
                ? isExplore
                : name === "Home"
                  ? isHome
                : name === "Videos"
                  ? isVideos
                  : name === "Watch later"
                    ? isWatchLater
                  : name === "Saved"
                    ? isSaved
                    : name === "Settings"
                      ? isSettings
                      : name === "Profile"
                        ? isProfile
                        : isSelected && pathname === path;
              return `nav-item${active ? " active" : ""}`;
            }}
            onClick={() => setMobileOpen(false)}
          >
            <Icon size={20} aria-hidden="true"/>
            <span className="sidebar-nav-label">{name}</span>
          </NavLink>
        ))}
        <button
          type="button"
          className="nav-item sidebar-notifications-link"
          title={collapsed ? "Notifications" : undefined}
          aria-label="Notifications"
          onClick={() => { setMobileOpen(false); openNotifications(); }}
        >
          <Bell size={20} aria-hidden="true"/>
          <span className="sidebar-nav-label">Notifications</span>
        </button>
        <button type="button" className="nav-item" title={collapsed ? "Help" : undefined} onClick={() => { setMobileOpen(false); window.dispatchEvent(new Event("likeup-open-help")); }}>
          <HelpCircle size={20} aria-hidden="true" /><span className="sidebar-nav-label">Help</span>
        </button>
        <button type="button" className="nav-item" title={collapsed ? "Log out" : undefined} onClick={() => { setMobileOpen(false); window.dispatchEvent(new Event("likeup-logout")); }}>
          <LogOut size={20} aria-hidden="true" /><span className="sidebar-nav-label">Log out</span>
        </button>
      </nav>

      <NavLink
        to="/profile"
        className="sidebar-note"
        title={collapsed ? user?.name || "My Profile" : undefined}
        aria-label={collapsed ? "My Profile" : undefined}
      >
        <span className="avatar">
          {user?.profilePhoto
            ? <img src={user.profilePhoto} alt=""/>
            : user?.name?.charAt(0)?.toUpperCase() || "A"}
        </span>
        <span className="sidebar-user-copy">
          <strong>{user?.name || "My Profile"}</strong>
          <small>{user?.username ? `@${user.username}` : user?.email || "Welcome to Likeup"}</small>
        </span>
      </NavLink>
    </aside>
    </>
  );
}

export default Sidebar;
