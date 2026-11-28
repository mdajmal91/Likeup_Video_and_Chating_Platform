import express from "express";
import mongoose from "mongoose";
import rateLimit from "express-rate-limit";
import Status from "../models/Status.js";
import User from "../models/User.js";
import { protect } from "../middleware/authMiddleware.js";
import { uploadChatMedia } from "../controllers/chatMediaController.js";

const router = express.Router();

const statusLimit = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: true, legacyHeaders: false });
const viewLimit = rateLimit({ windowMs: 60_000, limit: 100, standardHeaders: true, legacyHeaders: false });

router.use(protect);

function privacyFor(status) {
  if (status.privacy && typeof status.privacy === "object") {
    return {
      mode: status.privacy.mode || "contacts",
      users: Array.isArray(status.privacy.users) ? status.privacy.users : [],
    };
  }
  const mode = typeof status.privacy === "string" ? status.privacy : "contacts";
  return {
    mode,
    users: mode === "selected" ? (status.allowedUsers || []) : (status.hiddenFromUsers || []),
  };
}

function canViewStatus(status, userId, contactIds) {
  const ownerId = String(status.user?._id || status.user);
  const privacy = privacyFor(status);
  if (ownerId === String(userId) || privacy.mode === "everyone") return true;
  if (privacy.mode === "contacts") return contactIds.has(ownerId);
  const privacyUserIds = privacy.users.map(String);
  if (privacy.mode === "selected") return privacyUserIds.includes(String(userId));
  if (privacy.mode === "hidden") return !privacyUserIds.includes(String(userId));
  return false;
}

async function getContactIds(userId) {
  const currentUser = await User.findById(userId).select("following followers").lean();
  return new Set([
    ...(currentUser?.following || []).map(String),
    ...(currentUser?.followers || []).map(String),
  ]);
}

// Create status (text, image, video)
router.post("/", statusLimit, async (req, res) => {
  try {
    const { text, media, privacy, backgroundColor } = req.body;
    
    if (!text && !media) {
      return res.status(400).json({ success: false, message: "Status content is required." });
    }
    
    if (text && text.length > 500) {
      return res.status(400).json({ success: false, message: "Status text too long (max 500 characters)." });
    }
    
    // Validate privacy settings
    const validPrivacy = ["everyone", "contacts", "selected", "hidden"];
    const privacySettings = privacy || { mode: "contacts" };
    
    if (!validPrivacy.includes(privacySettings.mode)) {
      return res.status(400).json({ success: false, message: "Invalid privacy mode." });
    }
    
    // Validate selected users if mode is "selected" or "hidden"
    if (["selected", "hidden"].includes(privacySettings.mode)) {
      if (!Array.isArray(privacySettings.users)) {
        return res.status(400).json({ success: false, message: "User list required for selected/hidden privacy." });
      }
      const validUserIds = privacySettings.users.filter(id => mongoose.isValidObjectId(id));
      if (validUserIds.length !== privacySettings.users.length) {
        return res.status(400).json({ success: false, message: "Invalid user IDs in privacy settings." });
      }
      // Verify users exist
      const users = await User.find({ _id: { $in: validUserIds } }).select("_id").lean();
      if (users.length !== validUserIds.length) {
        return res.status(404).json({ success: false, message: "One or more users not found." });
      }
      privacySettings.users = validUserIds;
    }
    
    // Validate media
    let mediaData = null;
    if (media) {
      if (typeof media.url !== "string" || !media.url || !media.type) {
        return res.status(400).json({ success: false, message: "Invalid media data." });
      }
      if (!["image", "video"].includes(media.type)) {
        return res.status(400).json({ success: false, message: "Status media must be image or video." });
      }
      let mediaUrl;
      try { mediaUrl = new URL(media.url); } catch { return res.status(400).json({ success: false, message: "Status media URL must be an absolute HTTP(S) URL." }); }
      if (!["http:", "https:"].includes(mediaUrl.protocol)) {
        return res.status(400).json({ success: false, message: "Status media URL must use HTTP or HTTPS." });
      }
      const sizeLimit = media.type === "video" ? 100 * 1024 * 1024 : 10 * 1024 * 1024;
      const mediaSize = Number(media.size) || 0;
      if (mediaSize < 0 || mediaSize > sizeLimit) {
        return res.status(413).json({ success: false, message: `Status ${media.type} must be ${sizeLimit / (1024 * 1024)} MB or smaller.` });
      }
      if (media.mimeType && !String(media.mimeType).toLowerCase().startsWith(`${media.type}/`)) {
        return res.status(400).json({ success: false, message: "Status media type does not match its MIME type." });
      }
      mediaData = {
        url: mediaUrl.toString(),
        type: media.type,
        name: media.name || "",
        size: media.size || 0,
        mimeType: media.mimeType || "",
        duration: media.duration || 0,
        width: media.width || 0,
        height: media.height || 0,
      };
    }
    
    // Expire after 24 hours
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
    
    const status = await Status.create({
      user: req.user._id,
      type: mediaData?.type || "text",
      text: text?.trim() || "",
      media: mediaData,
      privacy: privacySettings,
      backgroundColor: backgroundColor || "",
      expiresAt,
    });
    
    const populatedStatus = await Status.findById(status._id)
      .populate("user", "name username profilePhoto")
      .populate("views.user", "name username profilePhoto")
      .lean();
    
    return res.status(201).json({ success: true, data: populatedStatus });
  } catch (error) {
    console.error("Create status error:", error);
    return res.status(500).json({ success: false, message: "Failed to create status." });
  }
});

