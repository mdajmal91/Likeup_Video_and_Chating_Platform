import express from "express";
import rateLimit from "express-rate-limit";
import jwt from "jsonwebtoken";
import mongoose from "mongoose";
import { Readable } from "node:stream";
import Post from "../models/Post.js";
import { getMediaFeed, getPublicMediaById, recordMediaView } from "../controllers/postController.js";
import { optionalAuth, requireAuth } from "../middleware/authMiddleware.js";
import { getCloudinaryPlaybackUrl } from "../utils/videoPlayback.js";

const router = express.Router();
const recordViewLimit = rateLimit({ windowMs: 60_000, limit: 120, standardHeaders: true, legacyHeaders: false });
router.use(optionalAuth);

router.get("/videos", (req, res, next) => { req.params.type = "videos"; next(); }, getMediaFeed);
router.get("/videos/:id", (req, res, next) => { req.params.type = "videos"; next(); }, getPublicMediaById);
router.get("/reels", (req, res, next) => { req.params.type = "reels"; next(); }, getMediaFeed);
router.get("/reels/:id", (req, res, next) => { req.params.type = "reels"; next(); }, getPublicMediaById);
router.post("/videos/:id/view", recordViewLimit, recordMediaView);
router.post("/reels/:id/view", recordViewLimit, recordMediaView);

router.post("/videos/:id/playback-token", requireAuth, async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ success: false, message: "Invalid video ID." });
    const post = await Post.findOne({ _id: req.params.id, postType: { $in: ["video", "reel"] }, visibility: "public" }).select("_id media").lean();
    if (!post || !post.media?.some((media) => media.resourceType === "video" && media.url)) return res.status(404).json({ success: false, message: "Playable video not found." });
    const token = jwt.sign({ mediaId: String(post._id), uid: String(req.user._id), purpose: "video-stream" }, process.env.JWT_SECRET, { expiresIn: "2h" });
    return res.json({ success: true, url: `/api/media/video/${post._id}/stream?token=${encodeURIComponent(token)}` });
  } catch (error) {
    console.error("Video playback token issue:", error.name || "database error");
    return res.status(503).json({ success: false, message: "Video playback is temporarily unavailable." });
  }
});

router.get("/media/video/:id/stream", async (req, res) => {
  if (mongoose.connection.readyState !== 1) return res.status(503).json({ success: false, message: "Database unavailable." });
  let claims;
  try { claims = jwt.verify(req.query.token || "", process.env.JWT_SECRET); }
  catch { return res.status(401).json({ code: "MEDIA_TOKEN_REQUIRED", success: false, message: "Login to watch this video." }); }
  if (claims.purpose !== "video-stream" || claims.mediaId !== req.params.id || !claims.uid) {
    return res.status(401).json({ code: "MEDIA_TOKEN_REQUIRED", success: false, message: "This video link has expired. Sign in again." });
  }
  try {
    const post = await Post.findOne({ _id: req.params.id, postType: { $in: ["video", "reel"] }, visibility: "public" }).select("media").lean();
    const media = post?.media?.find((item) => item.resourceType === "video" && (item.playbackUrl || item.url));
    if (!media) return res.status(404).json({ success: false, message: "Video not found." });
    const mediaUrl = getCloudinaryPlaybackUrl(media.playbackUrl || media.url);
    const source = /^https?:\/\//i.test(mediaUrl) ? mediaUrl : `http://127.0.0.1:${process.env.PORT || 5001}${mediaUrl.startsWith("/") ? "" : "/"}${mediaUrl}`;
    const headers = {};
    if (req.headers.range) headers.Range = req.headers.range;
    const upstream = await fetch(source, { headers, signal: AbortSignal.timeout(30000) });
    res.status(upstream.status);
    for (const name of ["content-type", "content-length", "content-range", "accept-ranges"]) {
      const value = upstream.headers.get(name);
      if (value) res.setHeader(name, value);
    }
    res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
    if (!upstream.body) return res.end();
    Readable.fromWeb(upstream.body).pipe(res);
    req.on("close", () => upstream.body.cancel().catch(() => {}));
  } catch (error) {
    console.error("Video stream proxy failed:", error.name || "upstream error");
    if (!res.headersSent) res.status(502).json({ success: false, message: "Video stream is temporarily unavailable." });
    else res.destroy(error);
  }
});

export default router;
