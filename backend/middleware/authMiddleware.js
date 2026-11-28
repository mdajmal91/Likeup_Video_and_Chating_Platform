import jwt from "jsonwebtoken";
import mongoose from "mongoose";

const COOKIE_NAME = "likeup_session";

function readToken(req) {
  const cookieToken = req.cookies?.[COOKIE_NAME];

  const bearerToken = req.headers.authorization
    ?.match(/^Bearer\s+(.+)$/i)?.[1];

  return cookieToken || bearerToken || null;
}

function authError(message = "Authentication required.") {
  return Object.assign(new Error(message), {
    authRequired: true,
  });
}

async function authenticate(req) {
  const token = readToken(req);

  if (!token) {
    throw authError();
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
  } catch {
    throw authError("Session expired. Please sign in again.");
  }

  if (!decoded?.id) {
    throw authError("Invalid session.");
  }

  if (mongoose.connection.readyState !== 1) {
    throw Object.assign(
      new Error("Database unavailable."),
      { databaseUnavailable: true }
    );
  }

  const User = mongoose.model("User");

  const user = await User.findById(decoded.id)
    .select("-password");

  if (!user) {
    throw authError("User not found. Please sign in again.");
  }

  const currentVersion = Number(user.tokenVersion || 0);
  const tokenVersion = Number(decoded.version || 0);

  if (currentVersion !== tokenVersion) {
    throw authError("Session expired. Please sign in again.");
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
        return res.status(401).json({
          success: false,
          code: "AUTH_REQUIRED",
          message: error.message,
        });
      }

      if (error.databaseUnavailable) {
        return res.status(503).json({
          success: false,
          code: "DATABASE_UNAVAILABLE",
          message: "Database unavailable.",
        });
      }

      return res.status(error.status || 500).json({
        success: false,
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
    .catch(() => {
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