// Get status feed for current user (statuses from contacts + own)
router.get("/feed", async (req, res) => {
  try {
    const now = new Date();
    
    // Get user's contacts (following + followers = mutual or followed)
    const contactIds = await getContactIds(req.user._id);
    
    // Build query for visible statuses
    const query = {
      expiresAt: { $gt: now },
      $or: [
        { user: req.user._id }, // Own statuses always visible
        { "privacy.mode": "everyone" },
        { privacy: "everyone" },
        { "privacy.mode": "contacts", user: { $in: [...contactIds] } },
        { privacy: "contacts", user: { $in: [...contactIds] } },
        { "privacy.mode": "selected", "privacy.users": req.user._id },
        { privacy: "selected", allowedUsers: req.user._id },
        { "privacy.mode": "hidden", "privacy.users": { $ne: req.user._id } },
        { privacy: "hidden", hiddenFromUsers: { $ne: req.user._id } },
      ]
    };
    
    const statuses = await Status.find(query)
      .populate("user", "name username profilePhoto")
      .populate("views.user", "name username profilePhoto")
      .sort({ createdAt: -1 })
      .lean();
    
    // Group by user
    const statusMap = new Map();
    for (const status of statuses) {
      const userId = String(status.user._id);
      if (!statusMap.has(userId)) {
        statusMap.set(userId, {
          user: status.user,
          statuses: [],
          hasUnviewed: false,
        });
      }
      const userStatuses = statusMap.get(userId);
      userStatuses.statuses.push(status);
      if (String(status.user._id) !== String(req.user._id)
        && !status.views.some((view) => String(view.user?._id || view.user) === String(req.user._id))) {
        userStatuses.hasUnviewed = true;
      }
    }
    
    // Sort: own status first, then by latest status time
    const feed = Array.from(statusMap.values()).sort((a, b) => {
      if (String(a.user._id) === String(req.user._id)) return -1;
      if (String(b.user._id) === String(req.user._id)) return 1;
      const aLatest = new Date(a.statuses[0].createdAt);
      const bLatest = new Date(b.statuses[0].createdAt);
      return bLatest - aLatest;
    });
    
    return res.json({ success: true, data: feed });
  } catch (error) {
    console.error("Get status feed error:", error);
    return res.status(500).json({ success: false, message: "Failed to fetch status feed." });
  }
});

// Get single status by ID
router.get("/:statusId", async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.statusId)) {
      return res.status(400).json({ success: false, message: "Invalid status ID." });
    }
    
    const now = new Date();
    const status = await Status.findOne({ _id: req.params.statusId, expiresAt: { $gt: now } })
      .populate("user", "name username profilePhoto")
      .populate("views.user", "name username profilePhoto")
      .lean();
    
    if (!status) {
      return res.status(404).json({ success: false, message: "Status not found or expired." });
    }
    
    // Check privacy
    const contactIds = await getContactIds(req.user._id);
    if (!canViewStatus(status, req.user._id, contactIds)) {
      return res.status(403).json({ success: false, message: "Not authorized to view this status." });
    }
    
    return res.json({ success: true, data: status });
  } catch (error) {
    console.error("Get status error:", error);
    return res.status(500).json({ success: false, message: "Failed to fetch status." });
  }
});

