import jwt from "jsonwebtoken";
import mongoose from "mongoose";

function readToken(req) {
  const bearer = req.headers.authorization?.match(/^Bearer\s+(.+)$/i)?.[1];
  return req.cookies?.likeup_session || bearer || "";
}

async function attachUser(req, { optional }, next) {
  const token = readToken(req);
  if (!token) {
    if (optional) return next();
    return next(Object.assign(new Error("Authentication required."), { authRequired: true }));
  }
  if (!process.env.JWT_SECRET) return next(Object.assign(new Error("Authentication is not configured."), { status: 503 }));
  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    if (mongoose.connection.readyState !== 1) {
      if (optional) return next();
      return next(Object.assign(new Error("Database unavailable."), { databaseUnavailable: true }));
    }
    const user = await mongoose.model("User").findById(decoded.id).select("-password");
    if (!user || (user.tokenVersion || 0) !== (decoded.version || 0)) {
      if (optional) return next();
      return next(Object.assign(new Error("Session expired. Please sign in again."), { authRequired: true }));
    }
    req.user = user;
    req.authToken = token;
    return next();
  } catch (error) {
    if (optional) return next();
    if (error.databaseUnavailable || error.authRequired || error.status) return next(error);
    return next(Object.assign(new Error("Session expired. Please sign in again."), { authRequired: true }));
  }
}

export function optionalAuth(req, res, next) {
  void attachUser(req, { optional: true }, next);
}

export function requireAuth(req, res, next) {
  void attachUser(req, { optional: false }, (error) => {
    if (!error) return next();
    if (error.authRequired) return res.status(401).json({ code: "AUTH_REQUIRED", success: false, message: error.message });
    if (error.databaseUnavailable) return res.status(503).json({ code: "DATABASE_UNAVAILABLE", success: false, message: "Database unavailable." });
    return res.status(error.status || 500).json({ success: false, message: error.status ? error.message : "Authentication failed." });
  });
}

export const protect = requireAuth;

export const authorize = (...roles) => (req, res, next) => {
  if (!req.user || !roles.includes(req.user.role)) {
    return res.status(403).json({ success: false, message: "Not authorized as user role" });
  }
  return next();
};
