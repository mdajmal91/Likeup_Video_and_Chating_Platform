import { createContext, useContext, useEffect, useState, useCallback, useRef, useMemo } from "react";
import { io } from "socket.io-client";
import { useAuth } from "./AuthContext.jsx";
import { API_ORIGIN } from "../utils/api";

const SocketContext = createContext(null);

// Socket.IO must talk to the same backend as the REST API. With the same-origin
// deployment this stays "/" so the session cookie rides the handshake; a
// deliberately split deployment falls back to the configured API origin.
const SOCKET_ORIGIN =
  API_ORIGIN && API_ORIGIN !== window.location.origin ? API_ORIGIN : "/";

// Normalize a raw socket/REST message into the shape Chat.jsx renders.
// Chat renders attachments from fileUrl/fileType/fileName, so map attachment.*.
// eslint-disable-next-line react-refresh/only-export-components
export function normalizeChatMessage(raw, currentUserId) {
  if (!raw) return null;
  const attachment = raw.attachment || {};
  const senderSide = raw.sender === "me" || raw.sender === "other"
    ? raw.sender
    : String(raw.senderId || raw.sender?._id || raw.sender) === String(currentUserId)
      ? "me"
      : "other";

  const fileUrl = raw.fileUrl || attachment.url || "";
  const fileType = raw.fileType || attachment.mimeType || raw.type || "";
  return {
    ...raw,
    id: raw.id || raw.clientId || String(raw._id || ""),
    sender: senderSide,
    text: raw.text || "",
    createdAt: raw.createdAt || new Date().toISOString(),
    fileUrl,
    fileType,
    fileName: raw.fileName || attachment.name || "",
    fileSize: raw.fileSize || (attachment.size ? `${(attachment.size / 1024).toFixed(0)} KB` : ""),
    duration: raw.duration ?? attachment.duration ?? 0,
    kind: raw.kind || (raw.type && raw.type !== "text" ? raw.type : undefined),
  };
}

function normalizeTypingUserId(payload) {
  if (!payload) return "";
  return String(payload.userId || payload.id || "");
}

