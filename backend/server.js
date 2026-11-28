import "dotenv/config";
import http from "http";
import app from "./app.js";
import connectDB, { stopDBRetry } from "./config/db.js";
import mongoose from "mongoose";
import { initializeSocket } from "./socket/index.js";
import { cleanupExpiredMultipartUploads } from "./controllers/uploadController.js";
import { getR2Config } from "./config/r2.js";
import { startStorageHealthMonitor, stopStorageHealthMonitor } from "./services/storageHealth.js";
import { getStorageDriverActive } from "./services/storageHealth.js";
import { isCloudinaryConfigured } from "./config/cloudinary.js";
import { startPendingUploadWorker, stopPendingUploadWorker } from "./services/pendingUploadWorker.js";

const DEFAULT_PORT = Number(process.env.PORT || 5001);
let server;
let socketServer;
let shuttingDown = false;

process.on("unhandledRejection", (reason) => {
  console.error("Unhandled promise rejection; backend will remain online.", reason?.name || typeof reason, reason?.code || "no error code");
});
process.on("uncaughtException", (error) => {
  console.error("Uncaught exception; backend is keeping its listeners online.", error?.name || "Error", error?.code || "no error code");
});

function probeExistingLikeUp(port) {
  return new Promise((resolve) => {
    const request = http.get({ hostname: "127.0.0.1", port, path: "/api/health", timeout: 2000 }, (response) => {
      let body = "";
      response.setEncoding("utf8");
      response.on("data", (chunk) => {
        if (body.length < 4096) body += chunk;
      });
      response.on("end", () => {
        try {
          const health = JSON.parse(body);
          const isLikeUp = health.readinessEndpoint === "/api/ready"
            && health.backend === "connected";
          resolve(isLikeUp ? health : null);
        } catch {
          resolve(null);
        }
      });
    });
    request.on("timeout", () => request.destroy());
    request.on("error", () => resolve(null));
  });
}

const startServer = async () => {
  try {
    const existingBackend = await probeExistingLikeUp(DEFAULT_PORT);
    if (existingBackend) {
      const database = typeof existingBackend.database === "string"
        ? existingBackend.database
        : existingBackend.database?.status || "unknown";
      console.log(`LikeUp Backend is already running at http://localhost:${DEFAULT_PORT} (database: ${database}).`);
      return;
    }

    // Start listening before the first MongoDB connection attempt.
    server = http.createServer(app);
    socketServer = initializeSocket(server);

    server.once("error", async (error) => {
      if (error.code === "EADDRINUSE") {
        console.error(`Backend startup failed: port ${DEFAULT_PORT} is already in use (EADDRINUSE). Identify its owner with: netstat -ano | findstr :${DEFAULT_PORT} and tasklist /FI "PID eq <pid>". LikeUp will not stop another process.`);
      } else {
        console.error("Backend startup failed:", error);
      }
      try {
        await mongoose.disconnect();
      } catch (disconnectError) {
        console.error("Database shutdown after startup failure failed:", disconnectError.name || "database error");
      }
      process.exitCode = 1;
    });

    server.listen(DEFAULT_PORT, "0.0.0.0", () => {
      void connectDB();
      startStorageHealthMonitor();
      startPendingUploadWorker();
      const cleanupTimer = setInterval(() => {
        if (mongoose.connection.readyState !== 1) return;
        void cleanupExpiredMultipartUploads().catch((error) => {
          console.error("Expired multipart upload cleanup could not complete.", error?.name || "Error", error?.code || "no error code");
        });
      }, 30 * 60 * 1000);
      cleanupTimer.unref();
      console.log("--------------------------------");
      console.log("LikeUp Backend Started Successfully");
      console.log(`Server: http://localhost:${DEFAULT_PORT}`);
      console.log(`Health: http://localhost:${DEFAULT_PORT}/api/health`);
      console.log(`MongoDB: ${mongoose.connection.readyState === 1 ? "connected" : "disconnected"}`);
      if (getStorageDriverActive() === "cloudinary") {
        console.log(`Cloudinary storage selected (credentials ${isCloudinaryConfigured ? "loaded" : "missing"}; provider access has not been probed).`);
      } else try {
        const storage = getR2Config();
        if (!storage.publicBaseUrl) {
          console.warn("R2 credentials and limits loaded, but R2_PUBLIC_BASE_URL is missing; publishing media is disabled.");
        } else {
          console.log(`R2 configuration loaded (part ${Math.round(storage.partSize / (1024 * 1024))} MiB; video cap ${storage.maxVideoSize} bytes; concurrency ${storage.maxUploadConcurrency}). Provider access has not been probed.`);
        }
      } catch (storageError) {
        console.warn(`R2 upload configuration is unavailable: ${storageError.message}`);
      }
      console.log("--------------------------------");
    });
  } catch (error) {
    console.error("Server startup failed:", error.stack || error.message || error);
    console.error("The HTTP listener was not started. Check the port and project permissions.");
    process.exitCode = 1;
  }
};

async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  stopDBRetry();
  stopStorageHealthMonitor();
  stopPendingUploadWorker();
  console.log(`Received ${signal}; shutting down LikeUp gracefully.`);

  const closeDatabase = async () => {
    try {
      await mongoose.disconnect();
    } catch (error) {
      console.error("MongoDB shutdown failed:", error.name || "database error");
      process.exitCode = 1;
    }
  };

  if (!server?.listening) {
    await closeDatabase();
    return;
  }

  try {
    await new Promise((resolve, reject) => {
      if (socketServer) socketServer.close(() => resolve());
      else server.close((error) => error ? reject(error) : resolve());
    });
  } catch (error) {
    console.error("HTTP/Socket.IO shutdown failed:", error.message);
    process.exitCode = 1;
  }
  await closeDatabase();
}

process.once("SIGINT", () => { void shutdown("SIGINT"); });
process.once("SIGTERM", () => { void shutdown("SIGTERM"); });

startServer();
