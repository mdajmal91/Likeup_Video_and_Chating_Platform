import express from "express";
import {
  registerUser,
  loginUser,
  getCurrentUser,
  logoutUser,
  updateCurrentUser,
  requestPasswordReset,
  resetPassword,
} from "../controllers/authController.js";
import rateLimit from "express-rate-limit";
import { protect } from "../middleware/authMiddleware.js";

const router = express.Router();
const loginLimit = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: true, legacyHeaders: false, message: { success: false, message: "Too many sign-in attempts. Try again later." } });
const recoveryLimit = rateLimit({ windowMs: 60 * 60 * 1000, limit: 5, standardHeaders: true, legacyHeaders: false, message: { success: false, message: "Too many password reset requests. Try again later." } });
const resetLimit = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: true, legacyHeaders: false });

// POST: /api/auth/register
router.post("/register", loginLimit, registerUser);

// POST: /api/auth/login
router.post("/login", loginLimit, loginUser);
router.get("/me", protect, getCurrentUser);
router.patch("/me", protect, updateCurrentUser);
router.post("/logout", protect, logoutUser);
router.post("/forgot-password", recoveryLimit, requestPasswordReset);
router.post("/reset-password", resetLimit, resetPassword);

export default router;
