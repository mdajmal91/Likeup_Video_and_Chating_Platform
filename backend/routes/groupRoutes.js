import express from "express";
import mongoose from "mongoose";
import rateLimit from "express-rate-limit";
import Group from "../models/Group.js";
import GroupMessage from "../models/GroupMessage.js";
import User from "../models/User.js";
import { protect } from "../middleware/authMiddleware.js";
import { uploadChatMedia } from "../controllers/chatMediaController.js";
import { getIO } from "../socket/index.js";
import { createActivityNotification } from "../services/notificationService.js";

const router = express.Router();

const groupLimit = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: true, legacyHeaders: false });
const messageLimit = rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: true, legacyHeaders: false });

router.use(protect);

// Create a group
router.post("/", groupLimit, async (req, res) => {
  try {
    const { name, memberIds, about, avatar } = req.body;
    
    if (!name || !name.trim()) {
      return res.status(400).json({ success: false, message: "Group name is required." });
    }
    
    if (!Array.isArray(memberIds) || memberIds.length < 1) {
      return res.status(400).json({ success: false, message: "At least one member is required." });
    }
    
    // Validate all member IDs
    const validMemberIds = memberIds.filter(id => mongoose.isValidObjectId(id));
    if (validMemberIds.length !== memberIds.length) {
      return res.status(400).json({ success: false, message: "Invalid member IDs." });
    }
    
    // Add creator to members
    const allMembers = [...new Set([String(req.user._id), ...validMemberIds])];
    
    // Verify all users exist
    const users = await User.find({ _id: { $in: allMembers } }).select("_id").lean();
    if (users.length !== allMembers.length) {
      return res.status(404).json({ success: false, message: "One or more users not found." });
    }
    
    const group = await Group.create({
      name: name.trim(),
      members: allMembers,
      admin: req.user._id,
      adminIds: [String(req.user._id)],
      about: about?.trim() || "",
      description: about?.trim() || "",
      avatar: avatar || "",
      createdBy: req.user._id,
    });
    
    // Add system message
    await GroupMessage.create({
      group: group._id,
      sender: req.user._id,
      clientId: `system-${Date.now()}`,
      text: `${group.name} group was created.`,
      type: "system",
    });
    
    const populatedGroup = await Group.findById(group._id)
      .populate("members", "name username profilePhoto")
      .populate("adminIds", "name username")
      .lean();
    
    return res.status(201).json({ success: true, data: populatedGroup });
  } catch (error) {
    console.error("Create group error:", error);
    return res.status(500).json({ success: false, message: "Failed to create group." });
  }
});

// Get user's groups
router.get("/", async (req, res) => {
  try {
    const groups = await Group.find({ members: req.user._id })
      .populate("members", "name username profilePhoto")
      .populate("adminIds", "name username")
      .populate("createdBy", "name username")
      .sort({ updatedAt: -1 })
      .lean();
    
    return res.json({ success: true, data: groups });
  } catch (error) {
    console.error("Get groups error:", error);
    return res.status(500).json({ success: false, message: "Failed to fetch groups." });
  }
});

// Get group by ID
router.get("/:groupId", async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.groupId)) {
      return res.status(400).json({ success: false, message: "Invalid group ID." });
    }
    
    const group = await Group.findOne({ _id: req.params.groupId, members: req.user._id })
      .populate("members", "name username profilePhoto")
      .populate("adminIds", "name username")
      .populate("createdBy", "name username")
      .lean();
    
    if (!group) {
      return res.status(404).json({ success: false, message: "Group not found or you are not a member." });
    }
    
    return res.json({ success: true, data: group });
  } catch (error) {
    console.error("Get group error:", error);
    return res.status(500).json({ success: false, message: "Failed to fetch group." });
  }
});

