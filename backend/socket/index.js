import { Server } from "socket.io";
import mongoose from "mongoose";
import jwt from "jsonwebtoken";
import User from "../models/User.js";
import ChatMessage from "../models/ChatMessage.js";
import Group from "../models/Group.js";
import GroupMessage from "../models/GroupMessage.js";
import Call from "../models/Call.js";

const userSockets = new Map(); // userId -> Set(socketId)
const userRooms = new Map(); // socketId -> Set(roomNames)
const typingUsers = new Map(); // roomName -> Map(userId -> timeoutId)
const callSessions = new Map(); // callId -> { callId, callerId, recipientId, type, status, startedAt, acceptedAt, timer }
const userActiveCall = new Map(); // userId -> callId (busy tracking)
const ringTimeouts = new Map(); // callId -> timeoutId

const RING_TIMEOUT_MS = Number(process.env.CALL_RING_TIMEOUT_MS) || 35000;

function clearCallTimers(callId) {
  const ringTimer = ringTimeouts.get(callId);
  if (ringTimer) {
    clearTimeout(ringTimer);
    ringTimeouts.delete(callId);
  }
}

function releaseCall(callId) {
  clearCallTimers(callId);
  const session = callSessions.get(callId);
  if (!session) return null;
  callSessions.delete(callId);
  if (userActiveCall.get(session.callerId) === callId) userActiveCall.delete(session.callerId);
  if (userActiveCall.get(session.recipientId) === callId) userActiveCall.delete(session.recipientId);
  return session;
}

function isParticipant(session, userId) {
  return session && (session.callerId === userId || session.recipientId === userId);
}

// Direct-message room name shared by both participants, independent of who joins first.
function directRoom(a, b) {
  return `direct:${[String(a), String(b)].sort().join(":")}`;
}

function conversationRoom(conversationId, type, selfId) {
  return type === "group" ? `group:${conversationId}` : directRoom(selfId, conversationId);
}

function peerIdOf(session, userId) {
  return session.callerId === userId ? session.recipientId : session.callerId;
}

async function finalizeCall(callId, status, extra = {}) {
  const session = releaseCall(callId);
  if (!session) return null;
  const endedAt = new Date();
  const durationSeconds = session.acceptedAt
    ? Math.max(0, Math.round((endedAt - session.acceptedAt) / 1000))
    : 0;
  try {
    const call = await Call.findByIdAndUpdate(
      callId,
      {
        status,
        endedAt,
        callDuration: durationSeconds,
        connectionState: status === "ended" ? "disconnected" : "new",
        ...extra,
      },
      { new: true }
    );
    return { call, session, durationSeconds };
  } catch (error) {
    console.error("Finalize call error:", error);
    return { call: null, session, durationSeconds };
  }
}

let ioInstance = null;

export function getIO() {
  return ioInstance;
}

