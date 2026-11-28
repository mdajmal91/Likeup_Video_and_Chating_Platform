import express from "express";
import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import multer from "multer";
import rateLimit from "express-rate-limit";
import ChatMessage from "../models/ChatMessage.js";
import User from "../models/User.js";
import Notification from "../models/Notification.js";
import { protect } from "../middleware/authMiddleware.js";
import { getIO } from "../socket/index.js";
import { uploadChatMedia, getChatUploadLimits } from "../controllers/chatMediaController.js";
import { createActivityNotification } from "../services/notificationService.js";

const router = express.Router();
const messageLimit = rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: true, legacyHeaders: false });
const mediaLimit = rateLimit({ windowMs: 15 * 60 * 1000, limit: 200, standardHeaders: true, legacyHeaders: false });
const followLimit = rateLimit({ windowMs: 60_000, limit: 40, standardHeaders: true, legacyHeaders: false });

// Chat media stays in memory so it can be streamed to the active storage driver.
const chatUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 100 * 1024 * 1024, files: 1 },
});
router.use(protect);

router.get("/media/limits", getChatUploadLimits);
router.post("/media", mediaLimit, chatUpload.single("file"), uploadChatMedia);

router.get("/following", async (req, res) => {
  const account = await User.findById(req.user._id).select("following sentFollowRequests").lean();
  return res.json({ success: true, data: {
    following: (account?.following || []).map(String),
    requested: (account?.sentFollowRequests || []).map(String),
  } });
});

function directKey(first, second) {
  return [String(first), String(second)].sort().join(":");
}

// Search users
router.get("/users", async (req, res) => {
  const search = typeof req.query.search === "string" ? req.query.search.trim().slice(0, 80) : "";
  const match = { _id: { $ne: req.user._id } };
  if (search) {
    const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const pattern = new RegExp(escaped, "i");
    match.$or = [{ name: pattern }, { username: pattern }];
  }
  const users = await User.find(match).select("name username profilePhoto bio isOnline lastSeen isPrivate followers").sort({ name: 1 }).limit(30).lean();
  return res.json({ success: true, data: users.map((user) => ({
    id: String(user._id), name: user.name || "LikeUp User", username: user.username || "",
    profilePhoto: user.profilePhoto || "", bio: user.bio || "",
    isPrivate: Boolean(user.isPrivate), followersCount: (user.followers || []).length,
    online: Boolean(user.isOnline), lastSeen: user.lastSeen || null,
  })) });
});

router.get("/users/:userId", async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.userId)) {
    return res.status(400).json({ success: false, message: "Invalid user ID." });
  }
  const account = await User.findById(req.params.userId)
    .select("name username email mobile profilePhoto coverPhoto bio location website isPrivate followers following followRequests")
    .lean();
  if (!account) return res.status(404).json({ success: false, message: "User not found." });
  const isSelf = String(account._id) === String(req.user._id);
  const isFollowing = (account.followers || []).some((id) => String(id) === String(req.user._id));
  const isRequested = (account.followRequests || []).some((id) => String(id) === String(req.user._id));
  const canSeeConnections = isSelf || !account.isPrivate || isFollowing;
  const data = {
    id: String(account._id), name: account.name || "LikeUp User", username: account.username || "",
    profilePhoto: account.profilePhoto || "", coverPhoto: account.coverPhoto || "", bio: account.bio || "",
    website: account.website || "", isPrivate: Boolean(account.isPrivate),
    followersCount: (account.followers || []).length, followingCount: (account.following || []).length,
    followState: isFollowing ? "following" : isRequested ? "requested" : "none",
    followers: canSeeConnections ? (account.followers || []).map(String) : [],
    following: canSeeConnections ? (account.following || []).map(String) : [],
  };
  if (isSelf) Object.assign(data, { email: account.email || "", mobile: account.mobile || "", location: account.location || "" });
  return res.json({ success: true, data });
});