// Update group (admin only)
router.patch("/:groupId", groupLimit, async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.groupId)) {
      return res.status(400).json({ success: false, message: "Invalid group ID." });
    }
    
    const group = await Group.findById(req.params.groupId);
    if (!group) {
      return res.status(404).json({ success: false, message: "Group not found." });
    }
    
    const isAdmin = group.adminIds.some(id => String(id) === String(req.user._id));
    if (!isAdmin) {
      return res.status(403).json({ success: false, message: "Only admins can update the group." });
    }
    
    const { name, about, avatar } = req.body;
    const updates = {};
    if (name && name.trim()) updates.name = name.trim();
    if (about !== undefined) updates.about = about.trim();
    if (avatar !== undefined) updates.avatar = avatar;
    
    const updatedGroup = await Group.findByIdAndUpdate(
      req.params.groupId,
      { $set: updates },
      { new: true }
    )
      .populate("members", "name username profilePhoto")
      .populate("adminIds", "name username")
      .lean();
    
    return res.json({ success: true, data: updatedGroup });
  } catch (error) {
    console.error("Update group error:", error);
    return res.status(500).json({ success: false, message: "Failed to update group." });
  }
});

// Add members (admin only)
router.post("/:groupId/members", groupLimit, async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.groupId)) {
      return res.status(400).json({ success: false, message: "Invalid group ID." });
    }
    
    const { memberIds } = req.body;
    if (!Array.isArray(memberIds) || memberIds.length === 0) {
      return res.status(400).json({ success: false, message: "Member IDs are required." });
    }
    
    const group = await Group.findById(req.params.groupId);
    if (!group) {
      return res.status(404).json({ success: false, message: "Group not found." });
    }
    
    const isAdmin = group.adminIds.some(id => String(id) === String(req.user._id));
    if (!isAdmin) {
      return res.status(403).json({ success: false, message: "Only admins can add members." });
    }
    
    const validMemberIds = memberIds.filter(id => mongoose.isValidObjectId(id));
    const newMembers = validMemberIds.filter(id => !group.members.some(m => String(m) === id));
    
    if (newMembers.length > 0) {
      const users = await User.find({ _id: { $in: newMembers } }).select("_id").lean();
      if (users.length !== newMembers.length) {
        return res.status(404).json({ success: false, message: "One or more users not found." });
      }
      
      group.members.push(...newMembers);
      await group.save();
      
      // Add system message
      const newUsers = await User.find({ _id: { $in: newMembers } }).select("name").lean();
      await GroupMessage.create({
        group: group._id,
        sender: req.user._id,
        clientId: `system-${Date.now()}`,
        text: `${newUsers.map(u => u.name).join(", ")} ${newMembers.length === 1 ? "was" : "were"} added to the group.`,
        type: "system",
      });
    }
    
    const updatedGroup = await Group.findById(req.params.groupId)
      .populate("members", "name username profilePhoto")
      .populate("adminIds", "name username")
      .lean();
    
    return res.json({ success: true, data: updatedGroup });
  } catch (error) {
    console.error("Add members error:", error);
    return res.status(500).json({ success: false, message: "Failed to add members." });
  }
});

// Remove member (admin only, or self-leave)
router.delete("/:groupId/members/:memberId", groupLimit, async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.groupId) || !mongoose.isValidObjectId(req.params.memberId)) {
      return res.status(400).json({ success: false, message: "Invalid group or member ID." });
    }
    
    const group = await Group.findById(req.params.groupId);
    if (!group) {
      return res.status(404).json({ success: false, message: "Group not found." });
    }
    
    const isAdmin = group.adminIds.some(id => String(id) === String(req.user._id));
    const isSelf = String(req.user._id) === req.params.memberId;
    
    if (!isAdmin && !isSelf) {
      return res.status(403).json({ success: false, message: "Not authorized to remove this member." });
    }
    
    // Can't remove last admin
    if (isAdmin && group.adminIds.length === 1 && String(group.adminIds[0]) === req.params.memberId) {
      return res.status(400).json({ success: false, message: "Cannot remove the last admin. Transfer admin role first." });
    }
    
    group.members = group.members.filter(m => String(m) !== req.params.memberId);
    group.adminIds = group.adminIds.filter(a => String(a) !== req.params.memberId);
    await group.save();
    
    // Add system message
    const removedUser = await User.findById(req.params.memberId).select("name").lean();
    if (removedUser) {
      await GroupMessage.create({
        group: group._id,
        sender: req.user._id,
        clientId: `system-${Date.now()}`,
        text: `${removedUser.name} ${isSelf ? "left" : "was removed from"} the group.`,
        type: "system",
      });
    }
    
    const updatedGroup = await Group.findById(req.params.groupId)
      .populate("members", "name username profilePhoto")
      .populate("adminIds", "name username")
      .lean();
    
    return res.json({ success: true, data: updatedGroup });
  } catch (error) {
    console.error("Remove member error:", error);
    return res.status(500).json({ success: false, message: "Failed to remove member." });
  }
});

