import mongoose from "mongoose";

const uploadSessionSchema = new mongoose.Schema(
  {
    uploadId: { type: String, required: true, unique: true },
    idempotencyKey: { type: String, default: "" },
    owner: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    objectKey: { type: String, required: true, unique: true },
    fileName: { type: String, required: true },
    contentType: { type: String, required: true },
    resourceType: { type: String, enum: ["image", "video"], required: true },
    storageProvider: { type: String, enum: ["cloudinary", "r2"], default: "r2" },
    fileSize: { type: Number, required: true },
    partSize: { type: Number, required: true },
    totalParts: { type: Number, required: true },
    duration: { type: Number, default: null },
    width: { type: Number, default: null },
    height: { type: Number, default: null },
    hasAudio: { type: Boolean, default: null },
    audioCodec: { type: String, default: "" },
    cloudinaryVersion: { type: Number, default: null },
    // Part numbers that Cloudinary confirmed. Used to resume an interrupted
    // chunked upload without re-sending bytes that already arrived.
    uploadedParts: { type: [Number], default: [] },
    // Completion payload Cloudinary sent directly to this server. The publish
    // endpoint verifies the stored asset instead of trusting the browser.
    cloudinaryResult: { type: mongoose.Schema.Types.Mixed, default: null },
    status: {
      type: String,
      enum: ["uploading", "completing", "completed", "published", "aborted", "expired"],
      default: "uploading",
      index: true,
    },
    expiresAt: { type: Date, required: true, index: true },
    post: { type: mongoose.Schema.Types.ObjectId, ref: "Post", default: null },
  },
  { timestamps: true }
);

uploadSessionSchema.index(
  { owner: 1, idempotencyKey: 1 },
  { unique: true, partialFilterExpression: { idempotencyKey: { $type: "string", $gt: "" } } }
);

const UploadSession = mongoose.models.UploadSession || mongoose.model("UploadSession", uploadSessionSchema);

export default UploadSession;
