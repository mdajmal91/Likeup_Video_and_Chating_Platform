import Post from "../models/Post.js";
import User from "../models/User.js";
import mongoose from "mongoose";
import { DeleteObjectCommand } from "@aws-sdk/client-s3";
import UploadSession from "../models/UploadSession.js";
import { getR2Client, getR2Config } from "../config/r2.js";
import { storeMediaBuffer, deleteStoredMedia } from "../utils/mediaStorage.js";
import { getUploadLimits } from "../config/uploadLimits.js";
import PendingUpload from "../models/PendingUpload.js";
import { createActivityNotification } from "../services/notificationService.js";

function matchesMediaSignature(file) {
  const buffer = file?.buffer;
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return false;
  switch (file.mimetype) {
    case "image/jpeg": return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
    case "image/png": return buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    case "image/gif": return buffer.subarray(0, 3).toString("ascii") === "GIF";
    case "image/webp": return buffer.subarray(0, 4).toString("ascii") === "RIFF" && buffer.subarray(8, 12).toString("ascii") === "WEBP";
    case "video/mp4":
    case "video/quicktime": return buffer.subarray(4, 8).toString("ascii") === "ftyp";
    case "video/webm":
    case "video/x-matroska": return buffer.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]));
    default: return false;
  }
}

function visibleFeedQuery(user) {
  if (!user?._id) return { visibility: "public" };
  const allowedAuthors = [...new Set([String(user._id), ...(user.following || []).map(String)])];
  return { $or: [
    { visibility: "public" },
    { visibility: "followers", author: { $in: allowedAuthors } },
    { visibility: "private", author: user._id },
  ] };
}