// Promote/demote admin
router.patch("/:groupId/admins/:memberId", groupLimit, async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.groupId) || !mongoose.isValidObjectId(req.params.memberId)) {
      return res.status(400).json({ success: false, message: "Invalid group or member ID." });
    }
    
    const { promote } = req.body;
    if (typeof promote !== "boolean") {
      return res.status(400).json({ success: false, message: "Promote flag (boolean) is required." });
    }
    
    const group = await Group.findById(req.params.groupId);
    if (!group) {
      return res.status(404).json({ success: false, message: "Group not found." });
    }
    
    const isAdmin = group.adminIds.some(id => String(id) === String(req.user._id));
    if (!isAdmin) {
      return res.status(403).json({ success: false, message: "Only admins can manage admin roles." });
    }
    
    if (!group.members.some(m => String(m) === req.params.memberId)) {
      return res.status(400).json({ success: false, message: "User is not a member of this group." });
    }
    
    if (promote) {
      if (!group.adminIds.some(a => String(a) === req.params.memberId)) {
        group.adminIds.push(req.params.memberId);
      }
    } else {
      if (group.adminIds.length === 1 && String(group.adminIds[0]) === req.params.memberId) {
        return res.status(400).json({ success: false, message: "Cannot demote the last admin." });
      }
      group.adminIds = group.adminIds.filter(a => String(a) !== req.params.memberId);
    }
    
    await group.save();
    
    const updatedGroup = await Group.findById(req.params.groupId)
      .populate("members", "name username profilePhoto")
      .populate("adminIds", "name username")
      .lean();
    
    return res.json({ success: true, data: updatedGroup });
  } catch (error) {
    console.error("Admin role error:", error);
    return res.status(500).json({ success: false, message: "Failed to update admin role." });
  }
});

// Get group messages
router.get("/:groupId/messages", async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.groupId)) {
      return res.status(400).json({ success: false, message: "Invalid group ID." });
    }
    
    const group = await Group.findOne({ _id: req.params.groupId, members: req.user._id });
    if (!group) {
      return res.status(404).json({ success: false, message: "Group not found or you are not a member." });
    }
    
    const limit = Math.min(Number(req.query.limit) || 50, 100);
    const before = req.query.before ? new Date(req.query.before) : null;
    
    const query = { group: req.params.groupId };
    if (before) query.createdAt = { $lt: before };
    
    const messages = await GroupMessage.find(query)
      .sort({ createdAt: -1 })
      .limit(limit)
      .populate("sender", "name username profilePhoto")
      .populate("replyTo")
      .lean();
    
    return res.json({ 
      success: true, 
      data: messages.reverse().map(msg => ({
        id: msg.clientId,
        _id: msg._id,
        sender: String(msg.sender._id) === String(req.user._id) ? "me" : "other",
        senderId: String(msg.sender._id),
        senderName: msg.sender.name,
        senderAvatar: msg.sender.profilePhoto,
        text: msg.text,
        type: msg.type,
        attachment: msg.attachment,
        replyTo: msg.replyTo ? {
          id: msg.replyTo.clientId,
          text: msg.replyTo.text,
          type: msg.replyTo.type,
          senderName: msg.replyTo.sender?.name || "Unknown",
        } : null,
        createdAt: msg.createdAt,
        time: new Date(msg.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
        readBy: (msg.readBy || []).map(r => String(r.user || r)),
      }))
    });
  } catch (error) {
    console.error("Get group messages error:", error);
    return res.status(500).json({ success: false, message: "Failed to fetch messages." });
  }
});

