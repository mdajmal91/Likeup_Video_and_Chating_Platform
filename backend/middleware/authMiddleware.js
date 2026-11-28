import jwt from "jsonwebtoken";
import mongoose from "mongoose";

import { readSessionToken } from "../utils/sessionCookie.js";
import { logAuthEvent } from "../utils/authLog.js";

export const AUTH_REJECTION = {
  NO_SESSION: "NO_SESSION",
  INVALID_SESSION: "INVALID_SESSION",
  SESSION_EXPIRED: "SESSION_EXPIRED",
  USER_MISSING: "USER_MISSING",
  VERSION_MISMATCH: "VERSION_MISMATCH",
};

function authError(reason, message = "Authentication required.") {
  return Object.assign(new Error(message), {
    authRequired: true,
    reason,
  });
}

function findUserById(id) {
  // Resolved through mongoose so the model is never imported twice.
  const User = mongoose.models.User || mongoose.model("User");

  return User.findById(id).select("-password");
}

async function authenticate(req) {
  const token = readSessionToken(req);

  if (!token) {
    throw authError(AUTH_REJECTION.NO_SESSION);
  }

  if (!process.env.JWT_SECRET) {
    throw Object.assign(
      new Error("Authentication is not configured."),
      { status: 503 }
    );
  }

  let decoded;

  try {
    decoded = jwt.verify(token, process.env.JWT_SECRET);
  } catch (error) {
    const expired = error?.name === "TokenExpiredError";

    throw authError(
      expired ? AUTH_REJECTION.SESSION_EXPIRED : AUTH_REJECTION.INVALID_SESSION,
      expired
        ? "Session expired. Please sign in again."
        : "Invalid session. Please sign in again."
    );
  }

  if (!decoded?.id) {
    throw authError(AUTH_REJECTION.INVALID_SESSION, "Invalid session.");
  }

  if (mongoose.connection.readyState !== 1) {
    throw Object.assign(new Error("Database unavailable."), {
      databaseUnavailable: true,
    });
  }

  const user = await findUserById(decoded.id);

  if (!user) {
    throw authError(
      AUTH_REJECTION.USER_MISSING,
      "Account not found. Please sign in again."
    );
  }

  const currentVersion = Number(user.tokenVersion || 0);
  const tokenVersion = Number(decoded.version || 0);

  if (currentVersion !== tokenVersion) {
    throw authError(
      AUTH_REJECTION.VERSION_MISMATCH,
      "Session ended. Please sign in again."
    );
  }

  req.user = user;
  req.authToken = token;

  return user;
}

export function requireAuth(req, res, next) {
  authenticate(req)
    .then(() => next())
    .catch((error) => {
      if (error.authRequired) {
        logAuthEvent(req, "auth_rejected", { reason: error.reason });

        return res.status(401).json({
          success: false,
          code: "AUTH_REQUIRED",
          reason: error.reason,
          message: error.message,
        });
      }

      if (error.databaseUnavailable) {
        logAuthEvent(req, "auth_rejected", { reason: "DATABASE_UNAVAILABLE" });

        return res.status(503).json({
          success: false,
          code: "DATABASE_UNAVAILABLE",
          reason: "DATABASE_UNAVAILABLE",
          message: "Database unavailable.",
        });
      }

      console.error(
        JSON.stringify({
          level: "error",
          event: "auth_failure",
          requestId: req.id,
          path: req.path,
          reason: error.status === 503 ? "NOT_CONFIGURED" : "UNEXPECTED",
        })
      );

      return res.status(error.status || 500).json({
        success: false,
        code: error.status === 503 ? "AUTH_NOT_CONFIGURED" : "AUTH_FAILED",
        message:
          error.status === 503
            ? error.message
            : "Authentication failed.",
      });
    });
}

export function optionalAuth(req, res, next) {
  authenticate(req)
    .then(() => next())
    .catch((error) => {
      // A missing or stale cookie simply means "anonymous request" here.
      // Database outages are also non-fatal so public reads keep working.
      if (error.authRequired && error.reason !== AUTH_REJECTION.NO_SESSION) {
        logAuthEvent(req, "auth_ignored_for_public_route", {
          reason: error.reason,
        });
      }

      req.user = null;
      req.authToken = null;
      next();
    });
}

export const protect = requireAuth;

export const authorize = (...roles) => {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({
        success: false,
        code: "AUTH_REQUIRED",
        reason: AUTH_REJECTION.NO_SESSION,
        message: "Authentication required.",
      });
    }

    if (!roles.includes(req.user.role)) {
      return res.status(403).json({
        success: false,
        message: "Not authorized as user role.",
      });
    }

    next();
  };
};