export function initializeSocket(server) {
  const allowedOrigins = new Set([
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "http://localhost:5001",
    "http://127.0.0.1:5001",
    ...(process.env.CLIENT_URLS || "").split(","),
    process.env.CLIENT_URL || "",
    process.env.FRONTEND_URL || "",
    process.env.RENDER_EXTERNAL_URL || "",
  ].map((origin) => origin.trim()).filter(Boolean));
  const io = new Server(server, {
    cors: {
      origin(origin, callback) {
        if (!origin || allowedOrigins.has(origin)) return callback(null, true);
        return callback(new Error("Socket origin is not allowed."));
      },
      methods: ["GET", "POST"],
      credentials: true,
    },
  });

  // Authentication middleware
  io.use(async (socket, next) => {
    try {
      let token = socket.handshake.auth.token || socket.handshake.query.token;

      // Fall back to the httpOnly session cookie sent on the polling handshake.
      // This lets cookie-based auth work without exposing the JWT to JS.
      if (!token) {
        const cookieHeader = socket.handshake.headers.cookie || "";
        const match = cookieHeader.match(/(?:^|;\s*)likeup_session=([^;]+)/);
        if (match) token = decodeURIComponent(match[1]);
      }

      if (!token) {
        return next(new Error("Authentication required"));
      }

      if (!process.env.JWT_SECRET) return next(new Error("Authentication is not configured"));
      const decoded = jwt.verify(token, process.env.JWT_SECRET);
      const user = await User.findById(decoded.id).select("-password");
      if (!user) {
        return next(new Error("User not found"));
      }
      if ((user.tokenVersion || 0) !== (decoded.version || 0)) {
        return next(new Error("Session expired"));
      }

      socket.user = user;
      socket.userId = String(user._id);
      next();
    } catch (error) {
      next(new Error("Invalid token"));
    }
  });

  io.on("connection", (socket) => {
    console.log(`Socket connected: ${socket.id} (User: ${socket.userId})`);

    // Register user socket
    const wasOnline = userSockets.has(socket.userId);
    if (!wasOnline) {
      userSockets.set(socket.userId, new Set());
    }
    userSockets.get(socket.userId).add(socket.id);

    // Update user online status
    updateUserOnlineStatus(socket.userId, true);

    // Join personal room for direct messages
    socket.join(`user:${socket.userId}`);

    // Track rooms for this socket
    userRooms.set(socket.id, new Set([`user:${socket.userId}`]));

    // Notify others user is online
    if (!wasOnline) socket.broadcast.emit("user:online", { userId: socket.userId });

    // Send the connecting user the current online set.
    socket.emit("users:online", [...userSockets.keys()]);

    const iceServers = [{ urls: process.env.STUN_URL || "stun:stun.l.google.com:19302" }];
    if (process.env.TURN_URL && process.env.TURN_USERNAME && (process.env.TURN_CREDENTIAL || process.env.TURN_PASSWORD)) {
      iceServers.push({
        urls: process.env.TURN_URL,
        username: process.env.TURN_USERNAME,
        credential: process.env.TURN_CREDENTIAL || process.env.TURN_PASSWORD,
      });
    }
    socket.emit("call:ice-servers", iceServers);

    // Handle joining conversation room
    socket.on("conversation:join", async ({ conversationId, type = "direct" }) => {
      try {
      if (!conversationId) return;
      const roomName = conversationRoom(conversationId, type, socket.userId);

      if (!["direct", "group"].includes(type)) {
        socket.emit("error", { message: "Invalid conversation type" });
        return;
      }
      if (type === "group") {
        // Verify user is member of group
        const group = await Group.findById(conversationId).lean();
        const isMember = group && Array.isArray(group.members)
          && group.members.some((m) => String(m && m._id ? m._id : m) === socket.userId);
        if (!isMember) {
          socket.emit("error", { message: "Not authorized to join this group" });
          return;
        }
      } else if (!mongoose.isValidObjectId(conversationId) || conversationId === socket.userId) {
        socket.emit("error", { message: "Invalid conversation" });
        return;
      }

      socket.join(roomName);

      // Track room
      const rooms = userRooms.get(socket.id) || new Set();
      rooms.add(roomName);
      userRooms.set(socket.id, rooms);

      // Notify others in room
      socket.to(roomName).emit("conversation:user-joined", {
        userId: socket.userId,
        userName: socket.user.name,
      });
      } catch (error) {
        console.error("Conversation join failed:", error.name || "Database error");
        socket.emit("error", { message: "Could not join this conversation" });
      }
    });

    // Handle leaving conversation room
    socket.on("conversation:leave", ({ conversationId, type = "direct" }) => {
      if (!conversationId) return;
      const roomName = conversationRoom(conversationId, type, socket.userId);
      socket.leave(roomName);

      const rooms = userRooms.get(socket.id);
      if (rooms) rooms.delete(roomName);

      socket.to(roomName).emit("conversation:user-left", {
        userId: socket.userId,
        userName: socket.user.name,
      });
    });

    // Handle sending direct message
    socket.on("message:send", async (data) => {
      try {
        const { recipientId, text, type = "text", attachment, replyTo, clientId } = data;
        
        if (!recipientId) {
          socket.emit("error", { message: "Recipient required" });
          return;
        }

        // Create message in database
        const directKey = [socket.userId, recipientId].sort().join(":");
        
        const message = await ChatMessage.create({
          directKey,
          sender: socket.userId,
          recipient: recipientId,
          clientId: clientId || `msg-${Date.now()}`,
          text: text || "",
          type,
          attachment: attachment || {},
          replyTo: replyTo || null,
        });

        // Populate sender info
        await message.populate("sender", "name username profilePhoto");

        // Emit to sender (confirmation)
        socket.emit("message:sent", {
          message: formatMessage(message),
          clientId,
        });

        // Emit to recipient (real-time)
        const recipientSockets = userSockets.get(String(recipientId));
        if (recipientSockets?.size) {
          io.to(`user:${recipientId}`).emit("message:new", formatMessage(message));
        }

        // Emit to conversation room
        io.to(directRoom(socket.userId, recipientId)).emit("message:new", formatMessage(message));

      } catch (error) {
        console.error("Message send error:", error);
        socket.emit("error", { message: "Failed to send message" });
      }
    });

    socket.on("message:received", async ({ clientId } = {}) => {
      if (typeof clientId !== "string" || !/^[\w-]{8,100}$/.test(clientId)) return;
      try {
        const message = await ChatMessage.findOneAndUpdate(
          { clientId, recipient: socket.userId, deliveredAt: null },
          { $set: { deliveredAt: new Date() } },
          { new: true, projection: { sender: 1, clientId: 1 } },
        ).lean();
        if (message) io.to(`user:${message.sender}`).emit("message:update", { messageId: message.clientId, status: "delivered" });
      } catch (error) {
        console.error("Message delivery receipt error:", error.name || "Database error");
      }
    });

    // Handle sending group message
    socket.on("group:message:send", async (data) => {
      try {
        const { groupId, text, type = "text", attachment, replyTo, clientId } = data;
        
        if (!groupId) {
          socket.emit("error", { message: "Group ID required" });
          return;
        }

        // Verify membership
        const group = await Group.findById(groupId).lean();
        const isMember = group && Array.isArray(group.members)
          && group.members.some((m) => String(m && m._id ? m._id : m) === socket.userId);
        if (!isMember) {
          socket.emit("error", { message: "Not a member of this group" });
          return;
        }

        if (clientId) {
          const existing = await GroupMessage.findOne({ group: groupId, sender: socket.userId, clientId })
            .populate("sender", "name username profilePhoto");
          if (existing) {
            socket.emit("group:message:sent", { message: formatGroupMessage(existing), clientId });
            io.to(`group:${groupId}`).emit("group:message:new", formatGroupMessage(existing));
            return;
          }
        }

        const message = await GroupMessage.create({
          group: groupId,
          sender: socket.userId,
          clientId: clientId || `msg-${Date.now()}`,
          text: text || "",
          type,
          attachment: attachment || {},
          replyTo: replyTo || null,
          readBy: [{ user: socket.userId, readAt: new Date() }],
        });

        await message.populate("sender", "name username profilePhoto");

        socket.emit("group:message:sent", {
          message: formatGroupMessage(message),
          clientId,
        });

        io.to(`group:${groupId}`).emit("group:message:new", formatGroupMessage(message));

      } catch (error) {
        console.error("Group message send error:", error);
        socket.emit("error", { message: "Failed to send group message" });
      }
    });

    // Handle typing indicator
    socket.on("typing:start", async ({ conversationId, type = "direct" } = {}) => {
      try {
      if (!conversationId) return;
      const roomName = conversationRoom(conversationId, type, socket.userId);
      if (!socket.rooms.has(roomName) || (type === "group" && !await isGroupMember(conversationId, socket.userId))) return;

      // Track typing user
      if (!typingUsers.has(roomName)) {
        typingUsers.set(roomName, new Map());
      }
      const roomTyping = typingUsers.get(roomName);
      const existing = roomTyping.get(socket.userId);
      if (existing) clearTimeout(existing.timeout);
      roomTyping.set(socket.userId, {
        userId: socket.userId,
        userName: socket.user.name,
        timeout: setTimeout(() => {
          roomTyping.delete(socket.userId);
          if (!roomTyping.size) typingUsers.delete(roomName);
          socket.to(roomName).emit("typing:stop", { userId: socket.userId });
        }, 3000),
      });

      socket.to(roomName).emit("typing:start", {
        userId: socket.userId,
        userName: socket.user.name,
      });
      } catch (error) {
        console.error("Typing start failed:", error.name || "Database error");
      }
    });

    socket.on("typing:stop", async ({ conversationId, type = "direct" } = {}) => {
      try {
      if (!conversationId) return;
      const roomName = conversationRoom(conversationId, type, socket.userId);
      if (!socket.rooms.has(roomName) || (type === "group" && !await isGroupMember(conversationId, socket.userId))) return;

      const roomTyping = typingUsers.get(roomName);
      if (roomTyping) {
        const userTyping = roomTyping.get(socket.userId);
        if (userTyping) {
          clearTimeout(userTyping.timeout);
          roomTyping.delete(socket.userId);
        }
        if (!roomTyping.size) typingUsers.delete(roomName);
      }

      socket.to(roomName).emit("typing:stop", { userId: socket.userId });
      } catch (error) {
        console.error("Typing stop failed:", error.name || "Database error");
      }
    });

    // Handle read receipts
    socket.on("message:read", async ({ messageIds, conversationId, type = "direct" } = {}) => {
      try {
        if (!Array.isArray(messageIds) || !conversationId) return;
        const roomName = conversationRoom(conversationId, type, socket.userId);
        if (!socket.rooms.has(roomName)) return;
        if (type === "direct") {
          const readQuery = {
            directKey: [socket.userId, conversationId].sort().join(":"),
            $or: [{ _id: { $in: messageIds.filter((id) => mongoose.isValidObjectId(id)) } }, { clientId: { $in: messageIds } }],
            recipient: socket.userId,
            readAt: null,
          };
          const messagesToRead = await ChatMessage.find(readQuery).select("sender clientId").lean();
          await ChatMessage.updateMany(
            readQuery,
            { readAt: new Date() }
          );
          for (const message of messagesToRead) {
            io.to(`user:${message.sender}`).emit("message:update", { messageId: message.clientId, status: "read" });
          }
        } else {
          if (type !== "group" || !await isGroupMember(conversationId, socket.userId)) return;
          const objectIds = messageIds.filter((id) => mongoose.isValidObjectId(id));
          await GroupMessage.updateMany(
            {
              group: conversationId,
              $or: [{ _id: { $in: objectIds } }, { clientId: { $in: messageIds } }],
              "readBy.user": { $ne: socket.userId },
            },
            { $push: { readBy: { user: socket.userId, readAt: new Date() } } }
          );
        }

        socket.to(roomName).emit("message:read", {
          messageIds,
          conversationId,
          type,
          readBy: socket.userId,
          readAt: new Date(),
        });
      } catch (error) {
        console.error("Read receipt error:", error);
      }
    });

    // Handle message deletion
    socket.on("message:delete", async ({ messageId, type = "direct", forEveryone = false }) => {
      try {
        if (type === "direct") {
          const message = await ChatMessage.findById(messageId);
          if (!message) return;

          const isSender = String(message.sender) === socket.userId;
          
          if (forEveryone && isSender) {
            // Delete for everyone
            await ChatMessage.findByIdAndDelete(messageId);
            io.to(`direct:${message.directKey}`).emit("message:deleted", {
              messageId,
              forEveryone: true,
            });
          } else {
            // Delete for self only
            if (!message.deletedFor.includes(socket.userId)) {
              message.deletedFor.push(socket.userId);
              await message.save();
            }
            socket.emit("message:deleted", { messageId, forEveryone: false });
          }
        } else {
          const message = await GroupMessage.findById(messageId);
          if (!message) return;

          const isSender = String(message.sender) === socket.userId;
          const isAdmin = await isGroupAdmin(message.group, socket.userId);
          
          if ((forEveryone && (isSender || isAdmin)) || isSender) {
            if (forEveryone) {
              await GroupMessage.findByIdAndDelete(messageId);
              io.to(`group:${message.group}`).emit("group:message:deleted", {
                messageId,
                forEveryone: true,
              });
            } else {
              if (!message.deletedFor.includes(socket.userId)) {
                message.deletedFor.push(socket.userId);
                await message.save();
              }
              socket.emit("group:message:deleted", { messageId, forEveryone: false });
            }
          }
        }
      } catch (error) {
        console.error("Message delete error:", error);
      }
    });

    // Handle status updates
    socket.on("status:create", async (data) => {
      // Will be handled by REST API, but we can notify contacts here
      const { statusId } = data;
      if (statusId) {
        // Notify user's contacts about new status
        const user = await User.findById(socket.userId).select("followers following");
        const contacts = [...new Set([...user.followers.map(String), ...user.following.map(String)])];
        
        contacts.forEach(contactId => {
          const sockets = userSockets.get(contactId);
          if (sockets) {
            io.to(`user:${contactId}`).emit("status:new", { statusId, userId: socket.userId });
          }
        });
      }
    });

    // ==================== WebRTC Call Signaling ====================

    // Initiate a call
    socket.on("call:initiate", async ({ recipientId, type = "audio", sdp }) => {
      try {
        if (!recipientId) {
          socket.emit("error", { message: "Recipient required to start a call" });
          return;
        }

        if (!mongoose.isValidObjectId(recipientId)) {
          socket.emit("error", { message: "Invalid recipient" });
          return;
        }

        const recipient = await User.exists({ _id: recipientId });
        if (!recipient) {
          socket.emit("error", { message: "User not found" });
          return;
        }

        if (String(recipientId) === socket.userId) {
          socket.emit("error", { message: "You cannot call yourself" });
          return;
        }

        const callType = type === "video" ? "video" : "audio";

        // Check if caller is busy
        if (userActiveCall.has(socket.userId)) {
          socket.emit("error", { message: "You are already on a call" });
          return;
        }

        // Check if recipient is busy
        if (userActiveCall.has(recipientId)) {
          socket.emit("error", { message: "User is busy on another call" });
          return;
        }

        // Avoid duplicate active call between same pair
        const existingCall = await Call.findOne({
          $or: [
            { caller: socket.userId, recipient: recipientId },
            { caller: recipientId, recipient: socket.userId },
          ],
          status: { $in: ["initiated", "ringing", "accepted"] },
        }).sort({ startedAt: -1 });

        if (existingCall) {
          socket.emit("error", { message: "A call between you is already active" });
          return;
        }

        const call = await Call.create({
          caller: socket.userId,
          recipient: recipientId,
          type: callType,
          status: "initiated",
          connectionState: "new",
        });

        callSessions.set(String(call._id), {
          callId: String(call._id),
          callerId: socket.userId,
          recipientId,
          type: callType,
          status: "initiated",
          startedAt: call.startedAt,
          acceptedAt: null,
        });
        userActiveCall.set(socket.userId, String(call._id));

        const recipientSockets = userSockets.get(recipientId);
        const recipientOnline = recipientSockets && recipientSockets.size > 0;

        // Notify caller the call is ringing
        socket.emit("call:ringing", {
          callId: String(call._id),
          recipientId,
          type: callType,
          recipientOnline,
        });

        // Notify recipient if online
        const caller = await User.findById(socket.userId).select("name username profilePhoto");
        if (recipientOnline) {
          io.to(`user:${recipientId}`).emit("call:ring", {
            callId: String(call._id),
            callerId: socket.userId,
            callerName: caller.name,
            callerUsername: caller.username,
            callerAvatar: caller.profilePhoto || "",
            type: callType,
          });

          // Ring timeout
          ringTimeouts.set(String(call._id), setTimeout(async () => {
            if (callSessions.has(String(call._id))) {
              const result = await finalizeCall(String(call._id), "missed");
              if (!result?.session) return;
              io.to(`user:${recipientId}`).emit("call:end", {
                callId: String(call._id),
                reason: "timeout",
                endedAt: new Date(),
              });
              io.to(`user:${socket.userId}`).emit("call:end", {
                callId: String(call._id),
                reason: "timeout",
                endedAt: new Date(),
              });
            }
          }, RING_TIMEOUT_MS));
        } else {
          // Recipient offline: mark missed immediately
          await finalizeCall(String(call._id), "missed");
          io.to(`user:${socket.userId}`).emit("call:end", {
            callId: String(call._id),
            reason: "user-offline",
            endedAt: new Date(),
          });
        }
      } catch (error) {
        console.error("Call initiate error:", error);
        socket.emit("error", { message: "Failed to start call" });
      }
    });

    // Accept an incoming call
    socket.on("call:accept", async ({ callId }) => {
      try {
        if (!callId) {
          socket.emit("error", { message: "Call ID required" });
          return;
        }

        const session = callSessions.get(String(callId));
        if (!session) {
          socket.emit("error", { message: "Call session not found or already ended" });
          return;
        }

        if (!isParticipant(session, socket.userId)) {
          socket.emit("error", { message: "Not a participant of this call" });
          return;
        }

        if (session.recipientId !== socket.userId) {
          socket.emit("error", { message: "Only the invited recipient can accept this call" });
          return;
        }
        if (userActiveCall.has(socket.userId) && userActiveCall.get(socket.userId) !== String(callId)) {
          socket.emit("error", { message: "You are already on another call" });
          return;
        }

        if (session.status !== "initiated" && session.status !== "ringing") {
          socket.emit("error", { message: "Call cannot be accepted" });
          return;
        }

        session.status = "accepted";
        session.acceptedAt = new Date();
        callSessions.set(String(callId), session);

        // Mark recipient busy now that call is accepted
        if (!userActiveCall.get(socket.userId)) {
          userActiveCall.set(socket.userId, String(callId));
        }

        // Notify caller
        io.to(`user:${session.callerId}`).emit("call:accepted", {
          callId: String(callId),
          acceptedBy: socket.userId,
          acceptedAt: session.acceptedAt,
        });

        // Update DB
        await Call.findByIdAndUpdate(callId, {
          status: "accepted",
          connectionState: "connecting",
          startedAt: session.acceptedAt,
        });

        // Notify all participants that call is connected (signaling complete)
        io.to(`user:${session.recipientId}`).emit("call:connected", {
          callId: String(callId),
          connectedBy: socket.userId,
        });
        io.to(`user:${session.callerId}`).emit("call:connected", {
          callId: String(callId),
          connectedBy: socket.userId,
        });
      } catch (error) {
        console.error("Call accept error:", error);
        socket.emit("error", { message: "Failed to accept call" });
      }
    });

    // Reject an incoming call
    socket.on("call:reject", async ({ callId }) => {
      try {
        if (!callId) {
          socket.emit("error", { message: "Call ID required" });
          return;
        }

        const session = callSessions.get(String(callId));
        if (!session) {
          socket.emit("error", { message: "Call session not found" });
          return;
        }

        if (!isParticipant(session, socket.userId)) {
          socket.emit("error", { message: "Not a participant of this call" });
          return;
        }

        if (session.recipientId !== socket.userId || !["initiated", "ringing"].includes(session.status)) {
          socket.emit("error", { message: "This call cannot be rejected by this participant now" });
          return;
        }

        releaseCall(String(callId));

        // Notify caller
        io.to(`user:${session.callerId}`).emit("call:rejected", {
          callId: String(callId),
          rejectedBy: socket.userId,
        });
        io.to(`user:${session.recipientId}`).emit("call:rejected", {
          callId: String(callId),
          rejectedBy: socket.userId,
        });

        // Update DB
        await Call.findByIdAndUpdate(callId, {
          status: "rejected",
          endedAt: new Date(),
          callDuration: 0,
        });
      } catch (error) {
        console.error("Call reject error:", error);
        socket.emit("error", { message: "Failed to reject call" });
      }
    });

    // Cancel outgoing call
    socket.on("call:cancel", async ({ callId }) => {
      try {
        if (!callId) {
          socket.emit("error", { message: "Call ID required" });
          return;
        }

        const session = callSessions.get(String(callId));
        if (!session) {
          socket.emit("error", { message: "Call session not found" });
          return;
        }

        if (String(session.callerId) !== socket.userId) {
          socket.emit("error", { message: "Only the caller can cancel" });
          return;
        }

        if (!["initiated", "ringing"].includes(session.status)) {
          socket.emit("error", { message: "An accepted call must be ended, not cancelled" });
          return;
        }

        releaseCall(String(callId));

        // Notify recipient
        io.to(`user:${session.recipientId}`).emit("call:cancelled", {
          callId: String(callId),
          cancelledBy: socket.userId,
        });

        // Update DB
        await Call.findByIdAndUpdate(callId, {
          status: "missed",
          endedAt: new Date(),
          cancelledBy: socket.userId,
        });
      } catch (error) {
        console.error("Call cancel error:", error);
        socket.emit("error", { message: "Failed to cancel call" });
      }
    });

    // End an active call
    socket.on("call:end", async ({ callId, duration } = {}) => {
      try {
        if (!callId) {
          socket.emit("error", { message: "Call ID required" });
          return;
        }

        const session = callSessions.get(String(callId));
        if (!session) {
          const call = await Call.findOne({
            _id: callId,
            $or: [{ caller: socket.userId }, { recipient: socket.userId }],
          });
          if (!call) {
            socket.emit("error", { message: "Not authorized to end this call" });
            return;
          }
          if (["ended", "missed", "rejected"].includes(call.status)) {
            socket.emit("call:end-ack", { callId });
            return;
          }
          call.status = "ended";
          call.endedAt = new Date();
          call.callDuration = Number(duration) || 0;
          await call.save();
          socket.emit("call:end-ack", { callId });
          return;
        }

        if (!isParticipant(session, socket.userId)) {
          socket.emit("error", { message: "Not a participant of this call" });
          return;
        }

        releaseCall(String(callId));

        // Notify both participants
        io.to(`user:${session.callerId}`).emit("call:end-ack", { callId });
        io.to(`user:${session.recipientId}`).emit("call:end-ack", { callId });

        // Update DB
        await Call.findByIdAndUpdate(callId, {
          status: "ended",
          endedAt: new Date(),
          callDuration: Number(duration) || 0,
        });
      } catch (error) {
        console.error("Call end error:", error);
        socket.emit("error", { message: "Failed to end call" });
      }
    });

    // WebRTC SDP offer (from caller to recipient)
    socket.on("call:offer", ({ callId, sdp, sdpType } = {}) => {
      try {
        if (!callId || !sdp) {
          socket.emit("error", { message: "Offer requires callId and sdp" });
          return;
        }

        const session = callSessions.get(String(callId));
        if (!session) {
          socket.emit("error", { message: "Call session not found" });
          return;
        }

        if (!isParticipant(session, socket.userId)) {
          socket.emit("error", { message: "Not a participant of this call" });
          return;
        }

        if (socket.userId !== session.callerId || session.status !== "accepted") {
          socket.emit("error", { message: "Only the caller can send an offer after the recipient accepts" });
          return;
        }

        const targetId = peerIdOf(session, socket.userId);
        io.to(`user:${targetId}`).emit("call:offer", {
          callId: String(callId),
          from: socket.userId,
          sdp,
          sdpType: sdpType || "offer",
        });
      } catch (error) {
        console.error("Call offer error:", error);
        socket.emit("error", { message: "Failed to send offer" });
      }
    });

    // WebRTC SDP answer (from recipient to caller)
    socket.on("call:answer", ({ callId, sdp } = {}) => {
      try {
        if (!callId || !sdp) {
          socket.emit("error", { message: "Answer requires callId and sdp" });
          return;
        }

        const session = callSessions.get(String(callId));
        if (!session) {
          socket.emit("error", { message: "Call session not found" });
          return;
        }

        if (!isParticipant(session, socket.userId)) {
          socket.emit("error", { message: "Not a participant of this call" });
          return;
        }

        if (socket.userId !== session.recipientId || session.status !== "accepted") {
          socket.emit("error", { message: "Only the invited recipient can answer an accepted call" });
          return;
        }

        const targetId = peerIdOf(session, socket.userId);
        io.to(`user:${targetId}`).emit("call:answer", {
          callId: String(callId),
          from: socket.userId,
          sdp,
        });
      } catch (error) {
        console.error("Call answer error:", error);
        socket.emit("error", { message: "Failed to send answer" });
      }
    });

    // ICE candidate exchange
    socket.on("call:ice-candidate", ({ callId, candidate, sdpMid, sdpMLineIndex } = {}) => {
      try {
        if (!callId || !candidate) {
          return;
        }

        const session = callSessions.get(String(callId));
        if (!session) {
          return;
        }

        if (!isParticipant(session, socket.userId) || session.status !== "accepted") {
          return;
        }

        const targetId = peerIdOf(session, socket.userId);
        io.to(`user:${targetId}`).emit("call:ice-candidate", {
          callId: String(callId),
          from: socket.userId,
          candidate,
          sdpMid,
          sdpMLineIndex,
        });
      } catch (error) {
        console.error("Call ICE candidate error:", error);
      }
    });

    // ==================== End WebRTC Call Signaling ====================

    // Disconnect handling
    socket.on("disconnect", async () => {
      console.log(`Socket disconnected: ${socket.id} (User: ${socket.userId})`);

      // Remove socket from user's socket set
      const sockets = userSockets.get(socket.userId);
      if (sockets) {
        sockets.delete(socket.id);
        if (sockets.size === 0) {
          userSockets.delete(socket.userId);
          const activeCallId = userActiveCall.get(socket.userId);
          const activeCall = activeCallId && callSessions.get(activeCallId);
          if (activeCall) {
            const terminalStatus = activeCall.status === "accepted" ? "ended" : "missed";
            const otherParticipantId = peerIdOf(activeCall, socket.userId);
            const result = await finalizeCall(activeCallId, terminalStatus);
            if (result?.session) {
              io.to(`user:${otherParticipantId}`).emit("call:end", { callId: activeCallId, reason: "connection-lost", endedAt: new Date() });
            }
          }
          // Update online status after a delay to handle reconnections
          setTimeout(() => {
            if (!userSockets.has(socket.userId)) {
              updateUserOnlineStatus(socket.userId, false);
              io.emit("user:offline", { 
                userId: socket.userId, 
                lastSeen: new Date() 
              });
            }
          }, 5000);
        }
      }

      // Clean up typing tracking
      const rooms = userRooms.get(socket.id);
      if (rooms) {
        rooms.forEach(roomName => {
          const roomTyping = typingUsers.get(roomName);
          if (roomTyping) {
            const userTyping = roomTyping.get(socket.userId);
            if (userTyping) {
              clearTimeout(userTyping.timeout);
              roomTyping.delete(socket.userId);
              socket.to(roomName).emit("typing:stop", { userId: socket.userId });
            }
          }
        });
      }
      userRooms.delete(socket.id);
    });
  });

  ioInstance = io;
  return io;
}