export const createPost = async (req, res) => {
  const uploaded = [];
  let persistedPost = null;
  let clientRequestId = "";
  try {
    const { caption, postType, hashtags } = req.body || {};

    if (!req.user) {
      return res.status(401).json({
        success: false,
        message: "Authentication required",
      });
    }

    clientRequestId = typeof req.get("Idempotency-Key") === "string" ? req.get("Idempotency-Key").trim() : "";
    if (clientRequestId && !/^[0-9a-f-]{36}$/i.test(clientRequestId)) {
      return res.status(400).json({ success: false, message: "The publication retry key is invalid." });
    }
    if (clientRequestId) {
      const existingPost = await Post.findOne({ author: req.user._id, clientRequestId })
        .populate("author", "name username profilePhoto");
      if (existingPost) return res.status(200).json({ success: true, data: existingPost, idempotent: true });
    }

    const requestedType = ["post", "video", "reel"].includes(postType) ? postType : "post";
    if (requestedType !== "post") {
      return res.status(415).json({ success: false, message: "Videos and reels must use authenticated resumable multipart uploads." });
    }

    const files = req.files?.files || [];
    const thumbnailFile = req.files?.thumbnail?.[0];
    const coverFile = req.files?.cover?.[0];
    const submittedFiles = [...files, thumbnailFile, coverFile].filter(Boolean);
    if (submittedFiles.some((file) => !matchesMediaSignature(file))) {
      return res.status(415).json({ success: false, message: "The uploaded file content does not match its declared media type." });
    }
    const totalMediaBytes = submittedFiles.reduce((total, file) => total + file.size, 0);
    const limits = getUploadLimits();
    if (!Number.isSafeInteger(totalMediaBytes) || totalMediaBytes > limits.maxPostMediaSize) {
      return res.status(413).json({ success: false, message: `Photo post media exceeds the configured ${Math.ceil(limits.maxPostMediaSize / (1024 * 1024))} MB total limit.` });
    }
    if (requestedType === "post" && files.some((file) => !file.mimetype.startsWith("image/"))) {
      return res.status(415).json({ success: false, message: "Photo posts can only contain images." });
    }

    let poll;
    if (req.body?.poll) {
      let submittedPoll;
      try {
        submittedPoll = typeof req.body.poll === "string" ? JSON.parse(req.body.poll) : req.body.poll;
      } catch {
        return res.status(400).json({ success: false, message: "Poll data is invalid." });
      }
      const question = typeof submittedPoll?.question === "string" ? submittedPoll.question.trim() : "";
      const options = Array.isArray(submittedPoll?.options)
        ? submittedPoll.options.map((option) => String(option?.text || "").trim()).filter(Boolean)
        : [];
      if (!question || question.length > 200 || options.length < 2 || options.length > 4 || options.some((option) => option.length > 100)) {
        return res.status(400).json({ success: false, message: "A poll needs a question and 2 to 4 options." });
      }
      poll = { question, options: options.map((text) => ({ text, votes: [] })) };
    }

    const media = [];
    for (const file of files) {
      const resourceType = file.mimetype.startsWith("video/") ? "video" : "image";
      const result = await storeMediaBuffer(file, `likeup/${requestedType}s`, resourceType);
      uploaded.push({ publicId: result.public_id, resourceType, storageProvider: result.storageProvider, localPath: result.localPath, mimeType: file.mimetype, size: file.size });
      media.push({
        url: result.secure_url, publicId: result.public_id, resourceType: result.resource_type,
        storageProvider: result.storageProvider || "cloudinary",
        format: result.format, bytes: result.bytes, size: result.bytes || file.size, width: result.width, height: result.height,
        duration: result.duration, thumbnailUrl: result.thumbnail_url || "",
        hasAudio: resourceType === "video" && result.audio ? Boolean(result.audio.codec) : null,
        audioAvailable: resourceType === "video" && result.audio ? Boolean(result.audio.codec) : null,
        audioCodec: typeof result.audio?.codec === "string" ? result.audio.codec : "",
        mimeType: file.mimetype,
      });
    }
    let thumbnailUrl = "";
    if (thumbnailFile || coverFile) {
      const file = thumbnailFile || coverFile;
      const result = await storeMediaBuffer(file, `likeup/${requestedType}s/covers`, "image");
      uploaded.push({ publicId: result.public_id, resourceType: "image", storageProvider: result.storageProvider, localPath: result.localPath, mimeType: file.mimetype, size: file.size });
      thumbnailUrl = result.secure_url;
    }

    const tagArray =
      hashtags && typeof hashtags === "string"
        ? hashtags
            .trim()
            .split(/\s+/)
            .filter((tag) => tag.startsWith("#"))
            .map((tag) => tag.replace("#", "").toLowerCase())
        : [];

    const postData = {
      author: req.user._id,
      ...(clientRequestId ? { clientRequestId } : {}),
      caption: caption || "",
      postType: requestedType === "post"
        ? (media.length > 1 ? "mixed" : media.length ? "image" : "text")
        : requestedType,
      media,
      title: req.body.title || "",
      category: req.body.category || "Entertainment",
      location: req.body.location || "",
      musicName: req.body.musicName || "",
      poll,
      thumbnailUrl,
      hashtags: tagArray,
      visibility: req.body.visibility || "public",
    };

    const post = await Post.create(postData);
    persistedPost = post;
    const queuedMedia = uploaded.filter((asset) => asset.storageProvider === "local" && post.media.some((item) => item.publicId === asset.publicId));
    await Promise.all(queuedMedia.map((asset) => PendingUpload.create({
      postId: post._id, objectKey: asset.publicId, localPath: asset.localPath,
      mimeType: asset.mimeType, size: asset.size,
    }).catch((error) => {
      console.warn(`Local media was saved but could not enter the sync queue (${error?.code || error?.name || "queue error"}).`);
    })));
    await post.populate("author", "name username profilePhoto");

    res.status(201).json({
      success: true,
      data: post,
    });
  } catch (error) {
    if (error.code === 11000 && clientRequestId) {
      const existingPost = await Post.findOne({ author: req.user?._id, clientRequestId })
        .populate("author", "name username profilePhoto").catch(() => null);
      if (existingPost) {
        await Promise.all(uploaded.map((asset) => deleteStoredMedia(asset).catch(() => {})));
        return res.status(200).json({ success: true, data: existingPost, idempotent: true });
      }
    }
    if (persistedPost) {
      // Once MongoDB has created the post, a later author-population/database hiccup
      // must not delete its media or tell the client the publication failed.
      console.error("Post saved; response enrichment failed:", error.name || "database error");
      return res.status(201).json({ success: true, data: persistedPost });
    }
    await Promise.all(uploaded.map(async (asset) => {
      try {
        await deleteStoredMedia(asset);
      } catch (cleanupError) {
        console.error("Cloudinary cleanup failed:", cleanupError.name || "storage error");
      }
    }));
    const dbUnavailable = mongoose.connection.readyState !== 1;
    console.error("Create post failed:", error.name || "Upload error");
    res.status(error.status || (dbUnavailable ? 503 : 502)).json({
      success: false,
      message: error.status ? error.message : dbUnavailable
        ? "The LikeUp database is unavailable. Please try again shortly."
        : "The media could not be published. Please check the storage configuration and try again.",
    });
  }
};

