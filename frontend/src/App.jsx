import { useEffect, useRef, useState } from "react";
import { Link, Navigate, Route, Routes } from "react-router-dom";

import { AuthProvider, useAuth } from "./context/AuthContext";
import { SocketProvider } from "./context/SocketContext";
import ProtectRoute from "./components/ProtectRoute";
import Navbar from "./components/Navbar";
import Sidebar from "./components/Sidebar";
import BottomNav from "./components/BottomNav";
import RightSidebar from "./components/RightSidebar";
import GlobalFeedback from "./components/GlobalFeedback";
import LoginModal from "./components/LoginModal";
import ConnectionStatus from "./components/ConnectionStatus";
import { notify } from "./utils/feedback";
import api from "./utils/api";
import { databasePostToContent } from "./utils/postMapper";

import Login from "./pages/Login";
import Register from "./pages/Register";
import ForgotPassword from "./pages/ForgetPassword";
import ResetPassword from "./pages/ResetPassword";
import Home from "./pages/Home";
import Videos from "./pages/Videos";
import VideoWatch from "./pages/VideoWatch";
import Reels from "./pages/Reels";
import Create from "./pages/Create";
import Chat from "./pages/Chat";
import Payments from "./pages/Payments";
import Profile from "./pages/Profile";
import PublicProfile from "./pages/PublicProfile";
import Logout from "./pages/Logout";
import Notifications from "./pages/Notifications";
import Settings from "./pages/Settings";
import {
  mergeContentUpdate,
  normalizeContent,
  saveSharedContent,
} from "./utils/contentStorage";

import "./App.css";
import "./PremiumTheme.css";
import "./FlatTheme.css";

const INTERACTION_UPDATE_FIELDS = new Set([
  "comments",
  "dislikedBy",
  "likedBy",
  "likes",
  "poll",
  "savedBy",
  "views",
]);

function waitForRetry(delay, signal) {
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      window.clearTimeout(timer);
      reject(new DOMException("Feed request cancelled.", "AbortError"));
    };
    const timer = window.setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, delay);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

async function fetchFeedWithRetry(signal) {
  let lastError;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return await api.get("/posts/feed", { params: { limit: 100 }, signal });
    } catch (error) {
      lastError = error;
      if (signal.aborted || (error.response && error.response.status < 500 && error.response.status !== 429) || attempt === 2) {
        throw error;
      }
      await waitForRetry(750 * (2 ** attempt), signal);
    }
  }
  throw lastError;
}