// Send group message
router.post("/:groupId/messages", messageLimit, async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.groupId)) {
      return res.status(400).json({ success: false, message: "Invalid group ID." });
    }
    
    const group = await Group.findOne({ _id: req.params.groupId, members: req.user._id });
    if (!group) {
      return res.status(404).json({ success: false, message: "Group not found or you are not a member." });
    }
    
    const { text, clientId, type, attachment, replyTo } = req.body;
    
    if (!text && !attachment) {
      return res.status(400).json({ success: false, message: "Message text or attachment is required." });
    }
    
    if (text && text.length > 4000) {
      return res.status(400).json({ success: false, message: "Message too long." });
    }
    
    if (!clientId || !/^[\w-]{8,100}$/.test(clientId)) {
      return res.status(400).json({ success: false, message: "Valid message ID is required." });
    }
    
    let replyToMessage = null;
    if (replyTo && mongoose.isValidObjectId(replyTo)) {
      replyToMessage = await GroupMessage.findOne({ _id: replyTo, group: req.params.groupId }).populate("sender", "name").lean();
    }
    
    const message = await GroupMessage.findOneAndUpdate(
      { group: req.params.groupId, sender: req.user._id, clientId },
      {
        $setOnInsert: {
          group: req.params.groupId,
          sender: req.user._id,
          clientId,
          text: text || "",
          type: type || "text",
          attachment: attachment || {},
          replyTo: replyToMessage?._id || null,
          readBy: [req.user._id],
        }
      },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    ).populate("sender", "name username profilePhoto").populate("replyTo").lean();

    await Promise.all((group.members || [])
      .filter((memberId) => String(memberId) !== String(req.user._id))
      .map((memberId) => createActivityNotification({
        recipient: memberId,
        actor: req.user._id,
        type: "message",
        message: text || `Sent a ${type || "file"} to ${group.name}`,
        sourceKey: `group-message:${req.params.groupId}:${clientId}:${memberId}`,
      })));
    
    // Update group's updatedAt for sorting
    await Group.findByIdAndUpdate(req.params.groupId, { updatedAt: new Date() });

    // Real-time fanout to group members currently in the room.
    try {
      const io = getIO();
      if (io) {
        io.to(`group:${req.params.groupId}`).emit("group:message:new", {
          id: message.clientId,
          clientId: message.clientId,
          groupId: String(message.group),
          senderId: String(message.sender._id),
          senderName: message.sender.name,
          senderUsername: message.sender.username,
          senderAvatar: message.sender.profilePhoto,
          text: message.text,
          type: message.type,
          attachment: message.attachment,
          createdAt: message.createdAt,
          readBy: (message.readBy || []).map((r) => String(r.user || r)),
        });
      }
    } catch (emitError) {
      console.error("Group fanout emit failed:", emitError?.message || emitError);
    }

    return res.status(200).json({ 
      success: true, 
      data: {
        id: message.clientId,
        _id: message._id,
        sender: "me",
        senderId: String(message.sender._id),
        senderName: message.sender.name,
        senderAvatar: message.sender.profilePhoto,
        text: message.text,
        type: message.type,
        attachment: message.attachment,
        replyTo: message.replyTo ? {
          id: message.replyTo.clientId,
          text: message.replyTo.text,
          type: message.replyTo.type,
          senderName: message.replyTo.sender?.name || "Unknown",
        } : null,
        createdAt: message.createdAt,
        time: new Date(message.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
        readBy: [String(req.user._id)],
      }
    });
  } catch (error) {
    if (error.code === 11000) {
      const message = await GroupMessage.findOne({ group: req.params.groupId, sender: req.user._id, clientId: req.body.clientId })
        .populate("sender", "name username profilePhoto")
        .populate("replyTo").lean();
      if (message) {
        return res.json({ 
          success: true, 
          data: {
            id: message.clientId,
            _id: message._id,
            sender: "me",
            senderId: String(message.sender._id),
            senderName: message.sender.name,
            senderAvatar: message.sender.profilePhoto,
            text: message.text,
            type: message.type,
            attachment: message.attachment,
            replyTo: message.replyTo ? {
              id: message.replyTo.clientId,
              text: message.replyTo.text,
              type: message.replyTo.type,
              senderName: message.replyTo.sender?.name || "Unknown",
            } : null,
            createdAt: message.createdAt,
            time: new Date(message.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
            readBy: message.readBy.map(r => String(r)),
          }
        });
      }
    }
    console.error("Send group message error:", error);
    return res.status(500).json({ success: false, message: "Failed to send message." });
  }
});