export const likePost = async (req, res) => {
  try {
    const postId = req.params.id;

    if (!mongoose.isValidObjectId(postId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid post ID",
      });
    }

    const post = await Post.findById(postId);

    if (!post) {
      return res.status(404).json({
        success: false,
        message: "Post not found",
      });
    }

    if ((post.likedBy || []).some((userId) => String(userId) === String(req.user._id))) {
      return res.status(400).json({
        success: false,
        message: "Already liked",
      });
    }

    if (!post.likedBy) {
      post.likedBy = [];
    }
    post.likedBy.push(req.user._id);
    post.likes = post.likedBy.length;

    await post.save();
    await createActivityNotification({ recipient: post.author, actor: req.user._id, type: "like", post: post._id });

    res.json({
      success: true,
      data: {
        likes: post.likes,
        liked: true,
      },
    });
  } catch (error) {
    console.error("Like post error:", error);
    res.status(500).json({
      success: false,
      message: error.message || "Failed to like post",
    });
  }
};
export const deletePost = async (req, res) => {
  try {
    const postId = req.params.id;

    if (!mongoose.isValidObjectId(postId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid post ID",
      });
    }

    const post = await Post.findById(postId);

    if (!post) {
      return res.status(404).json({
        success: false,
        message: "Post not found",
      });
    }

    if (post.author.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: "Not authorized to delete this post",
      });
    }

    if (post.media && post.media.length > 0) {
      for (const media of post.media) {
        try {
          if (media.storageProvider === "r2") {
            const config = getR2Config();
            await getR2Client().send(new DeleteObjectCommand({ Bucket: config.bucketName, Key: media.publicId }));
          } else {
            await deleteStoredMedia({
              publicId: media.publicId,
              resourceType: media.resourceType,
              storageProvider: media.storageProvider || "cloudinary",
            });
          }
        } catch (cloudError) {
          console.error("Cloudinary delete error:", cloudError);
        }
      }
    }

    await Post.findByIdAndDelete(postId);
    await UploadSession.updateMany({ post: postId, status: "published" }, { $set: { status: "aborted" } });

    res.json({
      success: true,
      data: {},
      message: "Post deleted successfully",
    });
  } catch (error) {
    console.error("Delete post error:", error);
    res.status(500).json({
      success: false,
      message: error.message || "Failed to delete post",
    });
  }
};

