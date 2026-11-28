import express from "express";
import mongoose from "mongoose";
import { getMongoConnectionIssue } from "../config/db.js";
import { getStorageDriverActive, getStorageHealth } from "../services/storageHealth.js";

const router = express.Router();

function serviceSnapshot(req) {
  const readyState = mongoose.connection.readyState;
  const database = readyState === 1 ? "connected"
    : readyState === 2 ? "connecting"
      : readyState === 3 ? "disconnecting" : "disconnected";
  const io = req.app.locals.io;
  const socket = io?.engine ? "connected" : "disabled";
  const activeStorageProvider = getStorageDriverActive();
  const storageProvider = activeStorageProvider === "local" ? "local" : activeStorageProvider;
  return {
    backend: "connected",
    database,
    databaseIssue: database === "connected" ? "" : getMongoConnectionIssue(),
    socket,
    storageProvider,
    ...getStorageHealth(),
    uptime: process.uptime(),
    serverTime: new Date().toISOString(),
  };
}

router.get("/", (req, res) => {
  const services = serviceSnapshot(req);
  const db = services.database;
  return res.status(200).json({
    success: true,
    status: db === "connected" ? "healthy" : "degraded",
    ...services,
    db,
    ready: db === "connected",
    readinessEndpoint: "/api/ready",
    message: db === "connected" ? "LikeUp backend is running" : "LikeUp backend is running; database is unavailable",
    environment: process.env.NODE_ENV || "development",
  });
});

router.get("/database", (req, res) => {
  const services = serviceSnapshot(req);
  const connected = services.database === "connected";
  return res.status(connected ? 200 : 503).json({
    success: connected,
    status: services.database,
    ...services,
  });
});

export function readyHandler(_req, res) {
  const readyState = mongoose.connection.readyState;
  const connected = readyState === 1;
  const database = connected ? "connected" : readyState === 3 ? "disconnecting" : readyState === 2 ? "connecting" : "disconnected";
  return res.status(connected ? 200 : 503).json({
    success: connected,
    status: connected ? "ready" : "not_ready",
    backend: "connected",
    database,
    db: database,
    ready: connected,
    message: connected ? "LikeUp services are ready." : "Database connection unavailable. The backend will retry; authentication and feed services require MongoDB.",
    time: new Date().toISOString(),
    ...getStorageHealth(),
  });
}

export default router;
