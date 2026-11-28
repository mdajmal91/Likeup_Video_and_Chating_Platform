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
import mongoose from "mongoose";
import { optionalAuth, protect } from "../middleware/authMiddleware.js";
import { hasSessionCookie, isSameSiteRequest } from "../utils/sessionCookie.js";
import { isAuthDebugEnabled } from "../utils/authLog.js";

const router = express.Router();

const loginLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: "Too many sign-in attempts. Try again later.",
  },
});

const recoveryLimit = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: "Too many password reset requests. Try again later.",
  },
});

const resetLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
});

// POST: /api/auth/register
router.post("/register", loginLimit, registerUser);

// POST: /api/auth/login
router.post("/login", loginLimit, loginUser);

router.get("/me", protect, getCurrentUser);
router.patch("/me", protect, updateCurrentUser);

// Logout must succeed even when the cookie is already gone or stale,
// otherwise a broken session could never be cleared.
router.post("/logout", optionalAuth, logoutUser);

router.post("/forgot-password", recoveryLimit, requestPasswordReset);
router.post("/reset-password", resetLimit, resetPassword);

// Safe authentication diagnostics: booleans and host names only.
// Never returns cookie values, JWT contents, passwords or secrets.
router.get("/diagnostics", optionalAuth, (req, res) => {
  res.json({
    success: true,
    authenticated: Boolean(req.user),
    userId: req.user ? String(req.user._id) : null,
    hasSessionCookie: hasSessionCookie(req),
    sameSiteRequest: isSameSiteRequest(req),
    secure: req.secure === true,
    host: req.hostname,
    databaseConnected: mongoose.connection.readyState === 1,
    sessionCookieSameSite: process.env.SESSION_COOKIE_SAMESITE || "auto",
    debugLogging: isAuthDebugEnabled,
    environment: process.env.NODE_ENV || "development",
  });
});

export default router;
