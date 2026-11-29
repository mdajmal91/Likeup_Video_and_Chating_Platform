import "dotenv/config";
import http from "http";
import app from "./app.js";
import connectDB, { stopDBRetry } from "./config/db.js";
import mongoose from "mongoose";
import { initializeSocket } from "./socket/index.js";
import { cleanupExpiredMultipartUploads } from "./controllers/uploadController.js";
import { getR2Config } from "./config/r2.js";
import {
  startStorageHealthMonitor,
  stopStorageHealthMonitor,
  getStorageDriverActive,
} from "./services/storageHealth.js";
import { isCloudinaryConfigured } from "./config/cloudinary.js";
import {
  startPendingUploadWorker,
  stopPendingUploadWorker,
} from "./services/pendingUploadWorker.js";

const PORT = Number(process.env.PORT || 5001);

for (const name of ["JWT_SECRET", "MONGO_URI", "FRONTEND_URL"]) {
  if (!(process.env[name] || "").trim()) {
    console.warn(`Missing required environment variable: ${name}`);
  }
}

let server;
let socketServer;
let cleanupTimer;
let shuttingDown = false;
let startupFailed = false;

process.on("unhandledRejection", (reason) => {
  console.error(
    "Unhandled promise rejection:",
    reason?.name || typeof reason,
    reason?.code || "no error code"
  );
});

process.on("uncaughtException", (error) => {
  console.error(
    "Uncaught exception:",
    error?.name || "Error",
    error?.code || "no error code",
    error?.message || "Unknown error"
  );
});

// Startup
async function startServer() {
  try {
    // HTTP server
    server = http.createServer(app);

    // Socket.IO
    socketServer = initializeSocket(server);
    app.locals.io = socketServer;

    server.on("error", (error) => {
      startupFailed = true;

      console.error(
        "HTTP server error:",
        error.code || "unknown",
        error.message
      );

      if (error.code === "EADDRINUSE") {
        console.error(`Port ${PORT} is already in use.`);
      }

      process.exitCode = 1;
    });

    server.listen(PORT, "0.0.0.0", async () => {
      console.log("--------------------------------");
      console.log("LikeUp Backend Started Successfully");
      console.log(`Port: ${PORT}`);
      console.log(`Health: /api/health`);
      console.log(`Ready: /api/ready`);
      console.log("--------------------------------");

      // Connect database
      void connectDB();

      // Storage monitoring
      try {
        startStorageHealthMonitor();
      } catch (error) {
        console.error(
          "Storage health monitor failed:",
          error.message
        );
      }

      // Pending uploads worker
      try {
        startPendingUploadWorker();
      } catch (error) {
        console.error(
          "Pending upload worker failed:",
          error.message
        );
      }

      // Expired multipart uploads cleanup
      cleanupTimer = setInterval(async () => {
        if (mongoose.connection.readyState !== 1) return;

        try {
          await cleanupExpiredMultipartUploads();
        } catch (error) {
          console.error(
            "Multipart cleanup failed:",
            error?.name || "Error",
            error?.code || "no error code"
          );
        }
      }, 30 * 60 * 1000);

      cleanupTimer.unref();

      // Storage information
      try {
        if (getStorageDriverActive() === "cloudinary") {
          console.log(
            `Cloudinary selected. Configured: ${isCloudinaryConfigured()}`
          );
        } else {
          const storage = getR2Config();

          console.log("R2 storage selected.");

          if (!storage.publicBaseUrl) {
            console.warn(
              "R2_PUBLIC_BASE_URL is missing. Public media publishing may be unavailable."
            );
          }
        }
      } catch (error) {
        console.warn(
          "Storage configuration warning:",
          error.message
        );
      }
    });
  } catch (error) {
    startupFailed = true;

    console.error(
      "Backend startup failed:",
      error.stack || error.message || error
    );

    process.exitCode = 1;
  }
}

// Shutdown
async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;

  console.log(`Received ${signal}. Shutting down LikeUp...`);

  // Stop timers and workers
  if (cleanupTimer) {
    clearInterval(cleanupTimer);
  }

  stopDBRetry();

  try {
    stopStorageHealthMonitor();
  } catch (error) {
    console.error("Storage monitor shutdown error:", error.message);
  }

  try {
    stopPendingUploadWorker();
  } catch (error) {
    console.error("Upload worker shutdown error:", error.message);
  }

  // Close Socket.IO and HTTP
  try {
    if (socketServer) {
      await new Promise((resolve) => {
        socketServer.close(() => resolve());
      });
    } else if (server?.listening) {
      await new Promise((resolve) => {
        server.close(() => resolve());
      });
    }
  } catch (error) {
    console.error("Socket shutdown error:", error.message);
  }

  // Close MongoDB
  try {
    await mongoose.disconnect();
    console.log("MongoDB disconnected.");
  } catch (error) {
    console.error("MongoDB shutdown error:", error.message);
  }

  console.log("LikeUp shutdown completed.");
}

process.once("SIGINT", () => {
  void shutdown("SIGINT");
});

process.once("SIGTERM", () => {
  void shutdown("SIGTERM");
});

startServer();