import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs/promises";
import net from "node:net";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import dotenv from "../backend/node_modules/dotenv/dist/index.cjs";
import mongoose from "../backend/node_modules/mongoose/index.js";
import { checkConnection, diagnose } from "../backend/config/db.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const backendDir = path.join(root, "backend");
const execFileAsync = promisify(execFile);
dotenv.config({ path: path.join(backendDir, ".env"), quiet: true });
let failures = 0;

function report(name, passed, detail, fix = "") {
  if (!passed) failures += 1;
  console.log(`${passed ? "PASS" : "FAIL"} ${name}: ${detail}${!passed && fix ? ` Fix: ${fix}` : ""}`);
}

function checkPort(port) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ port, host: "127.0.0.1" });
    socket.setTimeout(1000);
    socket.once("connect", () => { socket.destroy(); resolve("used"); });
    socket.once("timeout", () => { socket.destroy(); resolve("error"); });
    socket.once("error", (error) => resolve(error.code === "ECONNREFUSED" ? "free" : "error"));
  });
}

async function getHealth(url) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 4500);
  try {
    const response = await fetch(url, { signal: controller.signal });
    const data = await response.json();
    return response.ok && ["ok", "healthy"].includes(data?.status);
  } catch { return false; }
  finally { clearTimeout(timeout); }
}

async function main() {
  const version = process.versions.node.split(".").map(Number);
  const viteNodeSupported = (version[0] === 20 && version[1] >= 19) || version[0] >= 22 && (version[0] > 22 || version[1] >= 12);
  report("Node.js", viteNodeSupported, `v${process.versions.node}`, "install Node 20.19+ or 22.12+.");

  for (const port of [5001, 5173]) {
    const status = await checkPort(port);
    report(`Port ${port}`, status === "free" || status === "used", status === "used" ? "in use" : status === "free" ? "available" : "could not be checked", "close the application holding the port or update the configured port and proxy together.");
  }

  const envPath = path.join(backendDir, ".env");
  let envExists = false;
  let envNames = new Set();
  try {
    const source = await fs.readFile(envPath, "utf8");
    envExists = true;
    envNames = new Set(source.split(/\r?\n/).map((line) => line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=/)?.[1]).filter(Boolean));
  } catch { /* reported below */ }
  report("backend/.env", envExists, envExists ? "file found; values were not displayed" : "file missing", "copy backend/.env.example to backend/.env and set required values.");
  const missingNames = ["PORT", "MONGO_URI", "JWT_SECRET"].filter((name) => !envNames.has(name));
  report("Required environment names", missingNames.length === 0, missingNames.length ? `missing names: ${missingNames.join(", ")}` : "PORT, MONGO_URI, JWT_SECRET are present", "add the missing variable names to backend/.env; do not share its values.");

  const direct = await getHealth("http://127.0.0.1:5001/api/health");
  report("Backend health", direct, direct ? "127.0.0.1:5001/api/health returned status ok" : "endpoint did not return HTTP 200 status ok", "run npm run dev:backend and check port 5001.");
  const proxy = await getHealth("http://127.0.0.1:5173/api/health");
  report("Vite proxy", proxy, proxy ? "5173/api/health returned status ok" : "proxy endpoint is unavailable", "run npm run dev and verify the Vite /api proxy targets 127.0.0.1:5001.");

  try {
    const check = await execFileAsync(process.execPath, [path.join(backendDir, "scripts", "checkR2.js")], { cwd: backendDir, timeout: 90_000, windowsHide: true });
    if (check.stdout.trim()) console.log(check.stdout.trim());
    report("Cloudflare R2", true, "DNS, network, TLS, clock, and object checks passed");
  } catch (error) {
    if (error.stdout?.trim()) console.log(error.stdout.trim());
    if (error.stderr?.trim()) console.log(error.stderr.trim());
    report("Cloudflare R2", false, "R2 diagnostic checks failed; see the per-step fix above", "check R2 DNS, TCP 443, TLS, system time, token permissions, bucket, and endpoint.");
  }

  process.env.MONGO_SERVER_SELECTION_TIMEOUT_MS = "4000";
  let mongoOk = false;
  let mongoError = "MongoDB check did not complete.";
  try {
    mongoOk = await checkConnection();
    if (!mongoOk) mongoError = "MongoDB connection failed; inspect backend output for the diagnosis.";
  } catch (error) { mongoError = diagnose(error); }
  report("MongoDB", mongoOk, mongoOk ? "connection succeeded" : mongoError, "verify MONGO_URI, start local MongoDB, or allow the machine IP in Atlas Network Access.");
  await mongoose.disconnect().catch(() => {});

  let ffmpeg = false;
  try { await execFileAsync("ffmpeg", ["-version"], { timeout: 3000, windowsHide: true }); ffmpeg = true; } catch { /* unavailable */ }
  report("FFmpeg", ffmpeg, ffmpeg ? "available on PATH" : "not found", "install FFmpeg and add its bin directory to PATH.");

  const uploadSetting = process.env.UPLOAD_DIR || path.join(backendDir, "uploads");
  const uploadDir = path.isAbsolute(uploadSetting) ? uploadSetting : path.resolve(backendDir, uploadSetting);
  let writable = false;
  try {
    await fs.mkdir(uploadDir, { recursive: true });
    const probe = path.join(uploadDir, `.doctor-${randomUUID()}.tmp`);
    await fs.writeFile(probe, "ok", { flag: "wx" });
    await fs.unlink(probe);
    writable = true;
  } catch { /* reported below */ }
  report("Uploads folder", writable, writable ? `${uploadDir} is writable` : `${uploadDir} is not writable`, "check folder permissions and OneDrive Controlled Folder Access settings.");
  if (failures) process.exitCode = 1;
}

main().catch((error) => {
  console.error(`Doctor failed: ${error.message || "unexpected error"}`);
  process.exitCode = 1;
});
