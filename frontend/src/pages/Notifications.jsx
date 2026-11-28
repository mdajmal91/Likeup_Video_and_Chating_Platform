import { useCallback, useEffect, useState } from "react";
import { Bell, Check, CheckCheck, Heart, MessageCircle, RefreshCw, Users, X } from "lucide-react";
import { useNavigate } from "react-router-dom";
import api from "../utils/api";
import "./Notifications.css";

function activityCopy(item) {
  const name = item.actor?.name || `@${item.actor?.username || "someone"}`;
  if (item.type === "like") return `${name} liked your post.`;
  if (item.type === "comment") return `${name} commented on your post.`;
  if (item.type === "message") return `${name} sent you a message.`;
  if (item.type === "follow_request") return `${name} requested to follow you.`;
  if (item.type === "follow") return item.message || `${name} started following you.`;
  return `${name} interacted with your account.`;
}

function targetFor(item) {
  if (item.type === "message") return "/chat";
  if (item.type === "follow" || item.type === "follow_request") {
    return item.actor?._id ? `/profile?user=${encodeURIComponent(item.actor._id)}` : "/profile";
  }
  const post = item.post;
  if (!post?._id) return "/";
  if (post.postType === "reel") return `/reels?reel=${encodeURIComponent(post._id)}`;
  if (post.postType === "video") return `/watch/${encodeURIComponent(post._id)}`;
  return `/?post=${encodeURIComponent(post._id)}`;
}

function Notifications() {
  const navigate = useNavigate();
  const [state, setState] = useState({ items: [], unreadCount: 0, page: 0, pages: 1, loading: true, error: "" });

  const loadPage = useCallback(async (page = 1, append = false) => {
    setState((current) => ({ ...current, loading: true, error: "" }));
    try {
      const { data } = await api.get("/notifications", { params: { page, limit: 30 } });
      const items = Array.isArray(data?.data) ? data.data : [];
      setState((current) => ({
        items: append ? [...current.items, ...items.filter((item) => !current.items.some((existing) => existing._id === item._id))] : items,
        unreadCount: Number(data?.unreadCount) || 0,
        page: data?.pagination?.page || page,
        pages: data?.pagination?.pages || 1,
        loading: false,
        error: "",
      }));
    } catch (error) {
      setState((current) => ({ ...current, loading: false, error: error.message || "Notifications could not be loaded." }));
    }
  }, []);

  useEffect(() => { void loadPage(); }, [loadPage]);
  useEffect(() => {
    const refresh = () => { void loadPage(1, false); };
    window.addEventListener("likeup-notifications-updated", refresh);
    return () => window.removeEventListener("likeup-notifications-updated", refresh);
  }, [loadPage]);

  async function markRead(item) {
    if (item.readAt) return;
    try {
      await api.post(`/notifications/${encodeURIComponent(item._id)}/read`);
      setState((current) => ({
        ...current,
        items: current.items.map((entry) => entry._id === item._id ? { ...entry, readAt: new Date().toISOString() } : entry),
        unreadCount: Math.max(0, current.unreadCount - 1),
      }));
      window.dispatchEvent(new Event("likeup-notifications-updated"));
    } catch (error) {
      setState((current) => ({ ...current, error: error.message || "Notification could not be marked as read." }));
    }
  }

  async function markAllRead() {
    try {
      await api.post("/notifications/read-all");
      const readAt = new Date().toISOString();
      setState((current) => ({ ...current, items: current.items.map((item) => ({ ...item, readAt })), unreadCount: 0 }));
      window.dispatchEvent(new Event("likeup-notifications-updated"));
    } catch (error) {
      setState((current) => ({ ...current, error: error.message || "Notifications could not be marked as read." }));
    }
  }

  async function answerFollowRequest(item, accept) {
    const action = accept ? "accept" : "reject";
    try {
      await api.post(`/notifications/${encodeURIComponent(item._id)}/follow-request/${action}`);
      const readAt = item.readAt || new Date().toISOString();
      setState((current) => ({
        ...current,
        items: current.items.map((entry) => entry._id === item._id
          ? { ...entry, requestStatus: accept ? "accepted" : "rejected", readAt }
          : entry),
        unreadCount: item.readAt ? current.unreadCount : Math.max(0, current.unreadCount - 1),
      }));
      window.dispatchEvent(new Event("likeup-notifications-updated"));
      window.dispatchEvent(new Event("likeup-follow-relationships-updated"));
    } catch (error) {
      setState((current) => ({ ...current, error: error.message || "Follow request could not be updated." }));
    }
  }

  return (
    <section className="page-section notification-page">
      <div className="notification-page-header">
        <div><p className="eyebrow">YOUR ACTIVITY</p><h1>Notifications</h1><p className="muted">Follows, messages, likes and comments appear here.</p></div>
        <button type="button" className="secondary-button" disabled={!state.unreadCount || state.loading} onClick={markAllRead}><CheckCheck size={17} /> Mark all read</button>
      </div>
      {state.error && <div className="feed-sync-error" role="alert"><span>{state.error}</span><button type="button" className="secondary-button" onClick={() => loadPage()}>Retry</button></div>}
      {state.loading && state.items.length === 0 && <div className="empty-card" role="status"><RefreshCw className="notification-spin" /> Loading notifications…</div>}
      {!state.loading && !state.error && state.items.length === 0 && <div className="empty-card notification-empty"><Bell size={28} /><h2>You’re all caught up</h2><p>New follows, follow requests, messages, likes and comments will appear here.</p></div>}
      <div className="notification-list">
        {state.items.map((item) => {
          const Icon = item.type === "like" ? Heart : item.type === "comment" ? MessageCircle : item.type.startsWith("follow") ? Users : Bell;
          return (
            <article className="notification-item" key={item._id}>
              <button type="button" className={`notification-row${item.readAt ? "" : " unread"}`} onClick={async () => { await markRead(item); navigate(targetFor(item)); }}>
                <span className="notification-avatar">{item.actor?.profilePhoto ? <img src={item.actor.profilePhoto} alt="" /> : <Icon size={18} />}</span>
                <span className="notification-copy"><strong>{activityCopy(item)}</strong>{(item.type === "comment" || item.type === "follow") && item.message && <small>{item.message}</small>}<time dateTime={item.createdAt}>{new Date(item.createdAt).toLocaleString()}</time></span>
                {!item.readAt && <span className="notification-unread-dot" aria-label="Unread" />}
              </button>
              {item.type === "follow_request" && item.requestStatus === "pending" && (
                <div className="notification-request-actions">
                  <button type="button" className="primary-button" onClick={() => answerFollowRequest(item, true)}><Check size={15}/> Accept</button>
                  <button type="button" className="secondary-button" onClick={() => answerFollowRequest(item, false)}><X size={15}/> Decline</button>
                </div>
              )}
            </article>
          );
        })}
      </div>
      {state.page < state.pages && <button type="button" className="secondary-button notification-load-more" disabled={state.loading} onClick={() => loadPage(state.page + 1, true)}>{state.loading ? "Loading…" : "Load older notifications"}</button>}
    </section>
  );
}

export default Notifications;
