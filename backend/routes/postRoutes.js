import express from "express";
import {
  createPost,
  getFeed,
  getSinglePost,
  likePost,
  unlikePost,
  addComment,
  getComments,
  deletePost,
  toggleSavePost,
  deleteComment,
  updatePostCaption,
} from "../controllers/postController.js";
import { optionalAuth, protect } from "../middleware/authMiddleware.js";
import upload from "../middleware/uploadMiddleware.js";
import multer from "multer";
import { getUploadLimits } from "../config/uploadLimits.js";

const router = express.Router();
router.use(optionalAuth);

// POST: /api/posts - Create a new post (requires authentication)
const postMediaUpload = upload.fields([
  { name: "files", maxCount: 10 },
  { name: "thumbnail", maxCount: 1 },
  { name: "cover", maxCount: 1 },
]);

function handlePostMediaUpload(req, res, next) {
  postMediaUpload(req, res, (error) => {
    if (!error) return next();
    if (error instanceof multer.MulterError) {
      const tooLarge = error.code === "LIMIT_FILE_SIZE";
      const mediaLimit = getUploadLimits();
      return res.status(tooLarge ? 413 : 400).json({
        success: false,
        message: tooLarge ? `An image exceeds the configured ${Math.ceil(mediaLimit.maxImageSize / (1024 * 1024))} MB image limit.` : "The selected media could not be uploaded.",
      });
    }
    return res.status(415).json({
      success: false,
      message: error.message || "This media format is not supported.",
    });
  });
}

router.post("/", protect, handlePostMediaUpload, createPost);

// Public posts are readable by guests; publishing and interactions still require auth.
router.get("/feed", getFeed);
router.get("/", getFeed);

// GET: /api/posts/:id - Get single post
router.get("/:id", getSinglePost);

// POST: /api/posts/:id/like - Like a post
router.post("/:id/like", protect, likePost);
router.post("/:id/save", protect, toggleSavePost);
router.patch("/:id", protect, updatePostCaption);
router.delete("/comments/:id", protect, deleteComment);

// POST: /api/posts/:id/unlike - Unlike a post
router.post("/:id/unlike", protect, unlikePost);

// POST: /api/posts/:id/comments - Add a comment
router.post("/:id/comments", protect, addComment);

// GET: /api/posts/:id/comments - Get comments for a post
router.get("/:id/comments", getComments);

// DELETE: /api/posts/:id - Delete a post (owner only)
router.delete("/:id", protect, deletePost);

export default router;
