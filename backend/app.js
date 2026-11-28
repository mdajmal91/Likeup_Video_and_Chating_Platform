import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import helmet from "helmet";
import fs from "fs";
import path from "path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "url";

import healthRoutes, { readyHandler } from "./routes/health.routes.js";
import {
  buildContentSecurityPolicy,
  inlineScriptHashes,
} from "./utils/clientCsp.js";
import authRoutes from "./routes/authRoutes.js";
import postRoutes from "./routes/postRoutes.js";
import uploadRoutes from "./routes/uploadRoutes.js";
import mediaRoutes from "./routes/mediaRoutes.js";
import chatRoutes from "./routes/chatRoutes.js";
import groupRoutes from "./routes/groupRoutes.js";
import statusRoutes from "./routes/statusRoutes.js";
import notificationRoutes from "./routes/notificationRoutes.js";
import callRoutes from "./routes/callRoutes.js";

const app = express();

// Render (and any other reverse proxy) terminates TLS and forwards the real
// protocol and host. Without trusting the proxy, `req.secure` stays false and
// secure session cookies are silently dropped by the browser.
app.set("trust proxy", 1);

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// The Vite production build. Serving it from this service keeps the frontend
// and the API on one origin, so the httpOnly session cookie is first-party.
const clientDistDirectory = process.env.CLIENT_DIST_DIR
  ? path.resolve(process.env.CLIENT_DIST_DIR)
  : path.resolve(__dirname, "..", "frontend", "dist");

const clientIndexFile = path.join(clientDistDirectory, "index.html");
const hasClientBuild = fs.existsSync(clientIndexFile);

// Request logging
app.use((req, res, next) => {
  req.id = randomUUID();
  res.setHeader("X-Request-Id", req.id);

  const startedAt = process.hrtime.bigint();

  res.on("finish", () => {
    const durationMs =
      Number(process.hrtime.bigint() - startedAt) / 1e6;

    console.info(
      JSON.stringify({
        level: "info",
        event: "http_request",
        requestId: req.id,
        method: req.method,
        path: req.path,
        status: res.statusCode,
        durationMs: Math.round(durationMs * 100) / 100,
      })
    );
  });

  next();
});

// Upload directory
const uploadDirectory = process.env.UPLOAD_DIR
  ? path.resolve(process.env.UPLOAD_DIR)
  : path.join(__dirname, "uploads");

fs.mkdirSync(uploadDirectory, { recursive: true });

// CORS configuration
const allowedOrigins = new Set(
  [
    "http://localhost:5001",
    "http://localhost:5173",
    "http://127.0.0.1:5001",
    "http://127.0.0.1:5173",
    ...(process.env.CLIENT_URLS || "").split(","),
    process.env.CLIENT_URL || "",
    process.env.RENDER_EXTERNAL_URL || "",
    "https://likeup-video-and-chating-platform.onrender.com",
  ]
    .map((origin) => origin.trim())
    .filter(Boolean)
);

const clientUrlPattern = process.env.CLIENT_URL_PATTERN
  ? new RegExp(process.env.CLIENT_URL_PATTERN)
  : null;

function isAllowedOrigin(origin) {
  if (!origin) return true;

  if (allowedOrigins.has(origin)) return true;

  if (/^https:\/\/[a-z0-9-]+\.onrender\.com$/i.test(origin))
    return true;

  if (clientUrlPattern && clientUrlPattern.test(origin))
    return true;

  return false;
}

// CORS
app.use(
  cors({
    origin(origin, callback) {
      if (isAllowedOrigin(origin))
        return callback(null, true);

      return callback(new Error("Origin is not allowed by CORS."));
    },
    credentials: true,
    allowedHeaders: [
      "Accept",
      "Authorization",
      "Content-Type",
      "Range",
    ],
    exposedHeaders: [
      "Accept-Ranges",
      "Content-Range",
      "Content-Length",
      "Content-Type",
    ],
  })
);

// Security
const scriptHashes = hasClientBuild
  ? inlineScriptHashes(clientIndexFile)
  : [];

app.use(
  helmet({
    crossOriginResourcePolicy: {
      policy: "cross-origin",
    },
    contentSecurityPolicy: {
      directives: buildContentSecurityPolicy(scriptHashes),
    },
  })
);

// Body parsers
app.use(express.json({ limit: "100mb" }));
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());

// Health
app.use("/api/health", healthRoutes);
app.get("/api/ready", readyHandler);

// Static SPA assets. Hashed asset filenames can be cached hard; the HTML shell
// must always be revalidated so a new deploy is picked up immediately.
if (hasClientBuild) {
  app.use(
    express.static(clientDistDirectory, {
      index: false,
      maxAge: "1h",
      setHeaders(res, filePath) {
        if (filePath.endsWith(".html")) {
          res.setHeader("Cache-Control", "no-cache");
        }
      },
    })
  );
}

// Root route. When the SPA is bundled, the root is the app itself; a pure API
// deployment still reports its status as JSON.
app.get("/", (req, res) => {
  if (hasClientBuild) {
    return res.sendFile(clientIndexFile);
  }

  return res.json({
    success: true,
    message: "LikeUp Backend is running",
    frontend: "Not bundled in this deployment",
    health: "/api/health",
  });
});

// Uploads
app.use(
  "/uploads",
  express.static(uploadDirectory, {
    maxAge: "1d",
    setHeaders(res) {
      res.setHeader("Accept-Ranges", "bytes");
      res.setHeader(
        "Cross-Origin-Resource-Policy",
        "cross-origin"
      );
    },
  })
);

// API routes
app.use("/api/auth", authRoutes);
app.use("/api/posts", postRoutes);
app.use("/api", mediaRoutes);
app.use("/api/uploads", uploadRoutes);
app.use("/api/chat", chatRoutes);
app.use("/api/groups", groupRoutes);
app.use("/api/status", statusRoutes);
app.use("/api/notifications", notificationRoutes);
app.use("/api/calls", callRoutes);

// API 404
app.use("/api", (req, res) => {
  res.status(404).json({
    success: false,
    message: "API route not found",
    path: req.originalUrl,
  });
});

// SPA fallback. Client routes such as /login, /chat or /profile must survive a
// hard refresh instead of returning 404. API, uploads and socket paths are
// excluded so their 404s and handlers keep working.
if (hasClientBuild) {
  app.get(
    /^(?!\/api(?:\/|$)|\/uploads(?:\/|$)|\/socket\.io(?:\/|$)).*/,
    (req, res) => {
      res.setHeader("Cache-Control", "no-cache");
      res.sendFile(clientIndexFile);
    }
  );
}

// Error handler
app.use((err, req, res, next) => {
  if (res.headersSent)
    return next(err);

  console.error(
    JSON.stringify({
      level: "error",
      event: "http_error",
      requestId: req.id,
      method: req.method,
      path: req.path,
      status: err.status || (
        err.code === "LIMIT_FILE_SIZE" ? 413 : 500
      ),
      error: err.name || "Error",
      message: err.message || "Request failed",
    })
  );

  res.status(
    err.status || (
      err.code === "LIMIT_FILE_SIZE" ? 413 : 500
    )
  ).json({
    success: false,
    requestId: req.id,
    message:
      process.env.NODE_ENV === "production"
        ? "Internal server error"
        : err.message || "Something went wrong",
  });
});

export default app;