router.post("/users/:userId/follow", followLimit, async (req, res) => {
  const targetId = req.params.userId;
  const followerId = String(req.user._id);
  if (!mongoose.isValidObjectId(targetId)) return res.status(400).json({ success: false, message: "Invalid user ID." });
  if (targetId === followerId) return res.status(400).json({ success: false, message: "You cannot follow yourself." });
  try {
    const target = await User.findById(targetId).select("isPrivate followers").lean();
    if (!target) return res.status(404).json({ success: false, message: "User not found." });
    if ((target.followers || []).some((id) => String(id) === followerId)) {
      await User.updateOne({ _id: req.user._id }, { $addToSet: { following: target._id } });
      return res.json({ success: true, status: "following", following: true });
    }

    if (target.isPrivate) {
      const result = await User.updateOne({ _id: targetId }, { $addToSet: { followRequests: req.user._id } });
      if (!result.matchedCount) return res.status(404).json({ success: false, message: "User not found." });
      try {
        await User.updateOne({ _id: req.user._id }, { $addToSet: { sentFollowRequests: target._id } });
      } catch (error) {
        if (result.modifiedCount) await User.updateOne({ _id: targetId }, { $pull: { followRequests: req.user._id } }).catch(() => {});
        throw error;
      }
      if (result.modifiedCount) await createActivityNotification({
        recipient: targetId,
        actor: req.user._id,
        type: "follow_request",
        requestStatus: "pending",
        sourceKey: `follow-request:${randomUUID()}`,
      });
      return res.json({ success: true, status: "requested", following: false });
    }

    const currentResult = await User.updateOne(
      { _id: req.user._id },
      { $addToSet: { following: target._id }, $pull: { sentFollowRequests: target._id } },
    );
    try {
      const targetResult = await User.updateOne(
        { _id: targetId, isPrivate: false },
        { $addToSet: { followers: req.user._id }, $pull: { followRequests: req.user._id } },
      );
      if (!targetResult.matchedCount) {
        if (currentResult.modifiedCount) await User.updateOne({ _id: req.user._id }, { $pull: { following: target._id } }).catch(() => {});
        return res.status(409).json({ success: false, message: "This account's privacy changed. Refresh the profile and retry." });
      }
    } catch (error) {
      if (currentResult.modifiedCount) await User.updateOne({ _id: req.user._id }, { $pull: { following: target._id } }).catch(() => {});
      throw error;
    }
    if (currentResult.modifiedCount) await createActivityNotification({
      recipient: targetId,
      actor: req.user._id,
      type: "follow",
      sourceKey: `follow:${randomUUID()}`,
    });
    return res.json({ success: true, status: "following", following: true });
  } catch (error) {
    console.error("Follow update failed:", error.name || "database error");
    return res.status(503).json({ success: false, message: "Follow status could not be saved. Please retry." });
  }
});

router.delete("/users/:userId/follow", followLimit, async (req, res) => {
  const targetId = req.params.userId;
  if (!mongoose.isValidObjectId(targetId)) return res.status(400).json({ success: false, message: "Invalid user ID." });
  if (String(targetId) === String(req.user._id)) return res.status(400).json({ success: false, message: "You cannot unfollow yourself." });
  try {
    await Promise.all([
      User.updateOne({ _id: req.user._id }, { $pull: { following: targetId, sentFollowRequests: targetId } }),
      User.updateOne({ _id: targetId }, { $pull: { followers: req.user._id, followRequests: req.user._id } }),
    ]);
    await Notification.updateMany(
      { recipient: targetId, actor: req.user._id, type: "follow_request", requestStatus: "pending" },
      { $set: { requestStatus: "rejected", readAt: new Date() } },
    );
    return res.json({ success: true, status: "none", following: false });
  } catch (error) {
    console.error("Unfollow update failed:", error.name || "database error");
    return res.status(503).json({ success: false, message: "Follow status could not be removed. Please retry." });
  }
});

// Get conversations list
router.get("/conversations", async (req, res) => {
  const rows = await ChatMessage.find({ deletedFor: { $ne: req.user._id }, $or: [{ sender: req.user._id }, { recipient: req.user._id }] })
    .sort({ createdAt: -1 }).limit(500).lean();
  const latestByPeer = new Map();
  for (const row of rows) {
    const peerId = String(row.sender) === String(req.user._id) ? String(row.recipient) : String(row.sender);
    if (!latestByPeer.has(peerId)) latestByPeer.set(peerId, row);
  }
  const peers = await User.find({ _id: { $in: [...latestByPeer.keys()] } }).select("name username profilePhoto bio isOnline lastSeen").lean();
  const unreadRows = await ChatMessage.aggregate([
    { $match: { recipient: req.user._id, readAt: null, deletedFor: { $ne: req.user._id } } },
    { $group: { _id: "$sender", count: { $sum: 1 } } },
  ]);
  const unreadByPeer = new Map(unreadRows.map((row) => [String(row._id), row.count]));
  const data = peers.map((peer) => {
    const last = latestByPeer.get(String(peer._id));
    const isMe = String(last.sender) === String(req.user._id);
    return {
      id: String(peer._id), name: peer.name || "LikeUp User", username: peer.username || "",
      avatar: peer.profilePhoto || "", about: peer.bio || "", type: "personal",
      online: Boolean(peer.isOnline), lastSeen: peer.lastSeen || null,
      lastMessage: last.text || (last.attachment?.name ? last.type : ""),
      lastMessageAt: last.createdAt,
      unreadCount: unreadByPeer.get(String(peer._id)) || 0,
      isMe,
      deliveryStatus: last.readAt ? "read" : isMe ? (last.deliveredAt ? "delivered" : "sent") : "delivered",
    };
  }).sort((a, b) => new Date(b.lastMessageAt) - new Date(a.lastMessageAt));
  return res.json({ success: true, data });
});