function MainLayout() {
  const { user, isGuest, isLoading } = useAuth();
  const [contentState, setContentState] = useState({ posts: [], error: "" });
  const [feedRetryCount, setFeedRetryCount] = useState(0);
  const [feedSyncing, setFeedSyncing] = useState(false);
  const posts = contentState.posts;
  const postsRef = useRef(posts);

  function persistPosts(nextPosts) {
    const savedPosts = saveSharedContent(nextPosts);
    postsRef.current = savedPosts;
    setContentState({ posts: savedPosts, error: "" });
  }

  useEffect(() => {
    if (isLoading) return undefined;

    let active = true;
    const controller = new AbortController();
    fetchFeedWithRetry(controller.signal)
      .then(({ data }) => {
        if (!active || !Array.isArray(data?.data)) return;
        const remotePosts = data.data.filter((post) => post?._id).map(databasePostToContent);
        postsRef.current = remotePosts;
        setContentState({ posts: remotePosts, error: "" });
        setFeedSyncing(false);
      })
      .catch((error) => {
        if (active) {
          setContentState((current) => ({ ...current, error: error.response?.data?.message || "Posts could not be loaded." }));
          setFeedSyncing(false);
        }
      });
    return () => { active = false; controller.abort(); };
  }, [feedRetryCount, isLoading]);

  useEffect(() => {
    const refetch = () => {
      setFeedSyncing(true);
      setFeedRetryCount((count) => count + 1);
    };
    window.addEventListener("likeup-backend-recovered", refetch);
    window.addEventListener("likeup-follow-change", refetch);
    window.addEventListener("likeup-follow-relationships-updated", refetch);
    return () => {
      window.removeEventListener("likeup-backend-recovered", refetch);
      window.removeEventListener("likeup-follow-change", refetch);
      window.removeEventListener("likeup-follow-relationships-updated", refetch);
    };
  }, []);

  function retryFeed() {
    setFeedSyncing(true);
    setFeedRetryCount((count) => count + 1);
  }

  function addPost(newContent) {
    if (isGuest || !user?.id) {
      notify("Sign in or create an account to publish content.");
      throw new Error("Please sign in to publish content.");
    }
    const userId = user?.id ? String(user.id) : "";
    const content = normalizeContent({
      ...newContent,
      userId,
      authorId: userId,
    });
    const existing = postsRef.current.find((item) => item.id === content.id);
    if (existing) return existing;

    const nextPosts = [content, ...postsRef.current];
    try {
      persistPosts(nextPosts);
    } catch {
      // The server has already confirmed the post. Browser storage is only a cache;
      // don't turn a successful publication into a failed upload or hide it in-session.
      postsRef.current = nextPosts;
      setContentState({ posts: nextPosts, error: "" });
      notify("Published on LikeUp. This browser could not save a local copy, but your post remains on the server.");
    }
    return content;
  }

  function updatePost(contentId, updates) {
    let found = false;
    const currentUserId = user?.id ? String(user.id) : "";
    const nextPosts = postsRef.current.map((content) => {
      if (content.id !== String(contentId)) return content;
      found = true;

      const ownerId = String(content.authorId || content.userId || "");
      const containsContentEdits = Object.keys(updates).some(
        (field) => !INTERACTION_UPDATE_FIELDS.has(field)
      );
      if (containsContentEdits && (!currentUserId || ownerId !== currentUserId)) {
        throw new Error("You can only edit your own content.");
      }

      return mergeContentUpdate(content, {
        ...updates,
        authorId: content.authorId,
        userId: content.userId,
      });
    });
    if (!found) throw new Error("Content not found. It may have already been deleted.");
    persistPosts(nextPosts);
  }

  function deletePost(contentId) {
    const currentPosts = postsRef.current;
    const content = currentPosts.find((item) => item.id === String(contentId));
    if (!content) {
      throw new Error("Content not found. It may have already been deleted.");
    }

    const ownerId = String(content.authorId || content.userId || "");
    const currentUserId = user?.id ? String(user.id) : "";
    if (!currentUserId || ownerId !== currentUserId) {
      throw new Error("You can only delete your own content.");
    }

    const nextPosts = currentPosts.filter((content) => content.id !== String(contentId));
    persistPosts(nextPosts);
  }

  return (
    <div className="app-shell">
      <Navbar />

      <div className="page-layout">
        <Sidebar />

        <main className="main-content">
          {contentState.error && (
            <div className="feed-sync-error" role="status">
              <span>{contentState.error}</span>
              <button
                type="button"
                className="secondary-button"
                disabled={feedSyncing}
                onClick={retryFeed}
              >
                {feedSyncing ? "Retrying…" : "Retry"}
              </button>
            </div>
          )}
          <Routes>
            <Route
              path="/"
              element={
                <Home
                  posts={posts}
                  user={user}
                  onAddPost={addPost}
                  onUpdatePost={updatePost}
                  onDeletePost={deletePost}
                />
              }
            />
            <Route
              path="/videos"
              element={<Videos posts={posts} user={user} onUpdatePost={updatePost} onDeletePost={deletePost} />}
            />
            <Route path="/videos/:id" element={<VideoWatch posts={posts} user={user} onUpdatePost={updatePost} onDeletePost={deletePost} />} />
            <Route path="/watch/:id" element={<VideoWatch posts={posts} user={user} onUpdatePost={updatePost} onDeletePost={deletePost} />} />
            <Route
              path="/reels"
              element={<Reels posts={posts} user={user} onUpdatePost={updatePost} onDeletePost={deletePost} />}
            />
            <Route path="/payments" element={<Payments />} />
            <Route path="/user/:username" element={<PublicProfile posts={posts} />} />
            <Route path="/explore" element={<Home posts={posts} user={user} onAddPost={addPost} onUpdatePost={updatePost} onDeletePost={deletePost} />} />
            <Route element={<ProtectRoute reason="Sign in to create and manage your Likeup account" />}>
              <Route
                path="/create"
                element={<Create onAddPost={addPost} user={user} />}
              />
              <Route path="/chat" element={<Chat />} />
              <Route path="/notifications" element={<Notifications />} />
              <Route path="/settings" element={<Settings />} />
              <Route path="/saved" element={<section className="card"><h1>Saved posts</h1><p>Your saved posts appear here.</p></section>} />
              <Route
                path="/profile"
                element={
                  <Profile
                    posts={posts}
                    user={user}
                    onUpdatePost={updatePost}
                    onDeletePost={deletePost}
                  />
                }
              />
            </Route>
            <Route path="*" element={<NotFound />} />
          </Routes>
        </main>

        <RightSidebar posts={posts} user={user} />
      </div>

      <BottomNav />
    </div>
  );
}

function NotFound() {
  return (
    <section className="card page-not-found">
      <span className="page-not-found-code">404</span>
      <p className="eyebrow">PAGE NOT FOUND</p>
      <h1>This page isn’t here</h1>
      <p className="muted">The link may be incorrect, or the page may have moved.</p>
      <Link to="/" className="primary-button">Back to Home</Link>
    </section>
  );
}

function AppRoutes() {
  const { isAuthenticated, isLoading } = useAuth();

  if (isLoading) {
    return (
      <div className="auth-page" role="status" aria-live="polite">
        <div className="auth-card">
          <p className="muted">Checking your session…</p>
        </div>
      </div>
    );
  }

  const guestRoute = (element) => {
    return isAuthenticated ? <Navigate to="/" replace /> : element;
  };

  return (
    <Routes>
      <Route path="/login" element={guestRoute(<Login />)} />
      <Route path="/register" element={guestRoute(<Register />)} />
      <Route path="/forgot-password" element={<ForgotPassword />} />
      <Route path="/reset-password" element={<ResetPassword />} />

      <Route path="/*" element={<MainLayout />} />

      <Route path="*" element={<Navigate to="/" replace />} />
      <Route path="/logout" element={<Logout />} />
    </Routes>
  );
}

export default function App() {
  useEffect(() => {
    let theme = window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
    try {
      const savedTheme = localStorage.getItem("likeup_theme");
      theme = savedTheme === "light" ? "light" : "dark";
    } catch (error) {
      console.error("Could not read the saved theme preference.", error);
    }

    document.documentElement.dataset.theme = theme;
    const syncTheme = (event) => {
      document.documentElement.dataset.theme = event.detail === "dark" ? "dark" : "light";
    };
    window.addEventListener("likeup-theme-change", syncTheme);
    return () => window.removeEventListener("likeup-theme-change", syncTheme);
  }, []);

  return (
    <AuthProvider>
      <SocketProvider>
        <>
          <ConnectionStatus />
          <AppRoutes />
          <LoginModal />
          <GlobalFeedback />
        </>
      </SocketProvider>
    </AuthProvider>
  );
}
