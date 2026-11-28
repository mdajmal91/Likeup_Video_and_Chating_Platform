import mongoose from "mongoose";

const groupMessageSchema = new mongoose.Schema(
  {
    group: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Group",
      required: true,
      index: true,
    },
    sender: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    clientId: {
      type: String,
      required: true,
    },
    text: {
      type: String,
      default: "",
      trim: true,
      maxlength: 4000,
    },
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
      ref: "GroupMessage",
      default: null,
    },
    readBy: [
      {
        user: {
          type: mongoose.Schema.Types.ObjectId,
          ref: "User",
        },
        readAt: {
          type: Date,
          default: Date.now,
        },
      },
    ],
    deletedFor: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
      },
    ],
  },
  {
    timestamps: true,
  }
);

groupMessageSchema.index({ group: 1, createdAt: -1 });
groupMessageSchema.index({ group: 1, sender: 1, clientId: 1 }, { unique: true });

export default mongoose.models.GroupMessage || mongoose.model("GroupMessage", groupMessageSchema);