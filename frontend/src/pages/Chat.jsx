import { confirmAction, notify } from "../utils/feedback";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Search, Send, Phone, Video, Plus, Users, Paperclip,
  Smile, ArrowLeft, X, Camera, Mic, MicOff, VideoOff, PhoneOff,
  ImagePlus, FileText, Reply, Forward, Trash2, Heart, Info,
  Settings, Check, CheckCheck, Download, Pencil, Pin, Archive,
  Palette, Sticker, MoreVertical, Square, Star, UserPlus, Shield, Flag, Copy
} from "lucide-react";
import { useAuth } from "../context/AuthContext";
import api from "../utils/api";
import "./Chat.css";
import { useSocket, normalizeChatMessage } from "../context/SocketContext";

const EMPTY_MESSAGES = [];

const emojiList = ["😀","😂","🥰","😍","😎","😊","😭","👍","❤️","🔥","🎉","🙏","👏","🤔","😴","💯","🌹","✨","🙌","😅","🥳","❤️‍🔥","💙","🤝"];
const stickerList = ["🎉 Party time!", "🤗 Sending hugs", "✨ You got this", "☕ Coffee break", "🐱 Meow!", "💖 Love this"];
const gifList = ["😂 Laughing", "👏 Slow clap", "🔥 Mind blown", "🥳 Celebration"];
const wallpaperOptions = [
  { name: "Default", value: "" },
  { name: "Soft blue", value: "#eef5ff" },
  { name: "Mint", value: "#eaf8f1" },
  { name: "Warm", value: "#fff5e8" },
  { name: "Lavender", value: "#f4efff" },
];

function timeNow() {
  return new Date().toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit"
  });
}