export const updatePostCaption = async (req, res) => {
  const postId = req.params.id;
  const caption = req.body?.caption;
  if (!mongoose.isValidObjectId(postId)) return res.status(400).json({ success: false, message: "Invalid post ID." });
  if (typeof caption !== "string" || caption.trim().length > 2000) return res.status(400).json({ success: false, message: "Caption must be text no longer than 2,000 characters." });
  try {
    const post = await Post.findOneAndUpdate(
      { _id: postId, author: req.user._id },
      { $set: { caption: caption.trim(), updatedAt: new Date() } },
      { new: true },
    ).select("_id caption updatedAt").lean();
    if (!post) {
      const exists = await Post.exists({ _id: postId });
      return res.status(exists ? 403 : 404).json({ success: false, message: exists ? "You can only edit your own post." : "Post not found." });
    }
    return res.json({ success: true, data: post });
  } catch (error) {
    console.error("Post caption update failed:", error.name || "database error");
    return res.status(500).json({ success: false, message: "Post caption could not be saved." });
  }
};
export const getComments = async (req, res) => {
  try {
    const postId = req.params.id;
    const page = parseInt(req.query.page) > 0 ? parseInt(req.query.page) : 1;
    const limit = Math.min(parseInt(req.query.limit) > 0 ? parseInt(req.query.limit) : 10, 100);
    const skip = (page - 1) * limit;

    if (!mongoose.isValidObjectId(postId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid post ID",
      });
    }

    const post = await Post.findById(postId);

    if (!post) {
      return res.status(404).json({
        success: false,
        message: "Post not found",
      });
    }

    const total = post.comments.length;
    await post.populate("comments.user", "name username profilePhoto");
    const comments = Array.from(post.comments)
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(skip, skip + limit);

    res.json({
      success: true,
      data: comments,
      pagination: {
        page,
        limit,
        total,
        pages: Math.ceil(total / limit),
      },
    });
  } catch (error) {
    console.error("Get comments error:", error);
    res.status(500).json({
      success: false,
      message: error.message || "Failed to fetch comments",
    });
  }
};
export const addComment = async (req, res) => {
  try {
    const postId = req.params.id;
    const { text, parentCommentId } = req.body || {};

    if (!mongoose.isValidObjectId(postId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid post ID",
      });
    }

    if (typeof text !== "string" || text.trim().length === 0) {
      return res.status(400).json({
        success: false,
        message: "Comment text is required",
      });
    }

    if (text.trim().length > 500) {
      return res.status(400).json({
        success: false,
        message: "Comment must be no more than 500 characters",
      });
    }

    const post = await Post.findById(postId);

    if (!post) {
      return res.status(404).json({
        success: false,
        message: "Post not found",
      });
    }

    if (parentCommentId && (!mongoose.isValidObjectId(parentCommentId) || !post.comments.id(parentCommentId))) {
      return res.status(400).json({ success: false, message: "Reply target is invalid." });
    }

    if (!post.comments) {
      post.comments = [];
    }

    post.comments.push({
      user: req.user._id,
      text: text.trim(),
      parentCommentId: parentCommentId || null,
    });

    await post.save();

    await post.populate("comments.user", "name username profilePhoto");
    await createActivityNotification({
      recipient: post.author,
      actor: req.user._id,
      type: "comment",
      post: post._id,
      message: text.trim(),
    });

    res.status(201).json({
      success: true,
      data: {
        comments: post.comments[post.comments.length - 1],
      },
    });
  } catch (error) {
    console.error("Add comment error:", error);
    res.status(500).json({
      success: false,
      message: error.message || "Failed to add comment",
    });
  }
};
export const unlikePost = async (req, res) => {
  try {
    const postId = req.params.id;

    if (!mongoose.isValidObjectId(postId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid post ID",
      });
    }

    const post = await Post.findById(postId);

    if (!post) {
      return res.status(404).json({
        success: false,
        message: "Post not found",
      });
    }

    if (!post.likedBy || !post.likedBy.includes(req.user._id)) {
      return res.status(400).json({
        success: false,
        message: "Not liked yet",
      });
    }

    post.likedBy = post.likedBy.filter(
      (id) => id.toString() !== req.user._id.toString()
    );
    post.likes = post.likedBy.length;

    await post.save();

    res.json({
      success: true,
      data: {
        likes: post.likes,
        liked: false,
      },
    });
  } catch (error) {
    console.error("Unlike post error:", error);
    res.status(500).json({
      success: false,
      message: error.message || "Failed to unlike post",
    });
  }
};
export const getSinglePost = async (req, res) => {
  try {
    const postId = req.params.id;

    if (!mongoose.isValidObjectId(postId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid post ID",
      });
    }

    const post = await Post.findOne({ _id: postId, ...visibleFeedQuery(req.user) })
      .populate("author", "name username profilePhoto")
      .lean();

    if (!post) {
      return res.status(404).json({
        success: false,
        message: "Post not found",
      });
    }

    res.json({
      success: true,
      data: post,
    });
  } catch (error) {
    console.error("Get single post error:", error);
    res.status(500).json({
      success: false,
      message: error.message || "Failed to fetch post",
    });
  }
};
export const getFeed = async (req, res) => {
  if (mongoose.connection.readyState !== 1) {
    return res.status(503).json({ success: false, message: "The LikeUp database is unavailable. Please try again shortly." });
  }
  try {
    const page = parseInt(req.query.page) > 0 ? parseInt(req.query.page) : 1;
    const requestedLimit = parseInt(req.query.limit) > 0 ? parseInt(req.query.limit) : 10;
    const limit = Math.min(requestedLimit, 100);
    const skip = (page - 1) * limit;

    const query = visibleFeedQuery(req.user);
    const posts = await Post.find(query)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .maxTimeMS(Number(process.env.MONGO_QUERY_MAX_TIME_MS || 10000))
      .populate("author", "name username profilePhoto")
      .populate("comments.user", "name username profilePhoto")
      .lean();

    const total = await Post.countDocuments(query).maxTimeMS(Number(process.env.MONGO_QUERY_MAX_TIME_MS || 10000));

    res.json({
      success: true,
      data: posts,
      pagination: {
        page,
        limit,
        total,
        pages: Math.ceil(total / limit),
      },
    });
  } catch (error) {
    console.error("Get feed error:", error.name || "Database error");
    res.status(500).json({
      success: false,
      message: "Failed to fetch the public feed.",
    });
  }
};