export function SocketProvider({ children }) {
  const { user } = useAuth();
  const userId = user?.isGuest ? "" : user?.id ? String(user.id) : "";
  const [socket, setSocket] = useState(null);
  const [isConnected, setIsConnected] = useState(false);
  const [onlineUsers, setOnlineUsers] = useState(new Set());
  const [typingUsers, setTypingUsers] = useState({});
  const [messageStatus, setMessageStatus] = useState({});
  const [callIceServers, setCallIceServers] = useState([{ urls: "stun:stun.l.google.com:19302" }]);

  const messageHandlersRef = useRef([]);
  const joinedRoomsRef = useRef(new Set());

  useEffect(() => {
    if (!userId) return undefined;

    const newSocket = io(SOCKET_ORIGIN, {
      // Cookie-based auth: the httpOnly likeup_session cookie is sent with the
      // polling handshake. An explicit token is included when one is available.
      withCredentials: true,
      transports: ["websocket", "polling"],
      reconnection: true,
      reconnectionAttempts: 10,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 5000,
      timeout: 20000,
    });

    joinedRoomsRef.current = new Set();

    newSocket.on("connect", () => {
      console.log("[Socket] Connected:", newSocket.id);
      setIsConnected(true);
      setMessageStatus({});
      // Re-join any conversations that were active before a reconnect.
      joinedRoomsRef.current.forEach((room) => {
        const [type, ...rest] = room.split(":");
        const conversationId = rest.join(":");
        if (type === "group") {
          newSocket.emit("conversation:join", { conversationId, type: "group" });
        } else {
          // direct rooms are stored as direct:<sortedKey>; join by peer id.
          const peerId = conversationId.split(":").find((id) => id !== userId);
          if (peerId) newSocket.emit("conversation:join", { conversationId: peerId, type: "direct" });
        }
      });
    });

    newSocket.on("disconnect", (reason) => {
      console.log("[Socket] Disconnected:", reason);
      setIsConnected(false);
      setOnlineUsers(new Set());
      setTypingUsers({});
    });

    newSocket.on("connect_error", (error) => {
      console.error("[Socket] Connection error:", error.message);
      setIsConnected(false);
    });

    // Presence
    newSocket.on("users:online", (userIds) => {
      setOnlineUsers(new Set((userIds || []).map(String)));
    });

    newSocket.on("user:online", (payload) => {
      const id = typeof payload === "string" ? payload : String(payload?.userId || "");
      if (id) setOnlineUsers((prev) => new Set([...prev, id]));
    });

    newSocket.on("user:offline", (payload) => {
      const id = typeof payload === "string" ? payload : String(payload?.userId || "");
      if (id) setOnlineUsers((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
    });

    // Messages
    newSocket.on("message:new", (message) => {
      if (String(message?.recipientId || "") === userId && message?.clientId) {
        newSocket.emit("message:received", { clientId: message.clientId });
      }
      messageHandlersRef.current.forEach((handler) => handler({
        type: "message:new",
        message: {
          ...message,
          conversationId: message.directKey || `${message.senderId}_${message.recipientId}`,
          isGroup: false,
        },
      }));
    });

    newSocket.on("message:sent", ({ message, clientId }) => {
      messageHandlersRef.current.forEach((handler) => handler({
        type: "message:sent",
        message,
        clientId,
      }));
    });

    newSocket.on("group:message:new", (message) => {
      messageHandlersRef.current.forEach((handler) => handler({
        type: "group:message:new",
        message: { ...message, conversationId: message.groupId, isGroup: true },
      }));
    });

    newSocket.on("group:message:sent", ({ message, clientId }) => {
      messageHandlersRef.current.forEach((handler) => handler({
        type: "group:message:sent",
        message,
        clientId,
      }));
    });

    newSocket.on("message:update", (data) => {
      setMessageStatus((prev) => {
        const next = { ...prev, [data.messageId]: data.status };
        const keys = Object.keys(next);
        if (keys.length > 500) keys.slice(0, keys.length - 500).forEach((key) => delete next[key]);
        return next;
      });
      messageHandlersRef.current.forEach((handler) => handler({ type: "message:update", ...data }));
    });

    newSocket.on("message:read", (data) => {
      const ids = Array.isArray(data.messageIds) ? data.messageIds : [];
      setMessageStatus((prev) => {
        const next = { ...prev };
        ids.forEach((id) => { next[id] = "read"; });
        return next;
      });
      messageHandlersRef.current.forEach((handler) => handler({ ...data, eventType: "message:read" }));
    });

    newSocket.on("notification:new", (data = {}) => {
      window.dispatchEvent(new Event("likeup-notifications-updated"));
      if (data.type === "follow" || data.type === "follow_request") {
        window.dispatchEvent(new Event("likeup-follow-relationships-updated"));
      }
    });

    newSocket.on("message:deleted", (data) => {
      messageHandlersRef.current.forEach((handler) => handler({ type: "message:deleted", ...data }));
    });

    newSocket.on("group:message:deleted", (data) => {
      messageHandlersRef.current.forEach((handler) => handler({ type: "group:message:deleted", ...data }));
    });

    // Typing — keyed by room; server emits {userId, userName} without conversationId.
    newSocket.on("typing:start", (data) => {
      const uid = normalizeTypingUserId(data);
      if (uid) setTypingUsers((prev) => ({ ...prev, [uid]: true }));
      messageHandlersRef.current.forEach((handler) => handler({ type: "typing:start", ...data, userId: uid }));
    });

    newSocket.on("typing:stop", (data) => {
      const uid = normalizeTypingUserId(data);
      setTypingUsers((prev) => {
        if (!uid || !prev[uid]) return prev;
        const next = { ...prev };
        delete next[uid];
        return next;
      });
      messageHandlersRef.current.forEach((handler) => handler({ type: "typing:stop", ...data, userId: uid }));
    });

    // Call signaling
    newSocket.on("call:ice-servers", (iceServers) => {
      if (Array.isArray(iceServers) && iceServers.length) setCallIceServers(iceServers);
    });
    newSocket.on("call:ring", (data) => {
      messageHandlersRef.current.forEach((handler) => handler({ type: "call:ring", call: data }));
    });
    newSocket.on("call:ringing", (data) => {
      messageHandlersRef.current.forEach((handler) => handler({ type: "call:ringing", call: data }));
    });
    newSocket.on("call:accepted", (data) => {
      messageHandlersRef.current.forEach((handler) => handler({ type: "call:accepted", call: data }));
    });
    newSocket.on("call:connected", (data) => {
      messageHandlersRef.current.forEach((handler) => handler({ type: "call:connected", call: data }));
    });
    newSocket.on("call:rejected", (data) => {
      messageHandlersRef.current.forEach((handler) => handler({ type: "call:rejected", call: data }));
    });
    newSocket.on("call:cancelled", (data) => {
      messageHandlersRef.current.forEach((handler) => handler({ type: "call:cancelled", call: data }));
    });
    newSocket.on("call:end", (data) => {
      messageHandlersRef.current.forEach((handler) => handler({ type: "call:end", call: data }));
    });
    newSocket.on("call:end-ack", (data) => {
      messageHandlersRef.current.forEach((handler) => handler({ type: "call:end-ack", call: data }));
    });
    newSocket.on("call:offer", (data) => {
      messageHandlersRef.current.forEach((handler) => handler({ type: "call:offer", call: data }));
    });
    newSocket.on("call:answer", (data) => {
      messageHandlersRef.current.forEach((handler) => handler({ type: "call:answer", call: data }));
    });
    newSocket.on("call:ice-candidate", (data) => {
      messageHandlersRef.current.forEach((handler) => handler({ type: "call:ice-candidate", call: data }));
    });

    newSocket.on("error", (data) => {
      messageHandlersRef.current.forEach((handler) => handler({ type: "socket:error", error: data }));
    });

    const socketTimeout = setTimeout(() => setSocket(newSocket), 0);

    return () => {
      clearTimeout(socketTimeout);
      newSocket.disconnect();
      setSocket(null);
      setIsConnected(false);
    };
  }, [userId]);

  const registerMessageHandler = useCallback((handler) => {
    messageHandlersRef.current.push(handler);
    return () => {
      messageHandlersRef.current = messageHandlersRef.current.filter((h) => h !== handler);
    };
  }, []);

  const joinConversation = useCallback((conversationId, isGroup = false) => {
    if (!socket?.connected || !conversationId) return;
    socket.emit("conversation:join", { conversationId, type: isGroup ? "group" : "direct" });
    const room = isGroup ? `group:${conversationId}` : `direct:${conversationId}`;
    joinedRoomsRef.current.add(room);
  }, [socket]);

  const leaveConversation = useCallback((conversationId, isGroup = false) => {
    if (!conversationId) return;
    const room = isGroup ? `group:${conversationId}` : `direct:${conversationId}`;
    joinedRoomsRef.current.delete(room);
    if (socket?.connected) {
      socket.emit("conversation:leave", { conversationId, type: isGroup ? "group" : "direct" });
    }
  }, [socket]);

  const sendMessage = useCallback((data) => {
    if (socket?.connected) socket.emit("message:send", data);
  }, [socket]);

  const sendGroupMessage = useCallback((data) => {
    if (socket?.connected) socket.emit("group:message:send", data);
  }, [socket]);

  const startTyping = useCallback((conversationId, isGroup = false) => {
    if (socket?.connected && conversationId) {
      socket.emit("typing:start", { conversationId, type: isGroup ? "group" : "direct" });
    }
  }, [socket]);

  const stopTyping = useCallback((conversationId, isGroup = false) => {
    if (socket?.connected && conversationId) {
      socket.emit("typing:stop", { conversationId, type: isGroup ? "group" : "direct" });
    }
  }, [socket]);

  const markAsRead = useCallback((messageIds, conversationId, isGroup = false) => {
    if (socket?.connected) {
      socket.emit("message:read", { messageIds, conversationId, type: isGroup ? "group" : "direct" });
    }
  }, [socket]);

  const deleteMessage = useCallback((messageId, conversationId, isGroup = false, deleteForEveryone = false) => {
    if (socket?.connected) {
      socket.emit("message:delete", { messageId, conversationId, type: isGroup ? "group" : "direct", forEveryone: deleteForEveryone });
    }
  }, [socket]);

  const emit = useCallback((event, payload) => {
    if (socket?.connected) socket.emit(event, payload);
  }, [socket]);

  const value = useMemo(() => ({
    socket,
    isConnected,
    onlineUsers,
    typingUsers,
    messageStatus,
    callIceServers,
    registerMessageHandler,
    joinConversation,
    leaveConversation,
    sendMessage,
    sendGroupMessage,
    startTyping,
    stopTyping,
    markAsRead,
    deleteMessage,
    emit,
  }), [socket, isConnected, onlineUsers, typingUsers, messageStatus, callIceServers, registerMessageHandler, joinConversation, leaveConversation, sendMessage, sendGroupMessage, startTyping, stopTyping, markAsRead, deleteMessage, emit]);

  return (
    <SocketContext.Provider value={value}>
      {children}
    </SocketContext.Provider>
  );
}

// eslint-disable-next-line react-refresh/only-export-components
export function useSocket() {
  const context = useContext(SocketContext);
  if (!context) {
    throw new Error("useSocket must be used within a SocketProvider");
  }
  return context;
}
