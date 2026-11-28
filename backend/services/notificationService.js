import Notification from "../models/Notification.js";
import { getIO } from "../socket/index.js";

export async function createActivityNotification({ recipient, actor, type, post = null, message = "", sourceKey, requestStatus = null }) {
  if (!recipient || !actor || String(recipient) === String(actor)) return null;
  try {
    const notification = await Notification.create({ recipient, actor, type, post, message: String(message).slice(0, 180), requestStatus, ...(sourceKey ? { sourceKey } : {}) });
    getIO()?.to(`user:${recipient}`).emit("notification:new", { notificationId: String(notification._id), type });
    return notification;
  } catch (error) {
    // Notification persistence must not fail an already completed social action.
    if (error.code === 11000) return null;
    console.error("Activity notification could not be saved:", error.name || "database error");
    return null;
  }
}
