import { useCallback, useEffect, useState } from "react";
import api from "../utils/api";

function readIds(key, fallback = []) {
  try {
    const stored = JSON.parse(localStorage.getItem(key) || "null");
    return Array.isArray(stored) ? stored.map(String) : fallback.map(String);
  } catch {
    return fallback.map(String);
  }
}

function storeFollowing(userId, followingIds) {
  if (!userId) return;
  try { localStorage.setItem(`likeup_following_${userId}`, JSON.stringify([...followingIds])); } catch { /* The API remains authoritative. */ }
}

export default function useFollow(userId, initialFollowing = []) {
  const ownerId = String(userId || "");
  const [state, setState] = useState(() => ({
    ownerId,
    following: new Set(readIds(`likeup_following_${ownerId || "guest"}`, initialFollowing)),
    requested: new Set(),
  }));
  const followingIds = state.ownerId === ownerId
    ? state.following
    : new Set(ownerId ? initialFollowing.map(String) : []);
  const requestedIds = state.ownerId === ownerId ? state.requested : new Set();

  useEffect(() => {
    if (!ownerId) return undefined;
    let active = true;
    const refreshFollowing = () => api.get("/chat/following")
      .then(({ data }) => {
        if (!active) return;
        const following = new Set((data?.data?.following || []).map(String));
        setState({
          ownerId,
          following,
          requested: new Set((data?.data?.requested || []).map(String)),
        });
        storeFollowing(ownerId, following);
        window.dispatchEvent(new Event("likeup-follow-state-sync"));
      })
      .catch(() => { /* Use the cached session state until the API can be reached. */ });
    void refreshFollowing();

    function syncFollow(event) {
      const detail = event.detail;
      if (detail?.userId !== ownerId || !detail.targetId) return;
      const targetId = String(detail.targetId);
      setState((current) => {
        const next = current.ownerId === ownerId ? { ...current, following: new Set(current.following), requested: new Set(current.requested) } : {
          ownerId,
          following: new Set(readIds(`likeup_following_${ownerId}`)),
          requested: new Set(),
        };
        if (detail.following) next.following.add(targetId);
        else next.following.delete(targetId);
        if (detail.requested) next.requested.add(targetId);
        else next.requested.delete(targetId);
        storeFollowing(ownerId, next.following);
        return next;
      });
    }
    window.addEventListener("likeup-follow-change", syncFollow);
    window.addEventListener("likeup-follow-relationships-updated", refreshFollowing);
    return () => {
      active = false;
      window.removeEventListener("likeup-follow-change", syncFollow);
      window.removeEventListener("likeup-follow-relationships-updated", refreshFollowing);
    };
  }, [ownerId]);

  const toggleFollow = useCallback(async (targetIdValue) => {
    const targetId = String(targetIdValue || "");
    if (!ownerId || !targetId || targetId === ownerId) throw new Error("Choose another account to follow.");
    const remove = followingIds.has(targetId) || requestedIds.has(targetId);
    const { data } = remove
      ? await api.delete(`/chat/users/${encodeURIComponent(targetId)}/follow`)
      : await api.post(`/chat/users/${encodeURIComponent(targetId)}/follow`);
    const following = data?.status === "following";
    const requested = data?.status === "requested";
    setState((current) => {
      const next = current.ownerId === ownerId ? { ...current, following: new Set(current.following), requested: new Set(current.requested) } : {
        ownerId,
        following: new Set(readIds(`likeup_following_${ownerId}`)),
        requested: new Set(),
      };
      if (following) next.following.add(targetId);
      else next.following.delete(targetId);
      if (requested) next.requested.add(targetId);
      else next.requested.delete(targetId);
      storeFollowing(ownerId, next.following);
      return next;
    });
    window.dispatchEvent(new CustomEvent("likeup-follow-change", {
      detail: { userId: ownerId, targetId, following, requested },
    }));
    return data;
  }, [followingIds, requestedIds, ownerId]);

  return { followingIds, requestedIds, toggleFollow };
}