function messageDateLabel(value) {
  const date = value ? new Date(value) : new Date();
  if (Number.isNaN(date.getTime())) return "Today";
  const today = new Date();
  if (date.toDateString() === today.toDateString()) return "Today";
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  if (date.toDateString() === yesterday.toDateString()) return "Yesterday";
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

function createMessageId() {
  return `m-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function contactPresence(contact, privacy = {}) {
  if (contact.type === "group") return `${contact.members?.length || 0} members`;
  if (privacy.showOnlineStatus === false) return "Status hidden";
  if (contact.online) return "Online";
  if (privacy.showLastSeen === false) return "Offline";
  if (!contact.lastSeen) return "Last seen recently";
  const lastSeenDate = new Date(contact.lastSeen);
  return `Last seen ${Number.isNaN(lastSeenDate.getTime())
    ? contact.lastSeen
    : lastSeenDate.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}`;
}

function Avatar({ contact, large = false }) {
  const cls = `lu-avatar ${large ? "lu-avatar-large" : ""} ${contact?.hasStatus ? "lu-avatar-status" : ""}`;

  if (contact?.avatar) {
    return (
      <img
        className={cls}
        src={contact.avatar}
        alt={contact.name}
      />
    );
  }

  return (
    <div className={`${cls} lu-group-avatar`}>
      <Users size={large ? 28 : 20} />
    </div>
  );
}

function Chat() {
  const { user } = useAuth();
  const [registeredContacts, setRegisteredContacts] = useState([]);
  const [statusUserIds, setStatusUserIds] = useState(() => new Set());
  const [registeredContactsError, setRegisteredContactsError] = useState("");
  const [registeredContactsLoading, setRegisteredContactsLoading] = useState(false);
  const [chatListError, setChatListError] = useState("");
  const [contacts, setContacts] = useState([]);
  const [activeChat, setActiveChat] = useState(null);
  const [messages, setMessages] = useState({});
  const [chatStorageError, setChatStorageError] = useState("");
  const [message, setMessage] = useState("");
  const [attachmentProgress, setAttachmentProgress] = useState("");
  const [pendingAttachments, setPendingAttachments] = useState([]);
  const [search, setSearch] = useState("");
  const [messageSearch, setMessageSearch] = useState("");
  const [showMessageSearch, setShowMessageSearch] = useState(false);
  const [mobileChatOpen, setMobileChatOpen] = useState(false);
  const [listMode, setListMode] = useState("chats");
  const [blockedUserIds, setBlockedUserIds] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(`likeup_chat_blocked_${user.id}`) || "[]");
      return Array.isArray(saved) ? saved.map(String) : [];
    } catch {
      return [];
    }
  });
  const [showPrivacy, setShowPrivacy] = useState(false);
  const [privacySettings, setPrivacySettings] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem(`likeup_chat_privacy_${user.id}`) || "{}");
    } catch {
      return {};
    }
  });
  const [reportUserStatus, setReportUserStatus] = useState("");
  const [showReportUser, setShowReportUser] = useState(false);
  const [showBlockUser, setShowBlockUser] = useState(false);
  const [reportUserReason, setReportUserReason] = useState("Spam");
  const [groupSearch, setGroupSearch] = useState("");
  const [groupAvatar, setGroupAvatar] = useState("");
  const [groupAbout, setGroupAbout] = useState("");
  const [editingGroupName, setEditingGroupName] = useState("");
  const [editingGroupAbout, setEditingGroupAbout] = useState("");

  const [showGroupModal, setShowGroupModal] = useState(false);
  const [groupName, setGroupName] = useState("");
  const [selectedMembers, setSelectedMembers] = useState([]);
  const [showProfile, setShowProfile] = useState(false);
  const [showEmoji, setShowEmoji] = useState(false);
  const [showAttach, setShowAttach] = useState(false);
  const [showStickers, setShowStickers] = useState(false);
  const [replyTo, setReplyTo] = useState(null);
  const [forwardMessage, setForwardMessage] = useState(null);
  const [editingMessage, setEditingMessage] = useState(null);
  const [editText, setEditText] = useState("");
  const [showGroupSettings, setShowGroupSettings] = useState(false);
  const [showChatOptions, setShowChatOptions] = useState(false);
  const [reactingTo, setReactingTo] = useState(null);
  const [recording, setRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [typing, setTyping] = useState(false);
  const [call, setCall] = useState(null);
  const [callError, setCallError] = useState("");
  const { registerMessageHandler, joinConversation, leaveConversation, markAsRead, startTyping, stopTyping, emit, isConnected, callIceServers, messageStatus, onlineUsers } = useSocket();
  const [muted, setMuted] = useState(false);
  const [cameraOff, setCameraOff] = useState(false);
  const [callSeconds, setCallSeconds] = useState(0);
  const [remoteStream, setRemoteStream] = useState(null);
  const fileInputRef = useRef(null);
  const localVideoRef = useRef(null);
  const remoteVideoRef = useRef(null);
  const remoteAudioRef = useRef(null);
  const streamRef = useRef(null);
  const remoteStreamRef = useRef(null);
  const peerConnectionRef = useRef(null);
  const pendingIceCandidatesRef = useRef([]);
  const callRef = useRef(null);
  const callCloseTimerRef = useRef(null);
  const recorderRef = useRef(null);
  const recordingStreamRef = useRef(null);
  const recordingChunksRef = useRef([]);
  const recordingSecondsRef = useRef(0);
  const messageEndRef = useRef(null);
  const messageStatusRef = useRef(messageStatus);
  const attachmentAbortRef = useRef(null);
  const pendingAttachmentsRef = useRef([]);

  useEffect(() => {
    messageStatusRef.current = messageStatus;
  }, [messageStatus]);

  // Derived values are declared before any effect that references them so the
  // effect dependency arrays never touch a const in its temporal dead zone.
  const activeContactRecord = contacts.find(c => c.id === activeChat) || null;
  const activeContact = activeContactRecord
    ? {
        ...activeContactRecord,
        online: activeContactRecord.type === "personal" && isConnected
          ? onlineUsers.has(String(activeContactRecord.id))
          : activeContactRecord.online,
        hasStatus: statusUserIds.has(String(activeContactRecord.id)),
      }
    : null;
  const activeMessages = messages[activeChat] || EMPTY_MESSAGES;
  const activeUserIsGroupAdmin = activeContact?.type === "group"
    && (activeContact.adminIds || [activeContact.adminId]).map(String).includes(String(user.id));

  const ensureCallPeerConnection = useCallback((callId) => {
    if (peerConnectionRef.current) return peerConnectionRef.current;
    const peer = new RTCPeerConnection({ iceServers: callIceServers });
    streamRef.current?.getTracks().forEach((track) => peer.addTrack(track, streamRef.current));
    peer.onicecandidate = (event) => {
      if (event.candidate) emit("call:ice-candidate", { callId, candidate: event.candidate.toJSON() });
    };
    peer.ontrack = (event) => {
      const stream = event.streams?.[0];
      if (stream) {
        remoteStreamRef.current = stream;
        setRemoteStream(stream);
      }
    };
    peer.onconnectionstatechange = () => {
      if (peer.connectionState === "connected") {
        setCall((previous) => previous && previous.callId === callId ? { ...previous, status: "connected" } : previous);
        setCallError("");
      } else if (peer.connectionState === "failed") {
        setCallError("The network could not connect this call. A TURN server may be required.");
      } else if (peer.connectionState === "disconnected") {
        setCall((previous) => previous && previous.callId === callId ? { ...previous, status: "reconnecting" } : previous);
      }
    };
    peerConnectionRef.current = peer;
    return peer;
  }, [callIceServers, emit]);

  const flushCallIceCandidates = useCallback(async (peer) => {
    const candidates = pendingIceCandidatesRef.current.splice(0);
    for (const candidate of candidates) await peer.addIceCandidate(new RTCIceCandidate(candidate));
  }, []);

  useEffect(() => { callRef.current = call; }, [call]);

  useEffect(() => {
    let active = true;
    Promise.allSettled([api.get("/chat/conversations"), api.get("/groups")])
      .then(([conversationsResult, groupsResult]) => {
        if (!active) return;
        const errors = [];
        const conversationsResponse = conversationsResult.status === "fulfilled" ? conversationsResult.value : null;
        const groupsResponse = groupsResult.status === "fulfilled" ? groupsResult.value : null;
        const personal = (conversationsResponse?.data.data || []).map((c) => ({ ...c }));
        const groups = (groupsResponse?.data.data || []).map((g) => ({
          id: String(g._id),
          name: g.name,
          username: "",
          avatar: g.avatar || "",
          online: false,
          type: "group",
          members: (g.members || []).map((m) => m.name || m.username || "Member"),
          memberIds: (g.members || []).map((m) => String(m._id || m)),
          adminId: String(g.admin?._id || g.admin || ""),
          adminIds: (g.adminIds || []).map((admin) => String(admin._id || admin)),
          about: g.about || g.description || "Likeup group",
          lastMessage: "",
          lastMessageAt: g.updatedAt,
          unreadCount: 0,
        }));
        if (conversationsResult.status === "rejected") errors.push(`Chats: ${conversationsResult.reason?.message || "could not be loaded."}`);
        if (groupsResult.status === "rejected") errors.push(`Groups: ${groupsResult.reason?.message || "could not be loaded."}`);
        setContacts([...groups, ...personal]);
        setChatListError(errors.join(" "));
      });
    return () => { active = false; };
  }, [user.id]);

  useEffect(() => {
    if (listMode !== "users") return undefined;
    let active = true;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setRegisteredContactsLoading(true);
      setRegisteredContactsError("");
      api.get("/chat/users", { params: search.trim() ? { search: search.trim() } : {}, signal: controller.signal })
        .then(({ data }) => {
          if (!active) return;
          setRegisteredContacts((data.data || []).map((account) => ({
            ...account,
            id: String(account.id),
            avatar: account.profilePhoto || "",
            type: "personal",
            online: Boolean(account.online),
            lastSeen: account.lastSeen || null,
          })));
        })
        .catch((error) => {
          if (active && !controller.signal.aborted) {
            setRegisteredContactsError(error.message || "Registered users could not be loaded.");
          }
        })
        .finally(() => { if (active) setRegisteredContactsLoading(false); });
    }, search.trim() ? 250 : 0);
    return () => {
      active = false;
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [listMode, search, user.id]);

  useEffect(() => {
    let active = true;
    api.get("/status/feed")
      .then(({ data }) => {
        if (!active) return;
        setStatusUserIds(new Set((data.data || []).map((group) => String(group.user?._id)).filter(Boolean)));
      })
      .catch(() => { if (active) setStatusUserIds(new Set()); });
    return () => { active = false; };
  }, [user.id]);

  useEffect(() => {
    if (!activeChat) return undefined;
    const controller = new AbortController();
    const isGroup = activeContact?.type === "group";
    const url = isGroup
      ? `/groups/${encodeURIComponent(activeChat)}/messages`
      : `/chat/direct/${encodeURIComponent(activeChat)}/messages`;
    api.get(url, { signal: controller.signal })
      .then(({ data }) => {
        const list = (data.data || []).map((m) => {
          const normalized = normalizeChatMessage(m, user.id);
          const hasReadReceipt = isGroup
            ? (m.readBy || []).some((readerId) => String(readerId) !== String(user.id))
            : Boolean(m.deliveryStatus === "read");
          return normalized?.sender === "me" && hasReadReceipt
            ? { ...normalized, deliveryStatus: "read" }
            : normalized;
        });
        setMessages((previous) => ({ ...previous, [activeChat]: list }));
      })
      .catch((error) => { if (!controller.signal.aborted) notify(error.message || "Messages could not be loaded."); });
    return () => controller.abort();
  }, [activeChat, activeContact?.type, user.id]);

  useEffect(() => {
    if (!activeChat) return undefined;
    const isGroup = activeContact?.type === "group";
    joinConversation(activeChat, isGroup);
    return () => leaveConversation(activeChat, isGroup);
  }, [activeChat, activeContact?.type, joinConversation, leaveConversation]);

  useEffect(() => {
    if (!activeChat) return undefined;
    const isGroup = activeContact?.type === "group";
    const handler = (data) => {
      if (data.type === "message:new") {
        const message = normalizeChatMessage(data.message, user.id);
        const directKey = [String(user.id), String(activeChat)].sort().join(":");
        if (message && (message.conversationId === directKey || message.conversationId === activeChat)) {
          addMessage(message, activeChat);
          markAsRead([message.id], activeChat, false);
        }
      } else if (data.type === "group:message:new") {
        const message = normalizeChatMessage(data.message, user.id);
        if (message && message.conversationId === activeChat) {
          addMessage(message, activeChat);
          markAsRead([message.id], activeChat, true);
        }
      } else if (data.eventType === "message:read" && data.conversationId === activeChat
        && (data.type === "group") === isGroup) {
        const readIds = new Set((data.messageIds || []).map(String));
        setMessages((previous) => ({
          ...previous,
          [activeChat]: (previous[activeChat] || []).map((item) => (
            readIds.has(String(item.id)) && item.sender === "me"
              ? { ...item, deliveryStatus: "read" }
              : item
          )),
        }));
      } else if (data.type === "message:update") {
        setMessages((previous) => ({
          ...previous,
          [activeChat]: (previous[activeChat] || []).map((item) => (
            String(item.id) === String(data.messageId) && item.sender === "me"
              ? { ...item, deliveryStatus: data.status }
              : item
          )),
        }));
      } else if (data.type === "message:deleted") {
        setMessages(prev => ({
          ...prev,
          [activeChat]: (prev[activeChat] || []).map(m => m.id === data.messageId ? { ...m, deleted: true, text: "", fileUrl: "", fileName: "" } : m)
        }));
      } else if (data.type === "group:message:deleted") {
        setMessages(prev => ({
          ...prev,
          [activeChat]: (prev[activeChat] || []).map(m => m.id === data.messageId ? { ...m, deleted: true, text: "", fileUrl: "", fileName: "" } : m)
        }));
      } else if (data.type === "typing:start" && isGroup === false && data.userId) {
        setContacts(prev => prev.map(c => c.id === activeChat ? { ...c, typing: true } : c));
      } else if (data.type === "typing:stop" && data.userId) {
        setContacts(prev => prev.map(c => c.id === activeChat ? { ...c, typing: false } : c));
      } else if (data.type === "socket:error") {
        notify(data.error?.message || "Socket error.");
      }
    };
    const unregister = registerMessageHandler(handler);
    return unregister;
  }, [activeChat, activeContact?.type, registerMessageHandler, markAsRead]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const handler = async (data) => {
      if (data.type === "call:ring") {
        if (callRef.current) {
          emit("call:reject", { callId: data.call.callId });
          return;
        }
        const peer = {
          id: data.call.callerId,
          name: data.call.callerName || data.call.callerUsername || "LikeUp user",
          username: data.call.callerUsername || "",
          avatar: data.call.callerAvatar || "",
          type: "personal",
        };
        const incomingCall = { callId: data.call.callId, type: data.call.type, status: "incoming", direction: "incoming", contact: peer };
        callRef.current = incomingCall;
        setCall(incomingCall);
        setCallError("");
        setCallSeconds(0);
      } else if (data.type === "call:ringing") {
        const nextCall = callRef.current && { ...callRef.current, callId: data.call.callId, status: data.call.recipientOnline ? "ringing" : "ended" };
        callRef.current = nextCall;
        setCall(nextCall);
        if (!data.call.recipientOnline) setCallError("The person is offline.");
      } else if (data.type === "call:accepted") {
        const current = callRef.current;
        if (!current || current.callId !== data.call.callId) return;
        setCall((previous) => previous && ({ ...previous, status: "connecting" }));
        try {
          const peer = ensureCallPeerConnection(data.call.callId);
          const offer = await peer.createOffer();
          await peer.setLocalDescription(offer);
          emit("call:offer", { callId: data.call.callId, sdp: peer.localDescription.sdp, sdpType: "offer" });
        } catch (error) {
          setCallError(error.message || "Could not start the WebRTC connection.");
        }
      } else if (data.type === "call:connected") {
        setCall((previous) => previous && previous.callId === data.call.callId ? { ...previous, status: "connecting" } : previous);
      } else if (data.type === "call:offer") {
        const current = callRef.current;
        if (!current || current.callId !== data.call.callId) return;
        try {
          const peer = ensureCallPeerConnection(data.call.callId);
          await peer.setRemoteDescription(new RTCSessionDescription({ type: "offer", sdp: data.call.sdp }));
          await flushCallIceCandidates(peer);
          const answer = await peer.createAnswer();
          await peer.setLocalDescription(answer);
          emit("call:answer", { callId: data.call.callId, sdp: peer.localDescription.sdp });
          setCall((previous) => previous && ({ ...previous, status: "connecting" }));
        } catch (error) {
          setCallError(error.message || "Could not answer the WebRTC offer.");
        }
      } else if (data.type === "call:answer") {
        const peer = peerConnectionRef.current;
        if (!peer || callRef.current?.callId !== data.call.callId) return;
        try {
          await peer.setRemoteDescription(new RTCSessionDescription({ type: "answer", sdp: data.call.sdp }));
          await flushCallIceCandidates(peer);
        } catch (error) {
          setCallError(error.message || "Could not apply the call answer.");
        }
      } else if (data.type === "call:ice-candidate") {
        const peer = peerConnectionRef.current;
        if (callRef.current?.callId !== data.call.callId) return;
        const candidate = data.call.candidate;
        if (!candidate) return;
        if (!peer || !peer.remoteDescription) pendingIceCandidatesRef.current.push(candidate);
        else {
          try { await peer.addIceCandidate(new RTCIceCandidate(candidate)); }
          catch (error) { setCallError(error.message || "A network candidate could not be added."); }
        }
      } else if (["call:rejected", "call:cancelled", "call:end", "call:end-ack"].includes(data.type)) {
        if (data.call?.callId && callRef.current?.callId !== data.call.callId) return;
        const message = data.type === "call:rejected" ? "Call declined."
          : data.call?.reason === "timeout" ? "No answer."
            : data.call?.reason === "user-offline" ? "The person is offline."
              : "Call ended.";
        finishCall(message);
      } else if (data.type === "socket:error" && callRef.current) {
        setCallError(data.error?.message || "Call signaling failed.");
      }
    };
    return registerMessageHandler(handler);
  }, [registerMessageHandler, emit, ensureCallPeerConnection, flushCallIceCandidates]);

  useEffect(() => {
    try {
      localStorage.setItem(`likeup_chat_blocked_${user.id}`, JSON.stringify(blockedUserIds));
    } catch (error) {
      console.error("Could not save blocked chat contacts.", error);
    }
  }, [blockedUserIds, user.id]);

  useEffect(() => {
    try {
      localStorage.setItem(`likeup_chat_privacy_${user.id}`, JSON.stringify(privacySettings));
    } catch (error) {
      console.error("Could not save chat privacy settings.", error);
    }
  }, [privacySettings, user.id]);

  const filteredContacts = useMemo(
    () => (listMode === "users" ? registeredContacts : contacts)
      .filter((contact) => listMode === "archived"
        ? contact.archived
        : listMode === "users" || (!contact.archived && (listMode !== "favorites" || contact.favorite)))
      .filter((contact) => {
        if (!search.trim()) return true;
        const query = search.toLowerCase();
        const matchesName = `${contact.name} ${contact.username || ""}`.toLowerCase().includes(query);
        const matchesMessage = (messages[contact.id] || []).some((item) =>
          (item.text || item.fileName || "").toLowerCase().includes(query)
        );
        return matchesName || matchesMessage;
      })
      .sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned))
        || Number(Boolean(b.favorite)) - Number(Boolean(a.favorite)))
      .map((contact) => ({
        ...contact,
        online: contact.type === "personal" && isConnected ? onlineUsers.has(String(contact.id)) : contact.online,
        hasStatus: statusUserIds.has(String(contact.id)),
      })),
    [contacts, messages, search, listMode, registeredContacts, statusUserIds, onlineUsers, isConnected]
  );

  const visibleMessages = useMemo(() => activeMessages.filter((item) => (
    !messageSearch.trim()
    || `${item.text || ""} ${item.fileName || ""}`.toLowerCase().includes(messageSearch.trim().toLowerCase())
  )), [activeMessages, messageSearch]);
  const pinnedMessage = activeMessages.find((item) => item.id === activeContact?.pinnedMessageId);
  const activeGroupMemberIds = activeContact?.type === "group"
    ? activeContact.memberIds || [
        String(user.id),
        ...contacts
          .filter((contact) => contact.type === "personal" && activeContact.members?.includes(contact.name))
          .map((contact) => String(contact.id)),
      ]
    : [];
  const chatBlocked = activeContact?.type === "personal"
    && blockedUserIds.includes(String(activeContact.id));

  useEffect(() => {
    messageEndRef.current?.scrollIntoView({
      behavior: "smooth"
    });
  }, [activeMessages.length, activeChat]);

  useEffect(() => {
    if (call?.status !== "connected") return undefined;

    const timer = window.setInterval(
      () => setCallSeconds(s => s + 1),
      1000
    );

    return () => window.clearInterval(timer);
  }, [call?.status]);

  useEffect(() => {
    if (call?.type !== "video" || !streamRef.current || !localVideoRef.current) return;
    localVideoRef.current.srcObject = streamRef.current;
    localVideoRef.current.play().catch(() => {
      setCallError("Your local camera preview could not start. Check browser media permissions and retry.");
    });
  }, [call]);

  useEffect(() => {
    if (!remoteStream) return;
    if (call?.type === "video" && remoteVideoRef.current) {
      remoteVideoRef.current.srcObject = remoteStream;
      remoteVideoRef.current.play().catch(() => setCallError("Tap the call screen to enable remote audio/video playback."));
    }
    if (call?.type === "audio" && remoteAudioRef.current) {
      remoteAudioRef.current.srcObject = remoteStream;
      remoteAudioRef.current.play().catch(() => setCallError("Tap the call screen to enable remote audio playback."));
    }
  }, [remoteStream, call?.type]);

  useEffect(() => {
    if (!recording) return undefined;
    const timer = window.setInterval(() => {
      recordingSecondsRef.current += 1;
      setRecordingSeconds(recordingSecondsRef.current);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [recording]);

  useEffect(() => {
    return () => {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach(track => track.stop());
      }
      peerConnectionRef.current?.close();
      if (remoteStreamRef.current) remoteStreamRef.current.getTracks().forEach((track) => track.stop());
      if (callCloseTimerRef.current) window.clearTimeout(callCloseTimerRef.current);

      if (recorderRef.current?.state === "recording") {
        recorderRef.current.onstop = null;
        recorderRef.current.stop();
      }
      recordingStreamRef.current?.getTracks().forEach((track) => track.stop());
      attachmentAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    pendingAttachmentsRef.current = pendingAttachments;
  }, [pendingAttachments]);

  useEffect(() => () => {
    pendingAttachmentsRef.current.forEach(({ previewUrl }) => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    });
  }, []);

  function openChat(id) {
    setChatStorageError("");
    clearPendingAttachments();
    setActiveChat(id);
    setMessage("");
    setTyping(false);
    setContacts((previous) => previous.map((contact) => (
      contact.id === id ? { ...contact, unreadCount: 0 } : contact
    )));
    setMobileChatOpen(true);
    setShowProfile(false);
    setMessageSearch("");
    setShowMessageSearch(false);
  }

  function startNewChat(account) {
    const contactId = String(account.id);
    if (blockedUserIds.includes(contactId)) {
      notify("Unblock this user before starting a chat.");
      return;
    }
    if (!contacts.some((contact) => String(contact.id) === contactId)) {
      setContacts((previous) => [{
        id: contactId,
        name: account.name || "Likeup User",
        username: account.username || "",
        avatar: account.profilePhoto || "",
        online: Boolean(account.online),
        lastSeen: account.lastSeen || null,
        type: "personal",
        about: account.bio || "Likeup user",
        unreadCount: 0,
      }, ...previous]);
    }
    setListMode("chats");
    setSearch("");
    openChat(contactId);
  }

  function addMessage(newMessage, chatId = activeChat) {
    setChatStorageError("");
    const targetId = chatId || newMessage.conversationId;
    if (!targetId || !newMessage) return;
    const messageId = String(newMessage.id || newMessage.clientId || "");
    setMessages(prev => {
      const existing = prev[targetId] || [];
      if (messageId && existing.some((m) => String(m.id) === messageId)) {
        return prev;
      }
      const messageToAdd = newMessage.sender === "me"
        ? {
            ...newMessage,
            createdAt: newMessage.createdAt || new Date().toISOString(),
            deliveryStatus: messageStatusRef.current[messageId] || newMessage.deliveryStatus || "sent",
          }
        : { ...newMessage, createdAt: newMessage.createdAt || new Date().toISOString() };
      return {
        ...prev,
        [targetId]: [...existing, messageToAdd],
      };
    });
    if (newMessage.sender === "other") {
      setContacts((previous) => previous.map((contact) => (
        contact.id === targetId
          ? { ...contact, unreadCount: targetId === activeChat ? 0 : (Number(contact.unreadCount) || 0) + 1 }
          : contact
      )));
    }
  }

  async function sendMessage(e) {
    e.preventDefault();

    if (!message.trim() || !activeChat) return;
    if (activeContact?.type === "personal" && blockedUserIds.includes(String(activeContact.id))) {
      notify("Unblock this user before sending messages.");
      return;
    }

    const text = message.trim();
    const clientId = createMessageId();
    const isGroup = activeContact?.type === "group";
    try {
      const endpoint = isGroup
        ? `/groups/${encodeURIComponent(activeChat)}/messages`
        : `/chat/direct/${encodeURIComponent(activeChat)}/messages`;
      const { data } = await api.post(endpoint, {
        text,
        clientId,
        type: "text",
        ...(replyTo?.id ? { replyTo: replyTo.id } : {}),
      });
      const saved = normalizeChatMessage(
        isGroup
          ? { ...data.data, groupId: activeChat }
          : { ...data.data, directKey: [String(user.id), String(activeChat)].sort().join(":") },
        user.id,
      );
      addMessage({ ...saved, id: clientId, reactions: [] }, activeChat);
      setMessage("");
      setReplyTo(null);
      setShowEmoji(false);
      setTyping(false);
      stopTyping(activeChat, isGroup);
    } catch (error) {
      notify(error.message || "Message could not be sent. Try again.");
    }
  }

  async function sendUploadedAttachment(file, { forcedType = "", duration = 0, signal } = {}) {
    const isGroup = activeContact?.type === "group";
    const endpoint = isGroup
      ? `/groups/${encodeURIComponent(activeChat)}/messages`
      : `/chat/direct/${encodeURIComponent(activeChat)}/messages`;
    const form = new FormData();
    form.append("file", file);
    const { data: uploadResponse } = await api.post("/chat/media", form, {
      headers: { "Content-Type": "multipart/form-data" },
      signal,
      onUploadProgress: (event) => {
        if (event.total) setAttachmentProgress(`Uploading ${file.name}: ${Math.round((event.loaded / event.total) * 100)}%`);
      },
    });
    const uploaded = uploadResponse.data;
    const type = forcedType || uploaded.category;
    const clientId = createMessageId();
    const { data: messageResponse } = await api.post(endpoint, {
      clientId,
      type,
      text: "",
      attachment: {
        url: uploaded.url,
        name: uploaded.name,
        size: uploaded.size,
        mimeType: uploaded.mimeType,
        duration,
      },
      ...(replyTo?.id ? { replyTo: replyTo.id } : {}),
    }, { signal });
    const saved = normalizeChatMessage(
      isGroup
        ? { ...messageResponse.data, groupId: activeChat }
        : { ...messageResponse.data, directKey: [String(user.id), String(activeChat)].sort().join(":") },
      user.id,
    );
    addMessage({ ...saved, id: clientId, reactions: [] }, activeChat);
    setReplyTo(null);
  }

  async function handleAttachment(event) {
    const files = Array.from(event.target.files || []);
    event.target.value = "";
    if (!files.length) return;
    if (files.length + pendingAttachments.length > 10) {
      notify("Keep up to 10 files in the attachment queue.");
      return;
    }

    const allowedExtensions = /\.(pdf|txt|doc|docx|xls|xlsx|ppt|pptx|csv|zip)$/i;
    const allowed = (file) => file.type.startsWith("image/")
      || file.type.startsWith("video/")
      || file.type.startsWith("audio/")
      || file.type === "application/pdf"
      || file.type.startsWith("text/")
      || allowedExtensions.test(file.name);
    if (files.some((file) => !allowed(file))) {
      notify("Choose photos, videos, audio, PDF, text or common office documents.");
      return;
    }
    if (files.some((file) => file.size > 30 * 1024 * 1024)) {
      notify("Each attachment must be 30 MB or smaller.");
      return;
    }
    if ([...pendingAttachments.map(({ file }) => file), ...files].reduce((total, file) => total + file.size, 0) > 60 * 1024 * 1024) {
      notify("The combined attachment size must be 60 MB or less.");
      return;
    }
    if (activeContact?.type === "personal" && blockedUserIds.includes(String(activeContact.id))) {
      notify("Unblock this user before sending attachments.");
      return;
    }

    setPendingAttachments((previous) => [
      ...previous,
      ...files.map((file) => ({
        id: createMessageId(),
        file,
        previewUrl: file.type.startsWith("image/") || file.type.startsWith("video/") ? URL.createObjectURL(file) : "",
      })),
    ]);
    setShowAttach(false);
  }

  function removePendingAttachment(id) {
    const removed = pendingAttachments.find((item) => item.id === id);
    if (removed?.previewUrl) URL.revokeObjectURL(removed.previewUrl);
    setPendingAttachments((previous) => previous.filter((item) => item.id !== id));
  }

  function clearPendingAttachments() {
    pendingAttachments.forEach(({ previewUrl }) => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    });
    setPendingAttachments([]);
  }

  function cancelAttachmentUpload() {
    attachmentAbortRef.current?.abort();
  }

  async function uploadPendingAttachments() {
    if (!pendingAttachments.length || attachmentProgress) return;
    const controller = new AbortController();
    attachmentAbortRef.current = controller;
    const queued = [...pendingAttachments];
    setAttachmentProgress("Preparing attachments…");
    try {
      for (const item of queued) {
        await sendUploadedAttachment(item.file, { signal: controller.signal });
        removePendingAttachment(item.id);
      }
    } catch (error) {
      if (!controller.signal.aborted) notify(error.message || "Attachment could not be uploaded or sent. Your remaining files are ready to retry.");
    } finally {
      attachmentAbortRef.current = null;
      setAttachmentProgress("");
    }
  }

  function toggleMember(id) {
    setSelectedMembers(prev =>
      prev.includes(id)
        ? prev.filter(x => x !== id)
        : [...prev, id]
    );
  }

  function openGroupComposer() {
    setGroupName("");
    setGroupAbout("");
    setGroupAvatar("");
    setGroupSearch("");
    setSelectedMembers([]);
    setShowGroupModal(true);
  }

  async function handleGroupAvatar(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (!file.type.startsWith("image/") || file.size > 1024 * 1024) {
      notify("Choose an image no larger than 1 MB for the group profile.");
      return;
    }
    try {
      const reader = new FileReader();
      const avatarDataUrl = await new Promise((resolve, reject) => {
        reader.onload = () => resolve(String(reader.result || ""));
        reader.onerror = () => reject(new Error("Group photo could not be read."));
        reader.readAsDataURL(file);
      });
      setGroupAvatar(avatarDataUrl);
    } catch (error) {
      notify(error.message || "Group photo could not be saved.");
    }
  }

  async function createGroup(e) {
    e.preventDefault();

    if (!groupName.trim()) return;

    if (selectedMembers.length < 1) {
      notify("Select at least one other account to create a group.");
      return;
    }

    try {
      const { data } = await api.post("/groups", {
        name: groupName.trim(),
        memberIds: selectedMembers.map(String),
        about: groupAbout.trim(),
        avatar: groupAvatar,
      });
      const group = data.data;
      const groupId = String(group._id);
      const memberNames = (group.members || []).map((m) => m.name || m.username || "Member");

      const contact = {
        id: groupId,
        name: group.name,
        username: "",
        avatar: group.avatar || "",
        online: false,
        type: "group",
        members: memberNames,
        memberIds: (group.members || []).map((m) => String(m._id || m)),
        adminId: String(group.admin?._id || group.admin || user.id),
        adminIds: (group.adminIds || []).map((admin) => String(admin._id || admin)),
        about: group.about || group.description || "Likeup group",
      };

      setContacts((prev) => [contact, ...prev.filter((c) => c.id !== groupId)]);
      setListMode("chats");
      setSearch("");
      openChat(groupId);
      setGroupName("");
      setGroupAbout("");
      setGroupAvatar("");
      setGroupSearch("");
      setSelectedMembers([]);
      setShowGroupModal(false);
    } catch (error) {
      notify(error.message || "Group could not be created.");
    }
  }

  function updateActiveGroup(patch) {
    if (!activeContact || activeContact.type !== "group") return;
    setContacts((previous) => previous.map((contact) => (
      contact.id === activeContact.id ? { ...contact, ...patch } : contact
    )));
  }

  function syncGroupData(group) {
    const members = group.members || [];
    updateActiveGroup({
      name: group.name,
      about: group.about || group.description || "",
      avatar: group.avatar || "",
      members: members.map((member) => member.name || member.username || "Member"),
      memberIds: members.map((member) => String(member._id || member)),
      adminIds: (group.adminIds || []).map((admin) => String(admin._id || admin)),
      adminId: String(group.admin?._id || group.admin || group.adminIds?.[0]?._id || group.adminIds?.[0] || ""),
    });
  }

  async function toggleGroupMember(contactId) {
    if (!activeContact || activeContact.type !== "group") return;
    const memberId = String(contactId);
    const isMember = activeGroupMemberIds.map(String).includes(memberId);
    try {
      const response = isMember
        ? await api.delete(`/groups/${encodeURIComponent(activeChat)}/members/${encodeURIComponent(memberId)}`)
        : await api.post(`/groups/${encodeURIComponent(activeChat)}/members`, { memberIds: [memberId] });
      syncGroupData(response.data.data);
    } catch (error) {
      notify(error.message || "Group membership could not be updated.");
    }
  }

  async function saveGroupProfile(event) {
    event.preventDefault();
    if (!editingGroupName.trim()) {
      notify("Group name cannot be empty.");
      return;
    }
    try {
      const { data } = await api.patch(`/groups/${encodeURIComponent(activeChat)}`, {
        name: editingGroupName.trim(),
        about: editingGroupAbout.trim(),
        avatar: groupAvatar || activeContact.avatar || "",
      });
      syncGroupData(data.data);
      setGroupAvatar("");
      notify("Group profile saved.");
    } catch (error) {
      notify(error.message || "Group profile could not be saved.");
    }
  }

  async function deleteMessage(msgId) {
    const current = activeMessages.find((item) => item.id === msgId);
    if (current?.sender !== "me") {
      notify("You can delete only messages you sent.");
      return;
    }
    if (activeContact?.type === "personal") {
      try {
        await api.delete(`/chat/direct/${encodeURIComponent(activeChat)}/messages/${encodeURIComponent(msgId)}`);
      } catch (error) {
        notify(error.message || "Message could not be deleted.");
        return;
      }
    } else if (activeContact?.type === "group") {
      if (!current._id) {
        notify("This message cannot be deleted until its server record is available.");
        return;
      }
      try {
        await api.delete(`/groups/${encodeURIComponent(activeChat)}/messages/${encodeURIComponent(current._id)}`);
      } catch (error) {
        notify(error.message || "Group message could not be deleted.");
        return;
      }
    }
    setMessages(prev => ({
      ...prev,
      [activeChat]: (prev[activeChat] || []).filter(
        m => m.id !== msgId
      )
    }));
  }

  function updateMessage(msgId, patch) {
    setMessages((prev) => ({
      ...prev,
      [activeChat]: (prev[activeChat] || []).map((item) => item.id === msgId ? { ...item, ...patch } : item),
    }));
  }

  function togglePinnedMessage(msgId) {
    const nextPinnedId = activeContact?.pinnedMessageId === msgId ? "" : msgId;
    setMessages((previous) => ({
      ...previous,
      [activeChat]: (previous[activeChat] || []).map((item) => ({
        ...item,
        pinned: item.id === nextPinnedId,
      })),
    }));
    setContacts((previous) => previous.map((contact) => (
      contact.id === activeChat ? { ...contact, pinnedMessageId: nextPinnedId } : contact
    )));
  }

  async function copyMessage(msg) {
    const text = msg.text || msg.fileName || "";
    if (!text) {
      notify("This attachment does not have copyable text.");
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
    } catch (error) {
      notify(error.message || "Could not copy this message.");
    }
  }

  function togglePin(contactId) {
    setContacts((prev) => prev.map((contact) => (
      contact.id === contactId ? { ...contact, pinned: !contact.pinned } : contact
    )));
    setShowChatOptions(false);
  }

  function toggleArchive(contactId) {
    const contact = contacts.find((item) => item.id === contactId);
    setContacts((prev) => prev.map((contact) => (
      contact.id === contactId ? { ...contact, archived: !contact.archived } : contact
    )));
    setShowChatOptions(false);
    setMobileChatOpen(false);
    if (contact && !contact.archived) setActiveChat(null);
  }

  function toggleFavorite(contactId) {
    setContacts((previous) => previous.map((contact) => (
      contact.id === contactId ? { ...contact, favorite: !contact.favorite } : contact
    )));
    setShowChatOptions(false);
  }

  function toggleBlocked(contactId) {
    const normalizedId = String(contactId);
    const next = blockedUserIds.includes(normalizedId)
      ? blockedUserIds.filter((id) => id !== normalizedId)
      : [...blockedUserIds, normalizedId];
    setBlockedUserIds(next);
    window.dispatchEvent(new Event("likeup-block-change"));
    setShowChatOptions(false);
    setShowBlockUser(false);
  }

  async function clearActiveChat() {
    if (!activeChat || !await confirmAction("Clear all messages in this chat? This cannot be undone.", {
      title: "Clear chat",
      confirmLabel: "Clear messages",
      destructive: true,
    })) return;
    try {
      if (activeContact?.type === "personal") {
        await api.delete(`/chat/direct/${encodeURIComponent(activeChat)}/messages`);
      }
    } catch (error) {
      notify(error.message || "Chat could not be cleared.");
      return;
    }
    setMessages((previous) => ({ ...previous, [activeChat]: [] }));
    setContacts((previous) => previous.map((contact) => (
      contact.id === activeChat ? { ...contact, pinnedMessageId: "", unreadCount: 0 } : contact
    )));
    setShowChatOptions(false);
  }

  function reportActiveUser(event) {
    event.preventDefault();
    if (!activeContact || activeContact.type === "group") return;
    try {
      const key = `likeup_chat_reports_${user.id}`;
      const reports = JSON.parse(localStorage.getItem(key) || "[]");
      if (!Array.isArray(reports)) throw new Error("Saved report data is invalid.");
      localStorage.setItem(key, JSON.stringify([
        ...reports,
        { userId: String(activeContact.id), reason: reportUserReason, reportedAt: Date.now() },
      ]));
      setReportUserStatus("Report saved in this browser demo; it was not sent to a moderation team.");
    } catch (error) {
      setReportUserStatus(error.message || "Could not save your report.");
    }
  }

  function setChatWallpaper(value) {
    setContacts((prev) => prev.map((contact) => (
      contact.id === activeChat ? { ...contact, wallpaper: value } : contact
    )));
    setShowChatOptions(false);
  }

  function sendSticker(text, kind = "sticker") {
    addMessage({
      id: createMessageId(),
      sender: "me",
      text,
      kind,
      time: timeNow(),
      reactions: [],
    });
    setShowStickers(false);
  }

  async function toggleVoiceRecording() {
    if (recording) {
      recorderRef.current?.stop();
      setRecording(false);
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      notify("Voice recording is not supported in this browser.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      recordingStreamRef.current = stream;
      recordingChunksRef.current = [];
      const recorder = new MediaRecorder(stream);
      recorderRef.current = recorder;
      recorder.ondataavailable = (event) => {
        if (event.data.size) recordingChunksRef.current.push(event.data);
      };
      recorder.onstop = () => {
        const blob = new Blob(recordingChunksRef.current, { type: recorder.mimeType || "audio/webm" });
        const duration = recordingSecondsRef.current;
        const voiceFile = new File([blob], `voice-message-${Date.now()}.webm`, { type: blob.type || "audio/webm" });
        setAttachmentProgress("Uploading voice message…");
        void sendUploadedAttachment(voiceFile, { forcedType: "voice", duration })
          .catch((error) => notify(error.message || "Voice message could not be sent."))
          .finally(() => setAttachmentProgress(""));
        recordingStreamRef.current?.getTracks().forEach((track) => track.stop());
        recordingStreamRef.current = null;
        recordingSecondsRef.current = 0;
        setRecordingSeconds(0);
      };
      recorder.start();
      setRecording(true);
      recordingSecondsRef.current = 0;
      setRecordingSeconds(0);
    } catch (error) {
      notify(error.message || "Microphone permission was denied.");
    }
  }

  function cancelVoiceRecording() {
    if (recorderRef.current?.state === "recording") {
      recorderRef.current.onstop = null;
      recorderRef.current.stop();
    }
    recordingStreamRef.current?.getTracks().forEach((track) => track.stop());
    recordingStreamRef.current = null;
    recordingSecondsRef.current = 0;
    setRecordingSeconds(0);
    setRecording(false);
  }

  function reactToMessage(msgId, emoji = "❤️") {
    setMessages(prev => ({
      ...prev,
      [activeChat]: (prev[activeChat] || []).map(m =>
        m.id === msgId
          ? {
              ...m,
              reactions: m.reactions?.includes(emoji)
                ? m.reactions.filter(x => x !== emoji)
                : [...(m.reactions || []), emoji]
            }
          : m
      )
    }));
  }

  function finishCall(message = "Call ended.") {
    peerConnectionRef.current?.close();
    peerConnectionRef.current = null;
    pendingIceCandidatesRef.current = [];
    if (streamRef.current) streamRef.current.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (remoteStreamRef.current) remoteStreamRef.current.getTracks().forEach((track) => track.stop());
    remoteStreamRef.current = null;
    setRemoteStream(null);
    if (localVideoRef.current) localVideoRef.current.srcObject = null;
    if (remoteVideoRef.current) remoteVideoRef.current.srcObject = null;
    if (remoteAudioRef.current) remoteAudioRef.current.srcObject = null;
    callRef.current = callRef.current ? { ...callRef.current, status: "ended" } : null;
    setCall((previous) => previous ? { ...previous, status: "ended" } : null);
    setCallError(message);
    if (callCloseTimerRef.current) window.clearTimeout(callCloseTimerRef.current);
    callCloseTimerRef.current = window.setTimeout(() => {
      setCall(null);
      callRef.current = null;
      setCallError("");
      setCallSeconds(0);
      callCloseTimerRef.current = null;
    }, 2200);
  }

  async function startCall(type) {
    if (callRef.current) return;
    if (!activeContact || activeContact.type !== "personal") {
      notify("Choose a person to call first.");
      return;
    }
    if (!isConnected) {
      notify("Call signaling is offline. Reconnect and try again.");
      return;
    }
    const outgoingCall = { type, status: "requesting", direction: "outgoing", contact: activeContact };
    callRef.current = outgoingCall;
    setCall(outgoingCall);
    setCallError("");
    setMuted(false);
    setCameraOff(false);
    setCallSeconds(0);
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error("Camera and microphone access requires localhost or HTTPS.");
      streamRef.current = await navigator.mediaDevices.getUserMedia({ audio: true, video: type === "video" });
      setCall((previous) => previous && ({ ...previous, status: "calling" }));
      emit("call:initiate", { recipientId: activeContact.id, type });
    } catch (error) {
      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
      callRef.current = null;
      finishCall(error.name === "NotAllowedError"
        ? "Please allow camera and microphone permission in your browser."
        : error.message || "Could not access the selected device.");
    }
  }

  async function acceptCall() {
    const current = callRef.current;
    if (!current?.callId || current.status !== "incoming" || !isConnected) return;
    callRef.current = { ...current, status: "requesting" };
    setCall((previous) => previous && ({ ...previous, status: "requesting" }));
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error("Camera and microphone access requires localhost or HTTPS.");
      streamRef.current = await navigator.mediaDevices.getUserMedia({ audio: true, video: current.type === "video" });
      setMuted(false);
      setCameraOff(false);
      setCall((previous) => previous && ({ ...previous, status: "connecting" }));
      emit("call:accept", { callId: current.callId });
    } catch (error) {
      callRef.current = { ...current, status: "incoming" };
      setCall((previous) => previous && ({ ...previous, status: "incoming" }));
      setCallError(error.name === "NotAllowedError"
        ? "Please allow camera and microphone permission to answer."
        : error.message || "Could not access the selected device.");
    }
  }

  function rejectCall() {
    const current = callRef.current;
    if (current?.callId) emit("call:reject", { callId: current.callId });
    finishCall("Call declined.");
  }

  function endCall() {
    const current = callRef.current;
    if (!current || current.status === "ended") {
      setCall(null);
      callRef.current = null;
      setCallError("");
      setCallSeconds(0);
      return;
    }
    if (current?.callId) {
      if (current.direction === "incoming" && current.status === "incoming") emit("call:reject", { callId: current.callId });
      else if (["connected", "connecting", "reconnecting"].includes(current.status)) emit("call:end", { callId: current.callId });
      else emit(current.direction === "incoming" ? "call:reject" : "call:cancel", { callId: current.callId });
    }
    finishCall("Call ended.");
  }

  function toggleMute() {
    const next = !muted;

    streamRef.current?.getAudioTracks().forEach(track => {
      track.enabled = !next;
    });

    setMuted(next);
  }

  function toggleCamera() {
    const next = !cameraOff;

    streamRef.current?.getVideoTracks().forEach(track => {
      track.enabled = !next;
    });

    setCameraOff(next);
  }

  function forwardTo(chatId) {
    if (!forwardMessage) return;

    addMessage({
      id: createMessageId(),
      sender: "me",
      text: forwardMessage.text ||
        `Forwarded: ${forwardMessage.fileName || "attachment"}`,
      fileUrl: forwardMessage.fileUrl,
      fileName: forwardMessage.fileName,
      fileType: forwardMessage.fileType,
      time: timeNow(),
      reactions: [],
    }, chatId);

    setForwardMessage(null);
  }

  function renderMessageMedia(msg) {
    if (!msg.fileUrl) return null;

    if (msg.fileType?.startsWith("audio/")) {
      return (
        <div className="lu-audio-message">
          <Mic size={17}/>
          <audio src={msg.fileUrl} controls preload="metadata"/>
          {msg.duration > 0 && <small>{String(Math.floor(msg.duration / 60)).padStart(2, "0")}:{String(msg.duration % 60).padStart(2, "0")}</small>}
        </div>
      );
    }

    if (msg.fileType?.startsWith("image/")) {
      return (
        <img
          className="lu-message-image"
          src={msg.fileUrl}
          alt={msg.fileName}
        />
      );
    }

    if (msg.fileType?.startsWith("video/")) {
      return (
        <video
          className="lu-message-video"
          src={msg.fileUrl}
          controls
          playsInline
        />
      );
    }

    return (
      <a
        className="lu-file-card"
        href={msg.fileUrl}
        download={msg.fileName}
      >
        <FileText size={24}/>
        <span>
          <b>{msg.fileName}</b>
          <small>{msg.fileSize || "Attachment"} · Download</small>
        </span>
        <Download size={18}/>
      </a>
    );
  }

  return (
    <div className="lu-chat-page">

      {/* PAGE HEADER */}
      <header className="lu-chat-heading">
        <div>
          <span className="lu-eyebrow">STAY CONNECTED</span>
          <h1>Messages <span>💬</span></h1>
          <p>Connect with your friends and community.</p>
        </div>

        <button
          className="lu-primary-btn"
          onClick={openGroupComposer}
        >
          <Users size={18}/>
          Create Group
        </button>
        <button
          className="lu-icon-btn"
          onClick={() => { setListMode("users"); setSearch(""); setMobileChatOpen(false); }}
          title="Start a new chat"
          aria-label="Start a new chat"
        >
          <Plus size={19}/>
          <span>New Chat</span>
        </button>
      </header>
      {chatStorageError && <p className="lu-list-error lu-storage-warning" role="alert">{chatStorageError}</p>}

      {/* MAIN CHAT */}
      <div className="lu-chat-layout">

        {/* CONTACTS */}
        <aside className={`lu-chat-list ${mobileChatOpen ? "lu-mobile-hide" : ""}`}>

          <div className="lu-list-heading">
            <h2>{listMode === "archived" ? "Archived" : listMode === "users" ? "All Users" : listMode === "favorites" ? "Favourites" : "Chats"}</h2>
            <div className="lu-list-heading-actions">
              <button
                className={`lu-icon-btn${listMode === "users" ? " active" : ""}`}
                onClick={() => setListMode((mode) => mode === "users" ? "chats" : "users")}
                title="All users"
                aria-label="All users"
              >
                <Users size={18}/>
              </button>
              <button
                className={`lu-icon-btn${listMode === "favorites" ? " active" : ""}`}
                onClick={() => setListMode((mode) => mode === "favorites" ? "chats" : "favorites")}
                title="Favourite contacts"
                aria-label="Favourite contacts"
              >
                <Star size={18}/>
              </button>
              <button
                className={`lu-icon-btn${listMode === "archived" ? " active" : ""}`}
                onClick={() => setListMode((mode) => mode === "archived" ? "chats" : "archived")}
                title={listMode === "archived" ? "Show active chats" : "Show archived chats"}
                aria-label={listMode === "archived" ? "Show active chats" : "Show archived chats"}
              >
                <Archive size={18}/>
              </button>
              <button
                className="lu-icon-btn"
                onClick={openGroupComposer}
                title="Create Group"
                aria-label="Create group"
              >
                <Plus/>
              </button>
            </div>
          </div>

          <div className="lu-search-box">
            <Search size={18}/>
            <input
              type="text"
              placeholder={listMode === "users" ? "Search users..." : "Search chats or messages..."}
              value={search}
              onChange={e => setSearch(e.target.value)}
            />
          </div>

          <div className="lu-contact-list">
            {listMode !== "users" && chatListError && (
              <p className="lu-list-error" role="alert">{chatListError}</p>
            )}
            {listMode === "users" && registeredContactsError && (
              <p className="lu-list-error" role="alert">{registeredContactsError}</p>
            )}
            {listMode === "users" && registeredContactsLoading && (
              <p className="lu-empty-text" role="status">Searching registered users…</p>
            )}
            {filteredContacts.map(contact => (
              <button
                key={contact.id}
                className={`lu-contact-item ${activeChat === contact.id ? "active" : ""}`}
                onClick={() => listMode === "users" ? startNewChat(contact) : openChat(contact.id)}
              >
                <div className="lu-contact-avatar">
                  <Avatar contact={contact}/>
                  {contact.type !== "group" && (
                    <span className={`lu-online-dot${contact.online ? "" : " offline"}`}/>
                  )}
                </div>

                <div className="lu-contact-details">
                  <strong>{contact.name}{contact.pinned && <Pin size={12} className="lu-contact-pin"/>}{contact.favorite && <Star size={12} className="lu-contact-pin"/>}</strong>
                  <small>
                    {contact.username ? `@${contact.username} · ` : ""}{contactPresence(contact, privacySettings)}
                  </small>
                  {(messages[contact.id] || []).length > 0 && (
                    <>
                      <em>{(messages[contact.id] || []).at(-1)?.text || (messages[contact.id] || []).at(-1)?.fileName || "Attachment"}</em>
                      <time>{(messages[contact.id] || []).at(-1)?.time || ""}</time>
                    </>
                  )}
                </div>
                {(Number(contact.unreadCount) > 0 || (listMode === "users" && !messages[contact.id]?.length)) && (
                  <span className={Number(contact.unreadCount) > 0 ? "lu-unread-count" : "lu-new-chat-badge"}>
                    {Number(contact.unreadCount) > 0 ? contact.unreadCount : "New"}
                  </span>
                )}
              </button>
            ))}

            {filteredContacts.length === 0 && !(listMode === "users" && registeredContactsLoading) && (
              <p className="lu-empty-text">{listMode === "users" ? "No users found." : listMode === "favorites" ? "No favourite chats yet." : "No chats found."}</p>
            )}
          </div>
        </aside>

        {/* CONVERSATION */}
        <section className={`lu-conversation ${mobileChatOpen ? "lu-mobile-show" : ""}`}>

          {activeContact ? (
            <>
              {/* CHAT HEADER */}
              <div className="lu-conversation-header">

                <div className="lu-user-header">
                  <button
                    className="lu-back-btn"
                    onClick={() => setMobileChatOpen(false)}
                  >
                    <ArrowLeft/>
                  </button>

                  <button
                    className="lu-profile-open"
                    onClick={() => setShowProfile(true)}
                  >
                    <div className="lu-header-avatar">
                      <Avatar contact={activeContact}/>
                      {activeContact.type !== "group" && (
                        <span className={`lu-online-dot${activeContact.online ? "" : " offline"}`}/>
                      )}
                    </div>

                    <div>
                      <strong>{activeContact.name}</strong>
                      <small>
                        {typing ? "You are typing…" : contactPresence(activeContact, privacySettings)}
                      </small>
                    </div>
                  </button>
                </div>

                <div className="lu-header-actions">
                  <button
                    title="Search messages"
                    aria-label="Search messages"
                    onClick={() => setShowMessageSearch((shown) => !shown)}
                  >
                    <Search/>
                  </button>
                  <button
                    title="Audio Call"
                    onClick={() => startCall("audio")}
                  >
                    <Phone/>
                  </button>

                  <button
                    title="Video Call"
                    onClick={() => startCall("video")}
                  >
                    <Video/>
                  </button>

                  <button
                    title="Profile"
                    onClick={() => setShowProfile(true)}
                  >
                    <Info/>
                  </button>
                  <button
                    title="Chat options"
                    aria-label="Chat options"
                    aria-expanded={showChatOptions}
                    onClick={() => setShowChatOptions((shown) => !shown)}
                  >
                    <MoreVertical/>
                  </button>
                </div>
              </div>

              {showMessageSearch && (
                <div className="lu-message-search">
                  <Search size={17}/>
                  <input
                    type="search"
                    value={messageSearch}
                    onChange={(event) => setMessageSearch(event.target.value)}
                    placeholder="Search in this conversation"
                    autoFocus
                  />
                  <span>{visibleMessages.length} found</span>
                  <button type="button" onClick={() => { setMessageSearch(""); setShowMessageSearch(false); }} aria-label="Close message search"><X size={16}/></button>
                </div>
              )}

              {showChatOptions && (
                <div className="lu-chat-options">
                  <button type="button" onClick={() => togglePin(activeChat)}>
                    <Pin size={16}/> {activeContact.pinned ? "Unpin chat" : "Pin chat"}
                  </button>
                  {activeContact.type === "personal" && (
                    <button type="button" onClick={() => toggleFavorite(activeChat)}>
                      <Star size={16}/> {activeContact.favorite ? "Remove favourite" : "Add to favourites"}
                    </button>
                  )}
                  <button type="button" onClick={() => toggleArchive(activeChat)}>
                    <Archive size={16}/> {activeContact.archived ? "Unarchive chat" : "Archive chat"}
                  </button>
                  {activeContact.type === "personal" && (
                    <button type="button" onClick={() => {
                      if (blockedUserIds.includes(String(activeChat))) toggleBlocked(activeChat);
                      else {
                        setShowBlockUser(true);
                        setShowChatOptions(false);
                      }
                    }}>
                      <Shield size={16}/> {blockedUserIds.includes(String(activeChat)) ? "Unblock user" : "Block user"}
                    </button>
                  )}
                  {activeContact.type === "personal" && (
                    <button type="button" onClick={() => { setReportUserStatus(""); setShowReportUser(true); setShowChatOptions(false); }}>
                      <Flag size={16}/> Report user
                    </button>
                  )}
                  <button type="button" onClick={() => { setShowPrivacy(true); setShowChatOptions(false); }}>
                    <Shield size={16}/> Chat privacy
                  </button>
                  <button type="button" onClick={clearActiveChat}>
                    <Trash2 size={16}/> Clear chat
                  </button>
                  <label>
                    <Palette size={16}/> Wallpaper
                    <select
                      value={activeContact.wallpaper || ""}
                      onChange={(event) => setChatWallpaper(event.target.value)}
                    >
                      {wallpaperOptions.map((option) => (
                        <option key={option.name} value={option.value}>{option.name}</option>
                      ))}
                    </select>
                  </label>
                </div>
              )}

              {/* GROUP MEMBERS */}
              {activeContact.type === "group" && (
                <div className="lu-group-info">
                  <Users size={16}/>
                  {activeContact.members.join(", ")}
                  <span>{activeUserIsGroupAdmin ? "Admin: You" : "Group chat"}</span>
                  <button onClick={() => {
                    setEditingGroupName(activeContact.name);
                    setEditingGroupAbout(activeContact.about || "");
                    setGroupAvatar("");
                    setShowGroupSettings(true);
                  }}>
                    <Settings size={16}/>
                  </button>
                </div>
              )}

              {/* MESSAGES */}
              {chatBlocked && (
                <div className="lu-blocked-banner" role="status">
                  This user is blocked. Messages and attachments are disabled.
                  <button type="button" onClick={() => toggleBlocked(activeContact.id)}>Unblock</button>
                </div>
              )}
              <div
                className="lu-messages-area"
                style={activeContact.wallpaper ? { backgroundColor: activeContact.wallpaper } : undefined}
              >
                {pinnedMessage && (
                  <button type="button" className="lu-pinned-message-banner" onClick={() => {
                    setShowMessageSearch(true);
                    setMessageSearch(pinnedMessage.text || pinnedMessage.fileName || "");
                  }}>
                    <Pin size={14}/>
                    <span><strong>Pinned message</strong>{pinnedMessage.text || pinnedMessage.fileName || "Attachment"}</span>
                  </button>
                )}
                {visibleMessages.map((msg, messageIndex) => {
                  const previousMessage = visibleMessages[messageIndex - 1];
                  const currentDay = msg.createdAt
                    ? new Date(msg.createdAt).toDateString()
                    : "Today";
                  const previousDay = previousMessage
                    ? previousMessage.createdAt
                      ? new Date(previousMessage.createdAt).toDateString()
                      : "Today"
                    : "";
                  return (
                  <div key={msg.id} className="lu-message-with-date">
                    {currentDay !== previousDay && (
                      <div className="lu-date-divider"><span>{messageDateLabel(msg.createdAt)}</span></div>
                    )}
                  <div
                    className={`lu-message-row ${
                      msg.sender === "me"
                        ? "lu-own-message"
                        : msg.sender === "system"
                          ? "lu-system-message"
                          : ""
                    }`}
                  >
                    {msg.sender === "other" && (
                      <Avatar contact={activeContact}/>
                    )}

                    <div className="lu-message-content">

                      {msg.sender === "system" ? (
                        <div className="lu-system-bubble">
                          {msg.text}
                        </div>
                      ) : (
                        <div className="lu-message-bubble">

                          {msg.deleted ? <p className="lu-deleted-message">Message deleted</p> : msg.replyTo && (
                            <div className="lu-reply-preview">
                              <small>
                                {msg.replyTo.sender === "me" ? "You" : activeContact.name}
                              </small>
                              <p>{msg.replyTo.text}</p>
                            </div>
                          )}

                          {!msg.deleted && renderMessageMedia(msg)}

                          {editingMessage?.id === msg.id ? (
                            <form
                              className="lu-edit-message-form"
                              onSubmit={(event) => {
                                event.preventDefault();
                                if (!editText.trim()) return;
                                updateMessage(msg.id, { text: editText.trim(), edited: true, editedAt: timeNow() });
                                setEditingMessage(null);
                                setEditText("");
                              }}
                            >
                              <input value={editText} onChange={(event) => setEditText(event.target.value)} autoFocus/>
                              <button type="submit" disabled={!editText.trim()}>Save</button>
                              <button type="button" onClick={() => { setEditingMessage(null); setEditText(""); }}>Cancel</button>
                            </form>
                          ) : msg.deleted ? null : msg.text && (
                            <p className={msg.kind === "sticker" ? "lu-sticker-message" : msg.kind === "gif" ? "lu-gif-message" : ""}>
                              {msg.text}
                            </p>
                          )}

                          <div className="lu-message-footer">
                            <small>{msg.pinned ? "Pinned · " : ""}{msg.edited ? "Edited · " : ""}{msg.time}</small>

                            {msg.sender === "me" && (
                              <span className={`lu-message-status ${msg.deliveryStatus || "sent"}`}>
                                {(msg.deliveryStatus || "sent") === "sent" ? <Check size={15}/> : <CheckCheck size={15}/>}
                                <span>{msg.deliveryStatus || "Sent"}</span>
                              </span>
                            )}
                          </div>

                          {msg.reactions?.length > 0 && (
                            <div className="lu-reactions">
                              {msg.reactions.map((emoji, index) => (
                                <span key={index}>{emoji}</span>
                              ))}
                            </div>
                          )}

                          <div className="lu-message-actions">
                            <button
                              title="Reply"
                              onClick={() => setReplyTo(msg)}
                            >
                              <Reply size={15}/>
                            </button>

                            <button
                              title="React"
                              onClick={() => setReactingTo(reactingTo === msg.id ? null : msg.id)}
                            >
                              <Heart size={15}/>
                            </button>

                            <button
                              title="Forward"
                              onClick={() => setForwardMessage(msg)}
                            >
                              <Forward size={15}/>
                            </button>

                            <button
                              title={msg.pinned ? "Unpin message" : "Pin message"}
                              onClick={() => togglePinnedMessage(msg.id)}
                            >
                              <Pin size={15}/>
                            </button>
                            <button title="Copy message" onClick={() => copyMessage(msg)}>
                              <Copy size={15}/>
                            </button>

                            {msg.sender === "me" && (
                              <>
                              {msg.text && (
                                <button
                                  title="Edit"
                                  onClick={() => { setEditingMessage(msg); setEditText(msg.text); setMessage(""); }}
                                >
                                  <Pencil size={15}/>
                                </button>
                              )}
                              <button
                                title="Delete"
                                onClick={() => deleteMessage(msg.id)}
                              >
                                <Trash2 size={15}/>
                              </button>
                              </>
                            )}
                          </div>
                          {reactingTo === msg.id && (
                            <div className="lu-message-reaction-picker">
                              {["❤️", "😂", "👍", "😮", "😢", "🔥"].map((emoji) => (
                                <button key={emoji} type="button" onClick={() => { reactToMessage(msg.id, emoji); setReactingTo(null); }}>
                                  {emoji}
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                  </div>
                )})}
                {visibleMessages.length === 0 && (
                  <p className="lu-empty-text">{messageSearch ? "No messages match your search." : "No messages yet. Send the first message."}</p>
                )}

                {typing && (
                  <div className="lu-typing">
                    <span/>
                    <span/>
                    <span/>
                  </div>
                )}

                <div ref={messageEndRef}/>
              </div>

              {/* REPLY PREVIEW */}
              {replyTo && (
                <div className="lu-reply-bar">
                  <div>
                    <strong>Replying to message</strong>
                    <p>{replyTo.text || replyTo.fileName}</p>
                  </div>
                  <button onClick={() => setReplyTo(null)}>
                    <X size={18}/>
                  </button>
                </div>
              )}

              {/* EMOJI PICKER */}
              {showEmoji && (
                <div className="lu-emoji-picker">
                  {emojiList.map((emoji, index) => (
                    <button
                      key={index}
                      type="button"
                      onClick={() => setMessage(prev => prev + emoji)}
                    >
                      {emoji}
                    </button>
                  ))}
                </div>
              )}

              {showStickers && (
                <div className="lu-sticker-panel">
                  <div className="lu-sticker-panel-heading">
                    <strong><Sticker size={16}/> Stickers & GIFs</strong>
                    <button type="button" onClick={() => setShowStickers(false)} aria-label="Close stickers"><X size={16}/></button>
                  </div>
                  <p>Stickers</p>
                  <div className="lu-sticker-grid">
                    {stickerList.map((sticker) => (
                      <button key={sticker} type="button" onClick={() => sendSticker(sticker, "sticker")}>{sticker}</button>
                    ))}
                  </div>
                  <p>GIF reactions</p>
                  <div className="lu-gif-grid">
                    {gifList.map((gif) => (
                      <button key={gif} type="button" onClick={() => sendSticker(`GIF · ${gif}`, "gif")}>
                        <span>{gif.split(" ")[0]}</span>{gif.slice(gif.indexOf(" ") + 1)}
                      </button>
                    ))}
                  </div>
                  <small>Demo stickers and GIF reactions</small>
                </div>
              )}

              {/* ATTACHMENT MENU */}
              {showAttach && (
                <div className="lu-attachment-menu">
                  <button type="button" onClick={() => fileInputRef.current?.click()}>
                    <ImagePlus size={19}/> Photos & Videos
                  </button>
                  <button type="button" onClick={() => fileInputRef.current?.click()}>
                    <FileText size={19}/> Documents
                  </button>
                  <input
                    ref={fileInputRef}
                    type="file"
                    hidden
                    accept="image/*,video/*,audio/*,.pdf,.txt,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.csv,.zip"
                    multiple
                    onChange={handleAttachment}
                  />
                </div>
              )}

              {pendingAttachments.length > 0 && (
                <section className="lu-pending-attachments" aria-label="Attachments ready to send">
                  <div className="lu-pending-attachments-heading">
                    <strong>{pendingAttachments.length} file{pendingAttachments.length === 1 ? "" : "s"} ready</strong>
                      <button type="button" className="lu-pending-cancel" onClick={clearPendingAttachments} disabled={Boolean(attachmentProgress)}>
                      Clear
                    </button>
                  </div>
                  <div className="lu-pending-attachment-list">
                    {pendingAttachments.map(({ id, file, previewUrl }) => {
                      return (
                        <div className="lu-pending-attachment" key={id}>
                          {file.type.startsWith("image/")
                            ? <img src={previewUrl} alt="" />
                            : file.type.startsWith("video/")
                              ? <video src={previewUrl} muted playsInline />
                              : <FileText size={20} />}
                          <span><strong>{file.name}</strong><small>{(file.size / (1024 * 1024)).toFixed(1)} MB</small></span>
                          <button type="button" onClick={() => removePendingAttachment(id)} disabled={Boolean(attachmentProgress)} aria-label={`Remove ${file.name}`}><X size={16} /></button>
                        </div>
                      );
                    })}
                  </div>
                  <button type="button" className="lu-primary-btn lu-upload-pending" onClick={uploadPendingAttachments} disabled={Boolean(attachmentProgress) || chatBlocked}>
                    <Send size={16} /> Send files
                  </button>
                </section>
              )}

              {recording && (
                <div className="lu-recording-bar" role="status">
                  <span className="lu-recording-dot"/>
                  Recording voice message
                  <time>{String(Math.floor(recordingSeconds / 60)).padStart(2, "0")}:{String(recordingSeconds % 60).padStart(2, "0")}</time>
                  <button type="button" className="lu-record-cancel" onClick={cancelVoiceRecording} aria-label="Cancel voice recording">
                    <X size={15}/> Cancel
                  </button>
                  <button type="button" onClick={toggleVoiceRecording}><Square size={15}/> Send</button>
                </div>
              )}

              {attachmentProgress && (
                <div className="lu-recording-bar" role="status" aria-live="polite">
                  {attachmentProgress}
                  <button type="button" className="lu-record-cancel" onClick={cancelAttachmentUpload}><X size={15} /> Cancel upload</button>
                </div>
              )}

              {/* MESSAGE INPUT */}
              <form className="lu-message-input" onSubmit={sendMessage}>

                <button
                  type="button"
                  title="Emoji"
                  onClick={() => {
                    setShowEmoji(prev => !prev);
                    setShowAttach(false);
                  }}
                >
                  <Smile/>
                </button>

                <button
                  type="button"
                  title="Attach file"
                  disabled={chatBlocked || Boolean(attachmentProgress)}
                  onClick={() => {
                    setShowAttach(prev => !prev);
                    setShowEmoji(false);
                  }}
                >
                  <Paperclip/>
                </button>

                <button
                  type="button"
                  title="GIFs and stickers"
                  onClick={() => {
                    setShowStickers((shown) => !shown);
                    setShowEmoji(false);
                    setShowAttach(false);
                  }}
                  aria-label="Open GIF and sticker panel"
                >
                  <Sticker/>
                </button>

                <input
                  type="text"
                  placeholder={editingMessage ? "Edit the message above…" : "Type a message..."}
                  value={message}
                  onChange={(event) => {
                    setMessage(event.target.value);
                    const hasText = Boolean(event.target.value.trim());
                    setTyping(hasText);
                    const isGroup = activeContact?.type === "group";
                    if (hasText) startTyping(activeChat, isGroup);
                    else stopTyping(activeChat, isGroup);
                  }}
                  disabled={Boolean(editingMessage) || chatBlocked}
                />

                <button
                  type="button"
                  className={recording ? "lu-record-btn recording" : "lu-record-btn"}
                  title={recording ? "Stop and send recording" : "Record voice message"}
                  onClick={toggleVoiceRecording}
                  aria-label={recording ? "Stop and send recording" : "Record voice message"}
                  disabled={chatBlocked || Boolean(attachmentProgress)}
                >
                  {recording ? <Square size={17}/> : <Mic size={19}/>}
                </button>

                <button
                  type="submit"
                  className="lu-send-btn"
                  disabled={!message.trim() || chatBlocked}
                >
                  <Send size={19}/>
                </button>
              </form>
            </>
          ) : (
            <div className="lu-welcome">
              <div className="lu-welcome-icon">
                <Send size={35}/>
              </div>
              <h2>Welcome to Likeup Chat</h2>
              <p>Select a contact to start chatting.</p>
            </div>
          )}
        </section>
      </div>

      {/* CREATE GROUP MODAL */}
      {showGroupModal && (
        <div className="lu-modal-overlay">
          <div className="lu-modal">

            <div className="lu-modal-header">
              <div>
                <h2>Create New Group</h2>
                <p>Add friends to your community.</p>
              </div>
              <button onClick={() => setShowGroupModal(false)}>
                <X/>
              </button>
            </div>

            <form onSubmit={createGroup}>
              <label>Group Name</label>
              <input
                className="lu-group-input"
                placeholder="Enter group name..."
                value={groupName}
                onChange={e => setGroupName(e.target.value)}
                required
              />
              <label>Group Photo</label>
              <input type="file" accept="image/*" onChange={handleGroupAvatar}/>
              {groupAvatar && <Avatar contact={{ name: groupName || "Group", avatar: groupAvatar }}/>}
              <label>Group Description</label>
              <input
                className="lu-group-input"
                placeholder="Add a group description..."
                value={groupAbout}
                onChange={(event) => setGroupAbout(event.target.value)}
                maxLength={160}
              />

              <h3>Select Members</h3>
              <div className="lu-search-box lu-group-search">
                <Search size={16}/>
                <input
                  type="search"
                  placeholder="Search people"
                  value={groupSearch}
                  onChange={(event) => setGroupSearch(event.target.value)}
                />
              </div>

              <div className="lu-member-list">
                {contacts
                  .filter(c => c.type === "personal" && String(c.id) !== String(user.id))
                  .filter((contact) => `${contact.name} ${contact.username || ""}`.toLowerCase().includes(groupSearch.toLowerCase()))
                  .map(contact => (
                    <label className="lu-member-item" key={contact.id}>
                      <Avatar contact={contact}/>
                      <span>{contact.name}{contact.username ? <small>@{contact.username}</small> : null}</span>
                      <input
                        type="checkbox"
                        checked={selectedMembers.includes(contact.id)}
                        onChange={() => toggleMember(contact.id)}
                      />
                    </label>
                  ))}
              </div>

              <p className="lu-selected-count">
                Selected: {selectedMembers.length} members + you
              </p>

              <button className="lu-primary-btn lu-full-btn" type="submit">
                <Users size={18}/>
                Create Group
              </button>
            </form>
          </div>
        </div>
      )}

      {/* PROFILE MODAL */}
      {showProfile && activeContact && (
        <div className="lu-modal-overlay">
          <div className="lu-profile-modal">
            <button
              className="lu-modal-close"
              onClick={() => setShowProfile(false)}
            >
              <X/>
            </button>

            <Avatar contact={activeContact} large/>

            <h2>{activeContact.name}</h2>
            {activeContact.username && <p>@{activeContact.username}</p>}
            <p>
              {activeContact.type === "group"
                ? `${activeContact.members.length} members`
                : contactPresence(activeContact, privacySettings)}
            </p>

            <div className="lu-profile-about">
              {activeContact.about || "Likeup community member"}
            </div>

            {activeContact.type === "group" && (
              <div className="lu-profile-members">
                <h3>Group Members</h3>
                {activeContact.members.map((member, index) => (
                  <p key={index}>
                    <Users size={15}/> {member}
                  </p>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* GROUP SETTINGS */}
      {showGroupSettings && activeContact?.type === "group" && (
        <div className="lu-modal-overlay">
          <div className="lu-modal">
            <div className="lu-modal-header">
              <div>
                <h2>Group Profile & Members</h2>
                <p>{activeUserIsGroupAdmin ? "You are a group admin." : "Group member settings"}</p>
              </div>
              <button onClick={() => setShowGroupSettings(false)}>
                <X/>
              </button>
            </div>

            <form onSubmit={saveGroupProfile} className="lu-group-profile-form">
              <label>Group Photo</label>
              <div className="lu-group-avatar-editor">
                <Avatar contact={{ ...activeContact, avatar: groupAvatar || activeContact.avatar }} large/>
                {activeUserIsGroupAdmin && (
                  <input type="file" accept="image/*" onChange={handleGroupAvatar}/>
                )}
              </div>
              <label>Group Name</label>
              <input
                className="lu-group-input"
                value={editingGroupName}
                onChange={(event) => setEditingGroupName(event.target.value)}
                disabled={!activeUserIsGroupAdmin}
                maxLength={60}
              />
              <label>Group Description</label>
              <textarea
                className="lu-group-input"
                value={editingGroupAbout}
                onChange={(event) => setEditingGroupAbout(event.target.value)}
                disabled={!activeUserIsGroupAdmin}
                maxLength={160}
              />
              <button
                className="lu-primary-btn lu-full-btn"
                type="submit"
                disabled={!activeUserIsGroupAdmin}
              >
                Save Group Profile
              </button>
            </form>

            <p>{activeContact.members.length} members</p>
            <div className="lu-group-admin-badge"><Shield size={15}/> Admin: {activeUserIsGroupAdmin ? "You" : activeContact.adminName || "Group creator"}</div>
            <div className="lu-member-list">
              {activeGroupMemberIds.map((memberId) => {
                const isCurrentUser = String(memberId) === String(user.id);
                const memberContact = contacts.find((contact) => String(contact.id) === String(memberId));
                const memberName = isCurrentUser ? "You" : memberContact?.name || "Likeup User";
                return (
                  <div key={memberId} className="lu-member-item">
                    <Avatar contact={memberContact || { name: memberName }}/>
                    <span>{memberName}{String(memberId) === activeContact.adminId && <small>Admin</small>}</span>
                    {!isCurrentUser && activeUserIsGroupAdmin && (
                      <button type="button" className="lu-remove-member" onClick={() => toggleGroupMember(memberId)}>
                        Remove
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
            {activeUserIsGroupAdmin && (
              <>
                <h3>Add members</h3>
                <div className="lu-search-box lu-group-search">
                  <Search size={16}/>
                  <input
                    type="search"
                    placeholder="Search people"
                    value={groupSearch}
                    onChange={(event) => setGroupSearch(event.target.value)}
                  />
                </div>
                <div className="lu-member-list">
                  {contacts
                    .filter((contact) => contact.type === "personal"
                      && String(contact.id) !== String(user.id)
                      && !activeGroupMemberIds.map(String).includes(String(contact.id)))
                    .filter((contact) => `${contact.name} ${contact.username || ""}`.toLowerCase().includes(groupSearch.toLowerCase()))
                    .map((contact) => (
                      <button type="button" key={contact.id} className="lu-member-item lu-add-member" onClick={() => toggleGroupMember(contact.id)}>
                        <Avatar contact={contact}/>
                        <span>{contact.name}</span>
                        <UserPlus size={16}/>
                      </button>
                    ))}
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* FORWARD MESSAGE */}
      {forwardMessage && (
        <div className="lu-modal-overlay">
          <div className="lu-modal">
            <div className="lu-modal-header">
              <h2>Forward Message</h2>
              <button onClick={() => setForwardMessage(null)}>
                <X/>
              </button>
            </div>

            <p>Select a chat:</p>

            {contacts
              .filter(c => c.id !== activeChat)
              .map(contact => (
                <button
                  key={contact.id}
                  className="lu-forward-contact"
                  onClick={() => forwardTo(contact.id)}
                >
                  <Avatar contact={contact}/>
                  {contact.name}
                  <Forward size={17}/>
                </button>
              ))}
          </div>
        </div>
      )}

      {showPrivacy && (
        <div className="lu-modal-overlay" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setShowPrivacy(false);
        }}>
          <section className="lu-modal lu-privacy-modal" role="dialog" aria-modal="true" aria-label="Chat privacy settings">
            <div className="lu-modal-header">
              <div>
                <h2>Chat Privacy</h2>
                <p>These preferences are saved in this browser.</p>
              </div>
              <button type="button" onClick={() => setShowPrivacy(false)} aria-label="Close privacy settings"><X/></button>
            </div>
            <label className="lu-privacy-toggle">
              <span><strong>Show online status</strong><small>Display this contact’s online/offline status in the chat UI.</small></span>
              <input
                type="checkbox"
                checked={privacySettings.showOnlineStatus !== false}
                onChange={(event) => setPrivacySettings((current) => ({ ...current, showOnlineStatus: event.target.checked }))}
              />
            </label>
            <label className="lu-privacy-toggle">
              <span><strong>Show last seen</strong><small>Display contact last-active text when they are offline.</small></span>
              <input
                type="checkbox"
                checked={privacySettings.showLastSeen !== false}
                onChange={(event) => setPrivacySettings((current) => ({ ...current, showLastSeen: event.target.checked }))}
              />
            </label>
            <label className="lu-privacy-toggle">
              <span><strong>Read receipts</strong><small>Show the demo “Seen” status for sent messages.</small></span>
              <input
                type="checkbox"
                checked={privacySettings.readReceipts !== false}
                onChange={(event) => setPrivacySettings((current) => ({ ...current, readReceipts: event.target.checked }))}
              />
            </label>
            <button type="button" className="lu-primary-btn lu-full-btn" onClick={() => setShowPrivacy(false)}>Done</button>
            <p className="lu-demo-note">Presence display preferences are local to this browser; this demo has no messaging server or live presence data.</p>
          </section>
        </div>
      )}

      {showReportUser && activeContact?.type === "personal" && (
        <div className="lu-modal-overlay" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setShowReportUser(false);
        }}>
          <section className="lu-modal" role="dialog" aria-modal="true" aria-label="Report user">
            <div className="lu-modal-header">
              <div>
                <h2>Report {activeContact.name}</h2>
                <p>Reports are stored locally in this demo.</p>
              </div>
              <button type="button" onClick={() => setShowReportUser(false)} aria-label="Close report dialog"><X/></button>
            </div>
            {reportUserStatus ? (
              <>
                <p role="status">{reportUserStatus}</p>
                <button type="button" className="lu-primary-btn lu-full-btn" onClick={() => setShowReportUser(false)}>Done</button>
              </>
            ) : (
              <form onSubmit={reportActiveUser}>
                <label htmlFor="chat-report-reason">Reason</label>
                <select id="chat-report-reason" className="lu-group-input" value={reportUserReason} onChange={(event) => setReportUserReason(event.target.value)}>
                  {["Spam", "Harassment", "Impersonation", "Inappropriate content", "Other"].map((reason) => <option key={reason}>{reason}</option>)}
                </select>
                <button type="submit" className="lu-primary-btn lu-full-btn">Submit report</button>
              </form>
            )}
          </section>
        </div>
      )}

      {showBlockUser && activeContact?.type === "personal" && (
        <div className="lu-modal-overlay" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setShowBlockUser(false);
        }}>
          <section className="lu-modal" role="dialog" aria-modal="true" aria-labelledby="chat-block-title">
            <div className="lu-modal-header">
              <div>
                <h2 id="chat-block-title">Block {activeContact.name}?</h2>
                <p>They’ll be hidden from your feed and you won’t be able to send messages in this chat.</p>
              </div>
              <button type="button" onClick={() => setShowBlockUser(false)} aria-label="Close block dialog"><X/></button>
            </div>
            <div className="lu-modal-actions">
              <button type="button" className="lu-secondary-btn" onClick={() => setShowBlockUser(false)}>Cancel</button>
              <button type="button" className="lu-primary-btn" onClick={() => toggleBlocked(activeContact.id)}>Block user</button>
            </div>
          </section>
        </div>
      )}

      {/* AUDIO / VIDEO CALL MODAL */}
      {call && (
        <div className="lu-call-overlay">
          <div className="lu-call-modal">
            <button className="lu-call-close" onClick={endCall} aria-label="Close call">
              <X/>
            </button>

            {(call.type === "audio" || !remoteStream) && <Avatar contact={call.contact || activeContact} large/>}

            <h2>{call.contact?.name || activeContact?.name || "LikeUp user"}</h2>

            <p className="lu-call-status">
              {call.status === "incoming" ? `Incoming ${call.type} call`
                : call.status === "ringing" ? "Ringing…"
                  : call.status === "requesting" ? "Requesting camera and microphone…"
                    : call.status === "calling" ? "Calling…"
                      : call.status === "connecting" ? "Connecting…"
                        : call.status === "reconnecting" ? "Reconnecting…"
                          : call.status === "connected" ? "Connected"
                            : call.status === "ended" ? "Call ended"
                              : "Starting call…"}
            </p>

            <p className="lu-call-timer">
              {String(Math.floor(callSeconds / 60)).padStart(2, "0")}:
              {String(callSeconds % 60).padStart(2, "0")}
            </p>

            {call.type === "video" && (
              <div className="lu-call-stage">
                {remoteStream
                  ? <video ref={remoteVideoRef} className="lu-remote-video" autoPlay playsInline />
                  : <div className="lu-call-waiting"><Avatar contact={call.contact || activeContact} large/><span>Waiting for the other person…</span></div>}
                <video
                  ref={localVideoRef}
                  className="lu-video-preview"
                  autoPlay
                  muted
                  playsInline
                />

                {cameraOff && (
                  <div className="lu-camera-off lu-local-camera-off">
                    <VideoOff size={30}/>
                    Camera Off
                  </div>
                )}
              </div>
            )}
            {call.type === "audio" && <audio ref={remoteAudioRef} autoPlay playsInline />}

            {callError && (
              <p className="lu-call-error">{callError}</p>
            )}

            <div className="lu-call-controls">
              {call.status === "incoming" ? (
                <>
                  <button className="lu-end-call" onClick={rejectCall} title="Reject call" aria-label="Reject call"><PhoneOff/></button>
                  <button className="lu-accept-call" onClick={acceptCall} title="Accept call" aria-label="Accept call"><Phone/></button>
                </>
              ) : call.status !== "ended" && (
                <>
              <button
                onClick={toggleMute}
                title={muted ? "Unmute" : "Mute"}
                className={muted ? "lu-control-active" : ""}
              >
                {muted ? <MicOff/> : <Mic/>}
              </button>

              {call.type === "video" && (
                <button
                  onClick={toggleCamera}
                  title="Toggle Camera"
                  className={cameraOff ? "lu-control-active" : ""}
                >
                  {cameraOff ? <VideoOff/> : <Camera/>}
                </button>
              )}

              <button
                className="lu-end-call"
                onClick={endCall}
                title="End Call"
              >
                <PhoneOff/>
              </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}

    </div>
  );
}

export default Chat;
