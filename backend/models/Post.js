import mongoose from "mongoose";

const postSchema = new mongoose.Schema({
  author: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "User",
    required: true,
  },
  uploadSessionId: { type: String, default: undefined, unique: true, sparse: true },
  clientRequestId: { type: String, default: undefined, maxlength: 64 },
  caption: {
    type: String,
    trim: true,
    maxlength: 2000,
  },
  postType: {
    type: String,
    enum: ["text", "image", "video", "reel", "mixed"],
    default: "text",
  },
  media: [
    {
      url: {
        type: String,
        required: true,
      },
      playbackUrl: { type: String, default: "" },
      publicId: {
        type: String,
        required: true,
      },
      storageProvider: { type: String, enum: ["cloudinary", "r2", "local"], default: "cloudinary" },
      resourceType: {
        type: String,
        enum: ["image", "video"],
        required: true,
      },
      format: String,
      bytes: Number,
      size: Number,
      fileSize: Number,
      width: Number,
      height: Number,
      aspectRatio: Number,
      duration: Number,
      hasAudio: { type: Boolean, default: null },
      audioAvailable: { type: Boolean, default: null },
      audioCodec: { type: String, default: "" },
      videoCodec: { type: String, default: "" },
      mimeType: { type: String, default: "" },
      thumbnailUrl: String,
      uploadStatus: { type: String, enum: ["ready"], default: "ready" },
    },
  ],
  title: { type: String, trim: true, maxlength: 160, default: "" },
  category: { type: String, trim: true, maxlength: 80, default: "Entertainment" },
  location: { type: String, trim: true, maxlength: 120, default: "" },
  musicName: { type: String, trim: true, maxlength: 120, default: "" },
  poll: {
    question: { type: String, trim: true, maxlength: 200 },
    options: [{
      text: { type: String, trim: true, maxlength: 100, required: true },
      votes: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
    }],
  },
  thumbnailUrl: { type: String, default: "" },
  hashtags: [
    {
      type: String,
      lowercase: true,
      trim: true,
    },
  ],
  likes: {
    type: Number,
    default: 0,
  },
  likedBy: [
    {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
    },
  ],
  savedBy: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
  views: { type: Number, default: 0, min: 0 },
  comments: [
    {
      user: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
      },
      text: {
        type: String,
        trim: true,
        required: true,
      },
      parentCommentId: { type: mongoose.Schema.Types.ObjectId, default: null },
      createdAt: {
        type: Date,
        default: Date.now,
      },
    },
  ],
  createdAt: {
    type: Date,
    default: Date.now,
  },
  updatedAt: {
    type: Date,
    default: Date.now,
  },
  visibility: {
    type: String,
    enum: ["public", "followers", "private"],
    default: "public",
  },
});

postSchema.index({ createdAt: -1 });
postSchema.index({ author: 1 });
postSchema.index({ postType: 1 });
postSchema.index({ "hashtags": 1 });
postSchema.index(
  { author: 1, clientRequestId: 1 },
  { unique: true, partialFilterExpression: { clientRequestId: { $type: "string" } } }
);

const Post = mongoose.models.Post || mongoose.model("Post", postSchema);

export default Post;
