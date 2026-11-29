import User from "../models/User.js";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import crypto from "crypto";
import nodemailer from "nodemailer";
import mongoose from "mongoose";
import {
  clearSessionCookie,
  sessionCookieOptions,
  setSessionCookie,
} from "../utils/sessionCookie.js";
import { logAuthEvent } from "../utils/authLog.js";

const RESET_TTL_MS = 15 * 60 * 1000;

// Database check
function databaseUnavailable(res) {
  if (mongoose.connection.readyState === 1) return false;

  res.status(503).json({
    success: false,
    code: "DATABASE_UNAVAILABLE",
    message: "The LikeUp database is unavailable. Please try again shortly.",
  });

  return true;
}

// Safe user response
function safeUser(user) {
  return {
    id: String(user._id),
    name: user.name,
    username: user.username,
    email: user.email,
    mobile: user.mobile || "",
    profilePhoto: user.profilePhoto || "",
    coverPhoto: user.coverPhoto || "",
    bio: user.bio || "",
    location: user.location || "",
    website: user.website || "",
    isPrivate: Boolean(user.isPrivate),
    followers: (user.followers || []).map(String),
    following: (user.following || []).map(String),
  };
}

// JWT creation
function createToken(user) {
  if (!process.env.JWT_SECRET) {
    throw new Error("JWT_SECRET is not configured.");
  }

  return jwt.sign(
    {
      id: user._id,
      version: user.tokenVersion || 0,
    },
    process.env.JWT_SECRET,
    {
      expiresIn: "7d",
    }
  );
}

// Email validation
function validEmail(email) {
  return (
    typeof email === "string" &&
    email.length <= 254 &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
  );
}

// Send session cookie
function sendSession(req, res, user, rememberMe = true) {
  const token = createToken(user);

  setSessionCookie(req, res, token, rememberMe !== false);

  return {
    token,
    cookie: sessionCookieOptions(req, rememberMe !== false),
  };
}

// REGISTER
export const registerUser = async (req, res) => {
  try {
    const {
      name,
      username,
      email,
      mobile,
      phone,
      password,
      profilePhoto,
    } = req.body ?? {};

    if (
      ![name, username, email, password].every(
        (value) => typeof value === "string" && value.trim()
      )
    ) {
      return res.status(400).json({
        success: false,
        message: "Name, username, email and password are required.",
      });
    }

    const normalizedEmail = email.trim().toLowerCase();
    const normalizedUsername = username.trim().toLowerCase();

    if (!validEmail(normalizedEmail)) {
      return res.status(400).json({
        success: false,
        message: "Enter a valid email address.",
      });
    }

    if (!/^[a-z0-9._]{3,30}$/.test(normalizedUsername)) {
      return res.status(400).json({
        success: false,
        message:
          "Username must be 3–30 characters and use letters, numbers, dots or underscores.",
      });
    }

    if (
      name.trim().length > 50 ||
      password.length < 8 ||
      password.length > 128
    ) {
      return res.status(400).json({
        success: false,
        message:
          "Name must be under 50 characters and password must be 8–128 characters.",
      });
    }

    if (
      profilePhoto &&
      (typeof profilePhoto !== "string" ||
        profilePhoto.length > 1_500_000)
    ) {
      return res.status(413).json({
        success: false,
        message: "Profile photo must be smaller than 1 MB.",
      });
    }

    const normalizedMobile = String(mobile || phone || "")
      .replace(/[^\d+]/g, "")
      .slice(0, 15);

    const existing = await User.findOne({
      $or: [
        { email: normalizedEmail },
        { username: normalizedUsername },
      ],
    }).select("_id");

    if (existing) {
      return res.status(409).json({
        success: false,
        message: "Email or username is already registered.",
      });
    }

    const user = await User.create({
      name: name.trim(),
      username: normalizedUsername,
      email: normalizedEmail,
      mobile: normalizedMobile,
      password: await bcrypt.hash(password, 12),
      profilePhoto: profilePhoto || "",
    });

    const session = sendSession(req, res, user, true);

    logAuthEvent(req, "auth_register_success", {
      userId: String(user._id),
      sessionCookie: {
        sameSite: session.cookie.sameSite,
        secure: session.cookie.secure,
      },
    });

    return res.status(201).json({
      success: true,
      message: "Registration successful.",
      user: safeUser(user),
      token: session.token,
    });
  } catch (error) {
    if (databaseUnavailable(res)) return;

    if (error.code === 11000) {
      return res.status(409).json({
        success: false,
        message: "Email or username is already registered.",
      });
    }

    if (error.name === "ValidationError") {
      return res.status(400).json({
        success: false,
        message: "Please check the account details and try again.",
      });
    }

    console.error("Register request failed:", error.message);

    return res.status(500).json({
      success: false,
      message: "Registration failed. Please try again.",
    });
  }
};

