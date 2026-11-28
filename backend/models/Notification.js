import mongoose from "mongoose";

const notificationSchema = new mongoose.Schema({
  recipient: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
  actor: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  type: { type: String, enum: ["like", "comment", "message", "follow", "follow_request"], required: true },
  post: { type: mongoose.Schema.Types.ObjectId, ref: "Post", default: null },
  requestStatus: { type: String, enum: ["pending", "accepted", "rejected", null], default: null },
  sourceKey: { type: String, unique: true, sparse: true, select: false },
  message: { type: String, trim: true, maxlength: 180, default: "" },
  readAt: { type: Date, default: null },
}, { timestamps: true });

notificationSchema.index({ recipient: 1, createdAt: -1 });

export default mongoose.models.Notification || mongoose.model("Notification", notificationSchema);
