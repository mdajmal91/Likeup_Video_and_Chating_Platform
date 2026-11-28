import express from "express";
import mongoose from "mongoose";
import { randomUUID } from "node:crypto";
import Notification from "../models/Notification.js";
import User from "../models/User.js";
import { protect } from "../middleware/authMiddleware.js";
import { createActivityNotification } from "../services/notificationService.js";

const router = express.Router();
router.use(protect);

router.get("/", async (req, res) => {
  try {
    const page = Math.max(1, Math.min(Number.parseInt(req.query.page, 10) || 1, 100_000));
    const limit = Math.max(1, Math.min(Number.parseInt(req.query.limit, 10) || 20, 50));
    const recipient = req.user._id;
    const [data, total, unreadCount] = await Promise.all([
      Notification.find({ recipient }).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit)
        .populate("actor", "name username profilePhoto")
        .populate("post", "postType title caption thumbnailUrl")
        .lean(),
      Notification.countDocuments({ recipient }),
      Notification.countDocuments({ recipient, readAt: null }),
    ]);
    return res.json({ success: true, data, unreadCount, pagination: { page, limit, total, pages: Math.ceil(total / limit) } });
  } catch (error) {
    console.error("Notifications fetch failed:", error.name || "database error");
    return res.status(503).json({ success: false, message: "Notifications are temporarily unavailable." });
  }
});

router.post("/read-all", async (req, res) => {
  try {
    await Notification.updateMany({ recipient: req.user._id, readAt: null }, { $set: { readAt: new Date() } });
    return res.json({ success: true });
  } catch (error) {
    console.error("Notifications read-all failed:", error.name || "database error");
    return res.status(503).json({ success: false, message: "Notifications could not be marked as read." });
  }
});

router.post("/:id/follow-request/accept", async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ success: false, message: "Invalid notification ID." });
  try {
    const notification = await Notification.findOneAndUpdate(
      { _id: req.params.id, recipient: req.user._id, type: "follow_request", requestStatus: "pending" },
      { $set: { requestStatus: "accepted", readAt: new Date() } },
      { new: true },
    );
    if (!notification) return res.status(409).json({ success: false, message: "This follow request is no longer pending." });
    const requesterId = notification.actor;
    try {
      await User.updateOne({ _id: req.user._id }, { $addToSet: { followers: requesterId }, $pull: { followRequests: requesterId } });
      await User.updateOne({ _id: requesterId }, { $addToSet: { following: req.user._id }, $pull: { sentFollowRequests: req.user._id } });
    } catch (error) {
      await Promise.all([
        User.updateOne({ _id: req.user._id }, { $pull: { followers: requesterId } }).catch(() => {}),
        User.updateOne({ _id: requesterId }, { $pull: { following: req.user._id } }).catch(() => {}),
        User.updateOne({ _id: req.user._id }, { $addToSet: { followRequests: requesterId } }).catch(() => {}),
        User.updateOne({ _id: requesterId }, { $addToSet: { sentFollowRequests: req.user._id } }).catch(() => {}),
        Notification.updateOne({ _id: notification._id }, { $set: { requestStatus: "pending", readAt: null } }).catch(() => {}),
      ]);
      throw error;
    }
    await createActivityNotification({ recipient: requesterId, actor: req.user._id, type: "follow", sourceKey: `follow:${randomUUID()}`, message: "Your follow request was accepted." });
    return res.json({ success: true, status: "accepted" });
  } catch (error) {
    console.error("Follow request acceptance failed:", error.name || "database error");
    return res.status(503).json({ success: false, message: "The follow request could not be accepted. Please retry." });
  }
});

router.post("/:id/follow-request/reject", async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ success: false, message: "Invalid notification ID." });
  try {
    const notification = await Notification.findOneAndUpdate(
      { _id: req.params.id, recipient: req.user._id, type: "follow_request", requestStatus: "pending" },
      { $set: { requestStatus: "rejected", readAt: new Date() } },
      { new: true },
    );
    if (!notification) return res.status(409).json({ success: false, message: "This follow request is no longer pending." });
    await Promise.all([
      User.updateOne({ _id: req.user._id }, { $pull: { followRequests: notification.actor } }),
      User.updateOne({ _id: notification.actor }, { $pull: { sentFollowRequests: req.user._id } }),
    ]);
    return res.json({ success: true, status: "rejected" });
  } catch (error) {
    console.error("Follow request rejection failed:", error.name || "database error");
    return res.status(503).json({ success: false, message: "The follow request could not be declined. Please retry." });
  }
});

router.post("/:id/read", async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ success: false, message: "Invalid notification ID." });
  try {
    const notification = await Notification.findOneAndUpdate(
      { _id: req.params.id, recipient: req.user._id, readAt: null },
      { $set: { readAt: new Date() } },
      { new: true },
    );
    if (!notification && !(await Notification.exists({ _id: req.params.id, recipient: req.user._id }))) {
      return res.status(404).json({ success: false, message: "Notification not found." });
    }
    return res.json({ success: true });
  } catch (error) {
    console.error("Notification read failed:", error.name || "database error");
    return res.status(503).json({ success: false, message: "Notification could not be marked as read." });
  }
});

export default router;
