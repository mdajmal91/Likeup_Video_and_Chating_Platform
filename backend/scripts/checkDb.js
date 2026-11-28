import "dotenv/config";
import mongoose from "mongoose";
import { checkConnection, diagnose, getMongoConnectionIssue } from "../config/db.js";

try {
  const connected = await checkConnection({ includeFallback: false });
  if (connected) {
    await mongoose.connection.db.admin().command({ ping: 1 });
    console.log("PASS: MONGO_URI authenticated and MongoDB ping succeeded.");
  } else {
    console.error(`FAIL: MONGO_URI connection failed: ${getMongoConnectionIssue() || "check the safe diagnose:db output"}`);
    if (!process.env.MONGO_URI?.trim()) console.error("Fix: set MONGO_URI in backend/.env.");
    process.exitCode = 1;
  }
} catch (error) {
  console.error(`FAIL: ${diagnose(error)}`);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect().catch(() => {});
}
