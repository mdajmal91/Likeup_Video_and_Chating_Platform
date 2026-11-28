import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import helmet from "helmet";
import fs from "fs";
import path from "path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "url";

import healthRoutes, { readyHandler } from "./routes/health.routes.js";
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

app.use((req, res, next) => {
  req.id = randomUUID();
  res.setHeader("X-Request-Id", req.id);
  const startedAt = process.hrtime.bigint();
  res.on("finish", () => {
    const durationMs = Number(process.hrtime.bigint() - startedAt) / 1e6;
    console.info(JSON.stringify({
      level: "info",
      event: "http_request",
      requestId: req.id,
      method: req.method,
      path: req.path,
      status: res.statusCode,
      durationMs: Math.round(durationMs * 100) / 100,
    }));
  });
  next();
});

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const frontendDist = path.resolve(__dirname, "../frontend/dist");
const frontendIndex = path.join(frontendDist, "index.html");
const uploadDirectory = process.env.UPLOAD_DIR
  ? path.resolve(process.env.UPLOAD_DIR)
  : path.join(__dirname, "uploads");
fs.mkdirSync(uploadDirectory, { recursive: true });
// Build the set of trusted origins.
// RENDER_EXTERNAL_URL is automatically injected by Render on every deploy.
// CLIENT_URL and CLIENT_URLS can be set manually in the Render dashboard for
// extra origins (e.g. a custom domain or a separate static-site URL).
const allowedOrigins = new Set([
  "http://localhost:5001",
  "http://localhost:5173",
  "http://127.0.0.1:5001",
  "http://127.0.0.1:5173",
  ...(process.env.CLIENT_URLS || "").split(","),
  process.env.CLIENT_URL || "",
  process.env.RENDER_EXTERNAL_URL || "",
  // Always trust the backend's own public URL so same-domain axios calls work.
  "https://likeup-video-and-chating-platform.onrender.com",
].map((origin) => origin.trim()).filter(Boolean));

// Allow any *.onrender.com subdomain for Render preview deploys and
// any origin that matches CLIENT_URL_PATTERN (optional regex in env).
const clientUrlPattern = process.env.CLIENT_URL_PATTERN
  ? new RegExp(process.env.CLIENT_URL_PATTERN)
  : null;

function isAllowedOrigin(origin) {
  if (!origin) return true; // same-origin or server-to-server — always allow
  if (allowedOrigins.has(origin)) return true;
  if (/^https:\/\/[a-z0-9-]+\.onrender\.com$/.test(origin)) return true;
  if (clientUrlPattern && clientUrlPattern.test(origin)) return true;
  return false;
}

// Health must remain available even when the database, Helmet policy, or the
// main CORS middleware is unhealthy. Keep this route first and independent.
app.use("/api/health", (req, res, next) => {
  const origin = req.headers.origin;
  if (origin && isAllowedOrigin(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Access-Control-Allow-Credentials", "true");
    res.setHeader("Access-Control-Allow-Methods", "GET,HEAD,OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Accept, Authorization, Content-Type, Range");
    res.setHeader("Access-Control-Expose-Headers", "Accept-Ranges, Content-Range, Content-Length, Content-Type");
    res.vary("Origin");
  }
  if (req.method === "OPTIONS") return res.sendStatus(204);
  return healthRoutes(req, res, next);
});

// Middleware
app.use(helmet({ crossOriginResourcePolicy: { policy: "cross-origin" } }));

app.use(
  cors({
    origin(origin, callback) {
      if (isAllowedOrigin(origin)) return callback(null, true);
      return callback(new Error("Origin is not allowed by CORS."));
    },
    credentials: true,
    allowedHeaders: ["Accept", "Authorization", "Content-Type", "Range"],
    exposedHeaders: ["Accept-Ranges", "Content-Range", "Content-Length", "Content-Type"],
  })
);

app.use(express.json({ limit: "100mb" }));
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());

// Uploads
app.use("/uploads", express.static(uploadDirectory, {
  maxAge: "1d",
  setHeaders(res) {
    res.setHeader("Accept-Ranges", "bytes");
    res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
  },
}));

// API Routes
app.use("/api/auth", authRoutes);
app.get("/api/ready", readyHandler);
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

// Frontend build check
if (fs.existsSync(frontendIndex)) {
  console.log("Frontend build found:", frontendIndex);

  // Serve frontend assets
  app.use(
    express.static(frontendDist, {
      index: false,
    })
  );

  // Main website URL
  app.get("/", (req, res) => {
    res.sendFile(frontendIndex);
  });

  // React Router fallback
  app.get("/{*splat}", (req, res, next) => {
    if (!req.accepts("html")) {
      return next();
    }

    res.sendFile(frontendIndex, (error) => {
      if (error) next(error);
    });
  });
} else {
  console.error("Frontend build not found:", frontendIndex);

  app.get("/", (req, res) => {
    res.status(503).send(
      "Frontend build missing. Run npm run build inside frontend folder."
    );
  });
}

// Error handler
app.use((err, req, res, next) => {
  // Log the stack only; body-parser errors can carry the raw request body,
  // which may contain passwords or reset tokens.
  console.error(JSON.stringify({
    level: "error",
    event: "http_error",
    requestId: req.id,
    method: req.method,
    path: req.path,
    status: err.status || (err.code === "LIMIT_FILE_SIZE" ? 413 : 500),
    error: err.name || "Error",
    message: err.message || "Request failed",
  }));

  res.status(err.status || (err.code === "LIMIT_FILE_SIZE" ? 413 : 500)).json({
    success: false,
    requestId: req.id,
    message:
      process.env.NODE_ENV === "production"
        ? "Internal server error"
        : err.message || "Something went wrong",
  });
});

export default app;
