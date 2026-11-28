import { resolveMediaUrl } from "./media";

const USERS_KEY = "likeup_demo_users";

// This module only reads the legacy browser directory used by demo UI widgets.
// Registered accounts and authentication sessions are managed by MongoDB/API.
export function getUsers() {
  let storedUsers;
  try {
    storedUsers = localStorage.getItem(USERS_KEY);
  } catch {
    throw new Error("The local demo directory is unavailable in this browser.");
  }
  if (!storedUsers) return [];
  try {
    const users = JSON.parse(storedUsers);
    if (!Array.isArray(users)) throw new Error("Invalid directory data.");
    return users.map((user) => ({
      ...user,
      profilePhoto: user.profilePhoto ? resolveMediaUrl(user.profilePhoto) : "",
    }));
  } catch {
    throw new Error("The local demo directory could not be read.");
  }
}

function saveUsers(users) {
  try {
    localStorage.setItem(USERS_KEY, JSON.stringify(users));
  } catch {
    throw new Error("The local demo directory could not be updated.");
  }
}

export function updateUserFollow(currentUserId, targetUserId, shouldFollow) {
  const currentId = String(currentUserId || "");
  const targetId = String(targetUserId || "");
  if (!currentId || !targetId || currentId === targetId) {
    throw new Error("Choose another user to follow.");
  }

  const users = getUsers();
  const targetIndex = users.findIndex((account) => String(account.id) === targetId);
  if (targetIndex === -1) throw new Error("This demo profile is no longer available.");

  let following = [];
  try {
    const saved = JSON.parse(localStorage.getItem(`likeup_following_${currentId}`) || "[]");
    if (Array.isArray(saved)) following = saved.map(String);
  } catch {
    // Start with an empty local follow list if the old demo data is unreadable.
  }
  const followingSet = new Set(following);
  const followersSet = new Set((users[targetIndex].followers || []).map(String));
  if (shouldFollow) {
    followingSet.add(targetId);
    followersSet.add(currentId);
  } else {
    followingSet.delete(targetId);
    followersSet.delete(currentId);
  }

  users[targetIndex] = { ...users[targetIndex], followers: [...followersSet] };
  saveUsers(users);
  const updatedFollowing = [...followingSet];
  try {
    localStorage.setItem(`likeup_following_${currentId}`, JSON.stringify(updatedFollowing));
  } catch {
    throw new Error("Follow status changed, but could not be saved in this browser.");
  }
  return { id: currentId, following: updatedFollowing };
}