// View status (mark as viewed)
router.post("/:statusId/view", viewLimit, async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.statusId)) {
      return res.status(400).json({ success: false, message: "Invalid status ID." });
    }
    
    const now = new Date();
    const status = await Status.findOne({ _id: req.params.statusId, expiresAt: { $gt: now } });
    
    if (!status) {
      return res.status(404).json({ success: false, message: "Status not found or expired." });
    }
    
    // Check privacy (same as above)
    const contactIds = await getContactIds(req.user._id);
    if (!canViewStatus(status, req.user._id, contactIds)) {
      return res.status(403).json({ success: false, message: "Not authorized to view this status." });
    }
    
    // Add view if not already viewed
    const alreadyViewed = status.views.some(v => String(v.user) === String(req.user._id));
    if (!alreadyViewed) {
      status.views.push({ user: req.user._id, viewedAt: new Date() });
      await status.save();
    }
    
    return res.json({ success: true });
  } catch (error) {
    console.error("View status error:", error);
    return res.status(500).json({ success: false, message: "Failed to mark status as viewed." });
  }
});

// Get viewers of own status
router.get("/:statusId/views", async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.statusId)) {
      return res.status(400).json({ success: false, message: "Invalid status ID." });
    }
    
    const status = await Status.findOne({ _id: req.params.statusId, user: req.user._id })
      .populate("views.user", "name username profilePhoto")
      .lean();
    
    if (!status) {
      return res.status(404).json({ success: false, message: "Status not found or not yours." });
    }
    
    return res.json({ 
      success: true, 
      data: status.views.map(v => ({
        user: v.user,
        viewedAt: v.viewedAt,
      }))
    });
  } catch (error) {
    console.error("Get status views error:", error);
    return res.status(500).json({ success: false, message: "Failed to fetch viewers." });
  }
});

// Delete own status
router.delete("/:statusId", async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.statusId)) {
      return res.status(400).json({ success: false, message: "Invalid status ID." });
    }
    
    const result = await Status.deleteOne({ _id: req.params.statusId, user: req.user._id });
    
    if (result.deletedCount === 0) {
      return res.status(404).json({ success: false, message: "Status not found or not yours." });
    }
    
    return res.json({ success: true });
  } catch (error) {
    console.error("Delete status error:", error);
    return res.status(500).json({ success: false, message: "Failed to delete status." });
  }
});

// Get user's own statuses
router.get("/user/me", async (req, res) => {
  try {
    const now = new Date();
    const statuses = await Status.find({ user: req.user._id, expiresAt: { $gt: now } })
      .populate("views.user", "name username profilePhoto")
      .sort({ createdAt: -1 })
      .lean();
    
    return res.json({ success: true, data: statuses });
  } catch (error) {
    console.error("Get own statuses error:", error);
    return res.status(500).json({ success: false, message: "Failed to fetch your statuses." });
  }
});

// Get specific user's statuses (for profile view)
router.get("/user/:userId", async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.userId)) {
      return res.status(400).json({ success: false, message: "Invalid user ID." });
    }
    
    const now = new Date();
    
    // Check privacy
    const contactIds = await getContactIds(req.user._id);
    
    const targetUser = await User.findById(req.params.userId).select("_id").lean();
    if (!targetUser) {
      return res.status(404).json({ success: false, message: "User not found." });
    }
    
    const query = { user: req.params.userId, expiresAt: { $gt: now } };
    const statuses = await Status.find(query)
      .populate("views.user", "name username profilePhoto")
      .sort({ createdAt: -1 })
      .lean();
    
    // Filter by privacy
    const visibleStatuses = statuses.filter((status) => canViewStatus(status, req.user._id, contactIds));
    
    return res.json({ success: true, data: visibleStatuses });
  } catch (error) {
    console.error("Get user statuses error:", error);
    return res.status(500).json({ success: false, message: "Failed to fetch user statuses." });
  }
});

export default router;