async function updateUserOnlineStatus(userId, online) {
  try {
    await User.findByIdAndUpdate(userId, { 
      isOnline: online,
      lastSeen: online ? null : new Date(),
    });
  } catch (error) {
    console.error("Update online status error:", error);
  }
}

async function isGroupAdmin(groupId, userId) {
  const group = await Group.findById(groupId);
  return group && String(group.admin) === String(userId);
}

async function isGroupMember(groupId, userId) {
  if (!mongoose.isValidObjectId(groupId)) return false;
  const group = await Group.findById(groupId).select("members").lean();
  return Boolean(group && Array.isArray(group.members)
    && group.members.some((member) => String(member?._id || member) === String(userId)));
}

function formatMessage(message) {
  return {
    id: String(message._id),
    clientId: message.clientId,
    directKey: message.directKey,
    senderId: String(message.sender._id),
    senderName: message.sender.name,
    senderUsername: message.sender.username,
    senderAvatar: message.sender.profilePhoto,
    recipientId: String(message.recipient),
    text: message.text,
    type: message.type,
    attachment: message.attachment,
    replyTo: message.replyTo ? String(message.replyTo) : null,
    createdAt: message.createdAt,
    readAt: message.readAt,
    deliveredAt: message.deliveredAt || null,
    deliveryStatus: message.readAt ? "read" : message.deliveredAt ? "delivered" : "sent",
    deletedFor: message.deletedFor.map(String),
  };
}

function formatGroupMessage(message) {
  return {
    id: String(message._id),
    groupId: String(message.group),
    senderId: String(message.sender._id),
    senderName: message.sender.name,
    senderUsername: message.sender.username,
    senderAvatar: message.sender.profilePhoto,
    text: message.text,
    type: message.type,
    attachment: message.attachment,
    replyTo: message.replyTo ? String(message.replyTo) : null,
    createdAt: message.createdAt,
    readBy: message.readBy.map(r => ({
      userId: String(r.user),
      readAt: r.readAt,
    })),
    deletedFor: message.deletedFor.map(String),
    clientId: message.clientId,
  };
}