// LOGIN
export const loginUser = async (req, res) => {
  try {
    if (mongoose.connection.readyState !== 1) {
      return res.status(503).json({
        success: false,
        code: "DATABASE_UNAVAILABLE",
        message: "Database unavailable.",
      });
    }

    const { identifier, password, rememberMe = true } = req.body ?? {};

    if (
      typeof identifier !== "string" ||
      !identifier.trim() ||
      typeof password !== "string" ||
      !password
    ) {
      return res.status(400).json({
        success: false,
        message: "Email or username and password are required.",
      });
    }

    const loginValue = identifier.trim();
    const normalized = loginValue.toLowerCase();

    const criteria = [
      { email: normalized },
      { username: normalized },
      { mobile: loginValue },
    ];

    if (/^[a-f\d]{24}$/i.test(loginValue)) {
      criteria.push({ _id: loginValue });
    }

    const user = await User.findOne({
      $or: criteria,
    }).select("+password");

    if (!user) {
      logAuthEvent(req, "auth_login_failed", { reason: "USER_NOT_FOUND" });

      return res.status(401).json({
        success: false,
        message: "Invalid credentials. Check your details and try again.",
      });
    }

    const passwordMatch = await bcrypt.compare(
      password,
      user.password
    );

    if (!passwordMatch) {
      logAuthEvent(req, "auth_login_failed", { reason: "PASSWORD_MISMATCH" });

      return res.status(401).json({
        success: false,
        message: "Invalid credentials. Check your details and try again.",
      });
    }

    const session = sendSession(req, res, user, rememberMe !== false);

    logAuthEvent(req, "auth_login_success", {
      userId: String(user._id),
      rememberMe: rememberMe !== false,
      sessionCookie: {
        sameSite: session.cookie.sameSite,
        secure: session.cookie.secure,
      },
    });

    return res.json({
      success: true,
      message: "Login successful.",
      user: safeUser(user),
      token: session.token,
    });
  } catch (error) {
    if (databaseUnavailable(res)) return;

    console.error("Login request failed:", error.message);

    return res.status(500).json({
      success: false,
      message: "Login failed. Please try again.",
    });
  }
};

// CURRENT USER
export const getCurrentUser = (req, res) => {
  if (!req.user) {
    return res.status(401).json({
      success: false,
      code: "AUTH_REQUIRED",
      message: "Authentication required.",
    });
  }

  return res.json({
    success: true,
    user: safeUser(req.user),
  });
};

// LOGOUT
export const logoutUser = async (req, res) => {
  try {
    if (req.user) {
      req.user.tokenVersion =
        (req.user.tokenVersion || 0) + 1;

      await req.user.save();
    }

    clearSessionCookie(req, res);

    logAuthEvent(req, "auth_logout", { hadSession: Boolean(req.user) });

    return res.json({
      success: true,
      message: "Logged out.",
    });
  } catch (error) {
    console.error("Logout failed:", error.message);

    return res.status(500).json({
      success: false,
      message: "Logout failed. Please try again.",
    });
  }
};

// UPDATE PROFILE
export const updateCurrentUser = async (req, res) => {
  try {
    const allowed = [
      "name",
      "username",
      "bio",
      "location",
      "website",
      "profilePhoto",
      "coverPhoto",
      "isPrivate",
    ];

    const updates = Object.fromEntries(
      Object.entries(req.body || {}).filter(([key]) =>
        allowed.includes(key)
      )
    );

    if (
      updates.name !== undefined &&
      (
        typeof updates.name !== "string" ||
        updates.name.trim().length < 2 ||
        updates.name.trim().length > 50
      )
    ) {
      return res.status(400).json({
        success: false,
        message: "Name must be 2–50 characters.",
      });
    }

    if (updates.username !== undefined) {
      updates.username = String(updates.username)
        .trim()
        .toLowerCase();

      if (!/^[a-z0-9._]{3,30}$/.test(updates.username)) {
        return res.status(400).json({
          success: false,
          message:
            "Username must be 3–30 characters and use letters, numbers, dots or underscores.",
        });
      }
    }

    if (
      updates.location !== undefined &&
      (
        typeof updates.location !== "string" ||
        updates.location.trim().length > 100
      )
    ) {
      return res.status(400).json({
        success: false,
        message: "Location must be 100 characters or fewer.",
      });
    }

    if (updates.location !== undefined) {
      updates.location = updates.location.trim();
    }

    for (const key of ["profilePhoto", "coverPhoto"]) {
      if (
        updates[key] !== undefined &&
        (
          typeof updates[key] !== "string" ||
          updates[key].length > 5_500_000
        )
      ) {
        return res.status(413).json({
          success: false,
          message: "Profile images must be smaller than 4 MB.",
        });
      }
    }

    const user = await User.findByIdAndUpdate(
      req.user._id,
      updates,
      {
        new: true,
        runValidators: true,
      }
    );

    if (!user) {
      return res.status(404).json({
        success: false,
        message: "User not found.",
      });
    }

    return res.json({
      success: true,
      user: safeUser(user),
    });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({
        success: false,
        message: "That username is already taken.",
      });
    }

    if (error.name === "ValidationError") {
      return res.status(400).json({
        success: false,
        message: "Please check the profile details.",
      });
    }

    console.error("Profile update failed:", error.message);

    return res.status(500).json({
      success: false,
      message: "Profile could not be updated.",
    });
  }
};