// Get direct messages
router.get("/direct/:userId/messages", async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.userId) || String(req.user._id) === req.params.userId) {
    return res.status(400).json({ success: false, message: "Invalid chat participant." });
  }
  const recipient = await User.exists({ _id: req.params.userId });
  if (!recipient) return res.status(404).json({ success: false, message: "User not found." });
  const before = req.query.before ? new Date(req.query.before) : null;
  if (before && Number.isNaN(before.getTime())) return res.status(400).json({ success: false, message: "Invalid message cursor." });
  const query = { directKey: directKey(req.user._id, req.params.userId), deletedFor: { $ne: req.user._id } };
  if (before) query.createdAt = { $lt: before };
  const messages = await ChatMessage.find(query).sort({ createdAt: -1 }).limit(50)
    .populate("replyTo", "text sender type attachment clientId")
    .lean();
  return res.json({ success: true, data: messages.reverse().map((message) => ({
    id: message.clientId,
    sender: String(message.sender) === String(req.user._id) ? "me" : "other",
    text: message.text,
    type: message.type,
    attachment: message.attachment,
    replyTo: message.replyTo ? {
      id: message.replyTo.clientId,
      text: message.replyTo.text,
      sender: String(message.replyTo.sender) === String(req.user._id) ? "me" : "other",
      type: message.replyTo.type,
      attachment: message.replyTo.attachment,
    } : null,
    createdAt: message.createdAt,
    time: new Date(message.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
    deliveryStatus: message.readAt ? "read" : String(message.sender) === String(req.user._id) ? (message.deliveredAt ? "delivered" : "sent") : "delivered",
  })) });
});

// Mark messages as read
router.patch("/direct/:userId/read", async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.userId) || String(req.user._id) === req.params.userId) {
    return res.status(400).json({ success: false, message: "Invalid chat participant." });
  }
  const key = directKey(req.user._id, req.params.userId);
  await ChatMessage.updateMany(
    { directKey: key, recipient: req.user._id, readAt: null },
    { $set: { readAt: new Date() } }
  );
  return res.json({ success: true });
});

// Delete all messages for current user in a conversation
router.delete("/direct/:userId/messages", async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.userId) || String(req.user._id) === req.params.userId) {
    return res.status(400).json({ success: false, message: "Invalid chat participant." });
  }
  const result = await ChatMessage.updateMany(
    { directKey: directKey(req.user._id, req.params.userId), deletedFor: { $ne: req.user._id } },
    { $addToSet: { deletedFor: req.user._id } },
  );
  return res.json({ success: true, deletedCount: result.modifiedCount });
});

// Delete single message for current user
router.delete("/direct/:userId/messages/:messageId", async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.userId) || String(req.user._id) === req.params.userId) {
    return res.status(400).json({ success: false, message: "Invalid chat participant." });
  }
  const result = await ChatMessage.updateOne(
    { directKey: directKey(req.user._id, req.params.userId), clientId: req.params.messageId },
    { $addToSet: { deletedFor: req.user._id } },
  );
  if (!result.matchedCount) return res.status(404).json({ success: false, message: "Message not found." });
  return res.json({ success: true });
});

