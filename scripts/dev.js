import { spawn } from "node:child_process";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import treeKill from "../backend/node_modules/tree-kill/index.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const children = [];
let stopping = false;

function start(name, cwd, script, args = []) {
  const child = spawn(process.execPath, [script, ...args], { cwd, stdio: "inherit", windowsHide: true });
  child.name = name;
  child.on("exit", (code) => {
    if (code && code !== 0) {
      console.error(`${name} stopped with exit code ${code}.`);
      shutdown(code);
    }
  });
  child.on("error", (error) => {
    console.error(`Could not start ${name}: ${error.message}`);
    shutdown(1);
  });
  children.push(child);
  return child;
}

function healthIsReady() {
  return new Promise((resolve) => {
    const request = http.get("http://127.0.0.1:5001/api/health", { timeout: 1000 }, (response) => {
      let body = "";
      response.setEncoding("utf8");
      response.on("data", (chunk) => { if (body.length < 4096) body += chunk; });
      response.on("end", () => {
        try {
          const data = JSON.parse(body);
          resolve(response.statusCode === 200
            && data.status === "healthy"
            && data.readinessEndpoint === "/api/ready");
        } catch { resolve(false); }
      });
    });
    request.on("timeout", () => request.destroy());
    request.on("error", () => resolve(false));
  });
}

async function launch() {
  const backendDir = path.join(root, "backend");
  start("backend", backendDir, path.join(backendDir, "node_modules", "nodemon", "bin", "nodemon.js"), ["server.js"]);
  console.log("Waiting for backend health at http://127.0.0.1:5001/api/health...");
  const deadline = Date.now() + 45000;
  while (!stopping && Date.now() < deadline) {
    if (await healthIsReady()) break;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  if (stopping) return;
  if (!(await healthIsReady())) {
    console.error("Backend health did not become ready. Check the backend terminal and port 5001.");
    shutdown(1);
    return;
  }
  const frontendDir = path.join(root, "frontend");
  start("frontend", frontendDir, path.join(frontendDir, "node_modules", "vite", "bin", "vite.js"));
}

function shutdown(code = 0) {
  if (stopping) return;
  stopping = true;
  for (const child of children) {
    if (child.pid && !child.killed) treeKill(child.pid, "SIGTERM", () => {});
  }
  process.exitCode = code;
}

process.once("SIGINT", () => shutdown());
process.once("SIGTERM", () => shutdown());
void launch().catch((error) => {
  console.error(`Development startup failed: ${error.message}`);
  shutdown(1);
});