// REQUEST PASSWORD RESET
export const requestPasswordReset = async (req, res) => {
  const email =
    typeof req.body?.email === "string"
      ? req.body.email.trim().toLowerCase()
      : "";

  if (!validEmail(email)) {
    return res.status(400).json({
      success: false,
      message: "Enter a valid email address.",
    });
  }

  const response = {
    success: true,
    message:
      "If an account uses that email, password reset instructions are available.",
  };

  const mailConfigured = Boolean(
    process.env.EMAIL_HOST &&
    process.env.EMAIL_PORT &&
    process.env.EMAIL_USER &&
    process.env.EMAIL_PASS &&
    process.env.EMAIL_FROM
  );

  if (
    !mailConfigured &&
    process.env.NODE_ENV === "production"
  ) {
    return res.status(503).json({
      success: false,
      message:
        "Password recovery is temporarily unavailable. Please contact support.",
    });
  }

  try {
    const rawToken = crypto.randomBytes(32).toString("hex");

    const user = await User.findOne({ email });

    if (user) {
      user.passwordResetTokenHash = crypto
        .createHash("sha256")
        .update(rawToken)
        .digest("hex");

      user.passwordResetExpires = new Date(
        Date.now() + RESET_TTL_MS
      );

      await user.save();

      if (mailConfigured) {
        const port = Number(process.env.EMAIL_PORT);

        const transporter = nodemailer.createTransport({
          host: process.env.EMAIL_HOST,
          port,
          secure: port === 465,
          auth: {
            user: process.env.EMAIL_USER,
            pass: process.env.EMAIL_PASS,
          },
        });

        const clientUrl = (
          process.env.CLIENT_URL ||
          "http://localhost:5173"
        ).replace(/\/$/, "");

        const resetUrl =
          `${clientUrl}/reset-password?token=` +
          encodeURIComponent(rawToken);

        try {
          await transporter.sendMail({
            from: process.env.EMAIL_FROM,
            to: user.email,
            subject: "Reset your LikeUp password",
            text:
              `Use this link to reset your LikeUp password. ` +
              `It expires in 15 minutes: ${resetUrl}`,
            html:
              `<p>Use the link below to reset your LikeUp password. ` +
              `It expires in 15 minutes.</p>` +
              `<p><a href="${resetUrl}">Reset password</a></p>`,
          });
        } catch (mailError) {
          user.passwordResetTokenHash = undefined;
          user.passwordResetExpires = undefined;
          await user.save();

          console.error(
            "Password recovery email failed:",
            mailError.code || mailError.name
          );

          return res.json(response);
        }
      }
    }

    if (
      !mailConfigured &&
      process.env.NODE_ENV !== "production"
    ) {
      response.devResetToken = rawToken;
      response.devOnly = true;
    }

    return res.json(response);
  } catch (error) {
    if (databaseUnavailable(res)) return;

    console.error(
      "Password reset request failed:",
      error.message
    );

    return res.status(503).json({
      success: false,
      message:
        "Password recovery is temporarily unavailable. Please try again later.",
    });
  }
};

// RESET PASSWORD
export const resetPassword = async (req, res) => {
  const { token, password } = req.body ?? {};

  if (
    typeof token !== "string" ||
    token.length !== 64 ||
    typeof password !== "string" ||
    password.length < 8 ||
    password.length > 128
  ) {
    return res.status(400).json({
      success: false,
      message:
        "A valid reset link and a password of at least 8 characters are required.",
    });
  }

  const tokenHash = crypto
    .createHash("sha256")
    .update(token)
    .digest("hex");

  try {
    const user = await User.findOne({
      passwordResetTokenHash: tokenHash,
      passwordResetExpires: {
        $gt: new Date(),
      },
    }).select("+password");

    if (!user) {
      return res.status(400).json({
        success: false,
        message:
          "This password reset link is invalid or has expired. Request a new one.",
      });
    }

    user.password = await bcrypt.hash(password, 12);
    user.passwordResetTokenHash = undefined;
    user.passwordResetExpires = undefined;
    user.tokenVersion = (user.tokenVersion || 0) + 1;

    await user.save();

    clearSessionCookie(req, res);

    logAuthEvent(req, "auth_password_reset", {});

    return res.json({
      success: true,
      message: "Password updated. You can now sign in.",
    });
  } catch (error) {
    if (databaseUnavailable(res)) return;

    console.error("Password reset failed:", error.message);

    return res.status(500).json({
      success: false,
      message:
        "Password could not be reset. Request a new link and try again.",
    });
  }
};
