import mongoose from "mongoose";

const chatMessageSchema = new mongoose.Schema(
  {
    directKey: { type: String, required: true, index: true },
    sender: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    recipient: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    clientId: { type: String, required: true },
    text: { type: String, default: "", trim: true, maxlength: 4000 },
    type: {
      type: String,
      enum: ["text", "image", "video", "audio", "file", "voice", "system"],
      default: "text",
    },
    attachment: {
      url: { type: String, default: "" },
      name: { type: String, default: "" },
      size: { type: Number, default: 0 },
      mimeType: { type: String, default: "" },
      duration: { type: Number, default: 0 }, // for audio/video/voice in seconds
      width: { type: Number, default: 0 },
      height: { type: Number, default: 0 },
    },
    replyTo: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "ChatMessage",
      default: null,
    },
    readAt: { type: Date, default: null },
    deliveredAt: { type: Date, default: null },
    deletedFor: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
  },
  { timestamps: true }
);

chatMessageSchema.index({ directKey: 1, createdAt: -1 });
chatMessageSchema.index({ directKey: 1, sender: 1, clientId: 1 }, { unique: true });

export default mongoose.models.ChatMessage || mongoose.model("ChatMessage", chatMessageSchema);