// Send message (text, media, reply)
router.post("/direct/:userId/messages", messageLimit, async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.userId) || String(req.user._id) === req.params.userId) {
    return res.status(400).json({ success: false, message: "Invalid chat participant." });
  }
  
  const clientId = typeof req.body?.clientId === "string" ? req.body.clientId.trim() : "";
  const text = typeof req.body?.text === "string" ? req.body.text.trim() : "";
  const type = typeof req.body?.type === "string" ? req.body.type : "text";
  const attachment = req.body?.attachment || null;
  const replyTo = req.body?.replyTo || null;
  
  if (!clientId || !/^[\w-]{8,100}$/.test(clientId)) {
    return res.status(400).json({ success: false, message: "Valid clientId is required." });
  }
  
  const validTypes = ["text", "image", "video", "audio", "file", "voice", "system"];
  if (!validTypes.includes(type)) {
    return res.status(400).json({ success: false, message: "Invalid message type." });
  }
  
  if (type === "text" && (!text || text.length > 4000)) {
    return res.status(400).json({ success: false, message: "Text message required (max 4000 chars)." });
  }
  
  if (["image", "video", "audio", "file", "voice"].includes(type) && !attachment) {
    return res.status(400).json({ success: false, message: "Attachment data required for media messages." });
  }
  
  if (!(await User.exists({ _id: req.params.userId }))) {
    return res.status(404).json({ success: false, message: "User not found." });
  }
  
  // Validate replyTo if provided
  let replyToMessage = null;
  if (replyTo) {
    if (!mongoose.isValidObjectId(replyTo)) {
      return res.status(400).json({ success: false, message: "Invalid replyTo message ID." });
    }
    replyToMessage = await ChatMessage.findOne({ _id: replyTo, directKey: directKey(req.user._id, req.params.userId) });
    if (!replyToMessage) {
      return res.status(404).json({ success: false, message: "Reply target message not found." });
    }
  }
  
  const key = directKey(req.user._id, req.params.userId);
  try {
    const messageData = {
      directKey: key,
      sender: req.user._id,
      recipient: req.params.userId,
      clientId,
      deliveredAt: null,
      text,
      type,
      attachment,
      replyTo: replyToMessage?._id || null,
    };
    
    const message = await ChatMessage.findOneAndUpdate(
      { directKey: key, sender: req.user._id, clientId },
      { $setOnInsert: messageData },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    ).populate("replyTo", "text sender type attachment clientId").lean();

    await createActivityNotification({
      recipient: message.recipient,
      actor: req.user._id,
      type: "message",
      message: message.text || (message.type === "text" ? "Sent you a message" : `Sent a ${message.type} attachment`),
      sourceKey: `message:${key}:${message.clientId}`,
    });

    // Real-time fanout to the recipient (and any other of the sender's devices
    // in the conversation room). REST is the source of truth for persistence.
    try {
      const io = getIO();
      if (io) {
        const payload = {
          id: message.clientId,
          clientId: message.clientId,
          directKey: message.directKey,
          senderId: String(message.sender),
          senderName: req.user.name,
          senderUsername: req.user.username,
          senderAvatar: req.user.profilePhoto || "",
          recipientId: String(message.recipient),
          text: message.text,
          type: message.type,
          attachment: message.attachment,
          createdAt: message.createdAt,
          readAt: message.readAt,
          deliveredAt: message.deliveredAt || null,
        };
        const room = `direct:${key}`;
        io.to(room).emit("message:new", payload);
        io.to(`user:${message.recipient}`).emit("message:new", payload);
      }
    } catch (emitError) {
      console.error("Chat fanout emit failed:", emitError?.message || emitError);
    }

    return res.status(200).json({ success: true, data: {
      id: message.clientId,
      sender: "me",
      text: message.text,
      type: message.type,
      attachment: message.attachment,
      replyTo: message.replyTo ? {
        id: message.replyTo.clientId,
        text: message.replyTo.text,
        sender: "other",
        type: message.replyTo.type,
        attachment: message.replyTo.attachment,
      } : null,
      createdAt: message.createdAt,
      time: new Date(message.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
      deliveryStatus: message.readAt ? "read" : message.deliveredAt ? "delivered" : "sent",
    } });
  } catch (error) {
    if (error.code === 11000) {
      const message = await ChatMessage.findOne({ directKey: key, sender: req.user._id, clientId })
        .populate("replyTo", "text sender type attachment clientId")
        .lean();
      if (message) return res.json({ success: true, data: {
        id: message.clientId, sender: "me", text: message.text, type: message.type,
        attachment: message.attachment, replyTo: message.replyTo ? {
          id: message.replyTo.clientId, text: message.replyTo.text, sender: "other", type: message.replyTo.type,
          attachment: message.replyTo.attachment,
        } : null, createdAt: message.createdAt,
        time: new Date(message.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }), deliveryStatus: message.readAt ? "read" : message.deliveredAt ? "delivered" : "sent",
      } });
    }
    throw error;
  }
});

export default router;