export const getMediaFeed = async (req, res) => {
  if (mongoose.connection.readyState !== 1) {
    return res.status(503).json({ success: false, message: "The LikeUp database is unavailable. Please try again shortly." });
  }
  const postType = req.params.type === "reels" ? "reel" : "video";
  const page = Number.isInteger(Number(req.query.page)) && Number(req.query.page) > 0 ? Number(req.query.page) : 1;
  const limit = Math.min(Number(req.query.limit) > 0 ? Number(req.query.limit) : 12, 50);
  try {
    const query = { postType, ...visibleFeedQuery(req.user) };
    const [data, total] = await Promise.all([
      Post.find(query).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit)
        .maxTimeMS(Number(process.env.MONGO_QUERY_MAX_TIME_MS || 10000))
        .populate("author", "name username profilePhoto")
        .populate("comments.user", "name username profilePhoto").lean(),
      Post.countDocuments(query).maxTimeMS(Number(process.env.MONGO_QUERY_MAX_TIME_MS || 10000)),
    ]);
    return res.json({ success: true, data, pagination: { page, limit, total, pages: Math.ceil(total / limit) } });
  } catch (error) {
    console.error(`Get ${postType} feed error:`, error.name || "Database error");
    return res.status(500).json({ success: false, message: `Failed to fetch published ${postType}s.` });
  }
};

export const getPublicMediaById = async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ success: false, message: "Invalid media ID." });
  const postType = req.params.type === "reels" ? "reel" : "video";
  try {
    const post = await Post.findOne({ _id: req.params.id, postType, ...visibleFeedQuery(req.user) })
      .populate("author", "name username profilePhoto")
      .populate("comments.user", "name username profilePhoto").lean();
    if (!post) return res.status(404).json({ success: false, message: "Published media not found." });
    return res.json({ success: true, data: post });
  } catch (error) {
    console.error(`Get ${postType} error:`, error.name || "Database error");
    return res.status(500).json({ success: false, message: "Failed to fetch published media." });
  }
};

export const recordMediaView = async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ success: false, message: "Invalid media ID." });
  if (mongoose.connection.readyState !== 1) return res.status(503).json({ success: false, message: "The LikeUp database is unavailable." });
  try {
    const visiblePost = await Post.findOne({ _id: req.params.id, postType: { $in: ["video", "reel"] } }).select("author visibility").lean();
    const viewerId = String(req.user?._id || "");
    const authorId = String(visiblePost?.author || "");
    const canView = visiblePost && (visiblePost.visibility === "public"
      || authorId === viewerId
      || (visiblePost.visibility === "followers" && (req.user?.following || []).some((id) => String(id) === authorId)));
    if (!canView) return res.status(404).json({ success: false, message: "Published video not found." });
    const post = await Post.findOneAndUpdate(
      { _id: req.params.id, postType: { $in: ["video", "reel"] } },
      { $inc: { views: 1 } },
      { new: true, projection: { views: 1 } },
    ).lean();
    if (!post) return res.status(404).json({ success: false, message: "Published video not found." });
    return res.json({ success: true, data: { views: post.views } });
  } catch (error) {
    console.error("Video view count failed:", error.name || "database error");
    return res.status(503).json({ success: false, message: "Video view count is temporarily unavailable." });
  }
};

export const toggleSavePost = async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ success: false, message: "Invalid post ID." });
    const post = await Post.findById(req.params.id);
    if (!post) return res.status(404).json({ success: false, message: "Post not found." });
    const userId = String(req.user._id);
    const existing = (post.savedBy || []).some((id) => String(id) === userId);
    post.savedBy = existing
      ? post.savedBy.filter((id) => String(id) !== userId)
      : [...(post.savedBy || []), req.user._id];
    await post.save();
    return res.json({ success: true, data: { saved: !existing, savedBy: post.savedBy.map(String) } });
  } catch (error) {
    console.error("Save post error:", error.name || "Database error");
    return res.status(500).json({ success: false, message: "Could not update saved status." });
  }
};

export const deleteComment = async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ success: false, message: "Invalid comment ID." });
    const post = await Post.findOne({ "comments._id": req.params.id });
    if (!post) return res.status(404).json({ success: false, message: "Comment not found." });
    const comment = post.comments.id(req.params.id);
    if (String(comment.user) !== String(req.user._id) && String(post.author) !== String(req.user._id)) {
      return res.status(403).json({ success: false, message: "You can only delete your own comments." });
    }
    const deletedIds = new Set([String(comment._id)]);
    let added = true;
    while (added) {
      added = false;
      for (const reply of post.comments) {
        if (reply.parentCommentId && deletedIds.has(String(reply.parentCommentId)) && !deletedIds.has(String(reply._id))) {
          deletedIds.add(String(reply._id));
          added = true;
        }
      }
    }
    post.comments = post.comments.filter((item) => !deletedIds.has(String(item._id)));
    await post.save();
    return res.json({ success: true, message: "Comment deleted." });
  } catch (error) {
    console.error("Delete comment error:", error.name || "Database error");
    return res.status(500).json({ success: false, message: "Could not delete comment." });
  }
};
