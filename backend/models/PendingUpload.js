import mongoose from "mongoose";

const pendingUploadSchema = new mongoose.Schema({
  postId: { type: mongoose.Schema.Types.ObjectId, ref: "Post", required: true, index: true },
  objectKey: { type: String, required: true, unique: true },
  localPath: { type: String, required: true },
  mimeType: { type: String, required: true },
  size: { type: Number, required: true },
  attempts: { type: Number, default: 0 },
  nextAttemptAt: { type: Date, default: Date.now, index: true },
  lastErrorCode: { type: String, default: "" },
}, { timestamps: true });

export default mongoose.models.PendingUpload || mongoose.model("PendingUpload", pendingUploadSchema);