// Mark group messages as read
router.post("/:groupId/read", async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.groupId)) {
      return res.status(400).json({ success: false, message: "Invalid group ID." });
    }
    
    const group = await Group.findOne({ _id: req.params.groupId, members: req.user._id });
    if (!group) {
      return res.status(404).json({ success: false, message: "Group not found." });
    }
    
    const unread = await GroupMessage.find({
      group: req.params.groupId,
      sender: { $ne: req.user._id },
      "readBy.user": { $ne: req.user._id },
    }).select("_id clientId").lean();
    const readAt = new Date();
    if (unread.length) {
      await GroupMessage.updateMany(
        { _id: { $in: unread.map((message) => message._id) } },
        { $push: { readBy: { user: req.user._id, readAt } } },
      );
      getIO()?.to(`group:${req.params.groupId}`).emit("message:read", {
        messageIds: unread.map((message) => message.clientId),
        conversationId: req.params.groupId,
        type: "group",
        readBy: String(req.user._id),
        readAt,
      });
    }
    
    return res.json({ success: true });
  } catch (error) {
    console.error("Mark group read error:", error);
    return res.status(500).json({ success: false, message: "Failed to mark as read." });
  }
});

// Delete group message (for self)
router.delete("/:groupId/messages/:messageId", async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.groupId) || !mongoose.isValidObjectId(req.params.messageId)) {
      return res.status(400).json({ success: false, message: "Invalid group or message ID." });
    }
    
    const message = await GroupMessage.findOne({ _id: req.params.messageId, group: req.params.groupId });
    if (!message) {
      return res.status(404).json({ success: false, message: "Message not found." });
    }
    
    if (String(message.sender) !== String(req.user._id)) {
      return res.status(403).json({ success: false, message: "Can only delete your own messages." });
    }
    
    await GroupMessage.deleteOne({ _id: req.params.messageId });
    getIO()?.to(`group:${req.params.groupId}`).emit("group:message:deleted", {
      messageId: message.clientId,
      forEveryone: true,
    });
    
    return res.json({ success: true });
  } catch (error) {
    console.error("Delete group message error:", error);
    return res.status(500).json({ success: false, message: "Failed to delete message." });
  }
});

// Delete group (admin only)
router.delete("/:groupId", groupLimit, async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.groupId)) {
      return res.status(400).json({ success: false, message: "Invalid group ID." });
    }
    
    const group = await Group.findById(req.params.groupId);
    if (!group) {
      return res.status(404).json({ success: false, message: "Group not found." });
    }
    
    const isAdmin = group.adminIds.some(id => String(id) === String(req.user._id));
    if (!isAdmin) {
      return res.status(403).json({ success: false, message: "Only admins can delete the group." });
    }
    
    await GroupMessage.deleteMany({ group: req.params.groupId });
    await Group.deleteOne({ _id: req.params.groupId });
    
    return res.json({ success: true });
  } catch (error) {
    console.error("Delete group error:", error);
    return res.status(500).json({ success: false, message: "Failed to delete group." });
  }
});

export default router;
