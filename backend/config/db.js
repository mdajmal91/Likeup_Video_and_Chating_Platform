import mongoose from "mongoose";
import ConnectionString from "mongodb-connection-string-url";

let retryLoopStarted = false;
let hasConnectedOnce = false;
let lastConnectionIssue = "";
const retryController = new AbortController();

function redact(value) {
  return String(value || "").replace(/(mongodb(?:\+srv)?:\/\/)[^@\s]+@/gi, "$1[credentials-redacted]@");
}

export function diagnose(error) {
  const servers = [...(error?.reason?.servers?.values?.() || [])];
  const chain = [error, error?.cause, ...servers, ...servers.map((server) => server.error).filter(Boolean)];
  const messages = chain.map((item) => `${item?.code || ""} ${item?.name || ""} ${item?.message || ""}`).join(" ");
  const upper = messages.toUpperCase();
  if (upper.includes("EACCES") || upper.includes("EPERM") || upper.includes("ECONNACCES")) return "This runtime is not permitted to open outbound MongoDB connections. Allow outbound TCP 27017 for Node.js; if that is already permitted, check Atlas Network Access for this machine's current public IP and the active VPN/firewall policy.";
  if (upper.includes("WHITELIST") || upper.includes("ALLOWLIST")) return "MongoDB could not select a server. Check Atlas Network Access for this machine's current public IP and verify outbound TCP 27017 is permitted by the active network and firewall.";
  if (upper.includes("ENOTFOUND") || upper.includes("EAI_AGAIN")) return "MongoDB DNS/SRV lookup failed. Check the Atlas hostname, DNS access, and that the cluster is running.";
  if (upper.includes("ECONNREFUSED")) return "MongoDB refused the connection. Check host/port and ensure the database is running.";
  if (upper.includes("ETIMEDOUT") || upper.includes("TIMED OUT")) return "MongoDB connection timed out. For Atlas, add this machine's public IP to Network Access; for local MongoDB, start mongod.";
  if (upper.includes("IP" ) && (upper.includes("NOT WHITELISTED") || upper.includes("NOT ALLOWED"))) return "Atlas rejected this IP. Add this machine's public IP under Atlas → Security → Network Access.";
  if (upper.includes("AUTHENTICATION FAILED") || upper.includes("BAD AUTH")) return "MongoDB authentication failed. Verify the database username/password and URL-encode special password characters.";
  if (error?.name === "MongoParseError" || upper.includes("INVALID SCHEME") || upper.includes("URI MUST")) return "MONGO_URI is malformed. Use mongodb:// or mongodb+srv:// and URL-encode special credentials.";
  return redact(error?.message || error?.name || "Unknown MongoDB error");
}

export function getMongoConnectionIssue() { return lastConnectionIssue; }

export function validateMongoUri(uri, label = "MONGO_URI") {
  if (!uri) return `${label} is not configured.`;
  if (!/^mongodb(?:\+srv)?:\/\//i.test(uri)) return `${label} is invalid. It must begin with mongodb:// or mongodb+srv://.`;
  const scheme = uri.slice(0, uri.indexOf("://")).toLowerCase();
  if (scheme === "mongodb+srv") {
    const authority = uri.slice(uri.indexOf("://") + 3).split(/[/?#]/, 1)[0];
    const host = authority.slice(authority.lastIndexOf("@") + 1);
    if (/:[0-9]+$/.test(host)) return `${label} is invalid. mongodb+srv URIs must not specify a port.`;
  }
  try {
    const parsed = new ConnectionString(uri);
    if (!parsed.hosts.length) return `${label} is malformed. Missing hostname.`;
    if (parsed.protocol === "mongodb+srv:" && parsed.hosts.some((host) => host.includes(":"))) return `${label} is invalid. mongodb+srv URIs must not specify a port.`;
    if (parsed.username && /[<>]/.test(decodeURIComponent(parsed.username))) return `${label} contains placeholder credentials; replace them with the Atlas database user credentials.`;
    if (parsed.password && /[<>]/.test(decodeURIComponent(parsed.password))) return `${label} contains placeholder credentials; replace them with the Atlas database user credentials.`;
  } catch {
    return `${label} is malformed. Check the scheme, hostname, and URL-encoded credentials.`;
  }
  const afterScheme = uri.replace(/^mongodb(?:\+srv)?:\/\//i, "");
  const hostPart = afterScheme.includes("@") ? afterScheme.split("@").pop() : afterScheme;
  if (!hostPart || !hostPart.split(/[/?]/)[0]?.trim()) {
    return `${label} is malformed. Missing hostname.`;
  }
  return "";
}

async function connectOnce(uri, label) {
  try {
    await mongoose.connect(uri, {
      serverSelectionTimeoutMS: Number(process.env.MONGO_SERVER_SELECTION_TIMEOUT_MS || 7000),
      connectTimeoutMS: Number(process.env.MONGO_CONNECT_TIMEOUT_MS || 10000),
      socketTimeoutMS: Number(process.env.MONGO_SOCKET_TIMEOUT_MS || 45000),
      heartbeatFrequencyMS: Number(process.env.MONGO_HEARTBEAT_FREQUENCY_MS || 10000),
      maxPoolSize: Number(process.env.MONGO_MAX_POOL_SIZE || 20),
      minPoolSize: Number(process.env.MONGO_MIN_POOL_SIZE || 0),
    });
    console.info(`MongoDB connected using ${label}.`);
    return true;
  } catch (error) {
    lastConnectionIssue = diagnose(error);
    console.error(`MongoDB ${label} connection failed: ${lastConnectionIssue}`);
    return false;
  }
}

mongoose.connection.on("connected", () => {
  hasConnectedOnce = true;
  console.info("MongoDB connection established.");
});
mongoose.connection.on("reconnected", () => {
  hasConnectedOnce = true;
  console.info("MongoDB connection restored.");
});
mongoose.connection.on("disconnected", () => console.warn("MongoDB disconnected; automatic reconnection will continue."));
mongoose.connection.on("error", (error) => console.error(`MongoDB connection error: ${diagnose(error)}`));

export async function checkConnection({ includeFallback = false } = {}) {
  const primary = process.env.MONGO_URI?.trim();
  const fallback = includeFallback ? process.env.MONGO_URI_FALLBACK?.trim() : "";
  const primaryIssue = validateMongoUri(primary, "MONGO_URI");
  if (primaryIssue) {
    console.error(primaryIssue);
  } else if (await connectOnce(primary, "MONGO_URI")) return true;
  if (fallback) {
    const fallbackIssue = validateMongoUri(fallback, "MONGO_URI_FALLBACK");
    if (fallbackIssue) console.error(fallbackIssue);
    else if (await connectOnce(fallback, "MONGO_URI_FALLBACK")) return true;
  }
  return false;
}

// Auto-reconnect listeners

export default function connectDB() {
  if (!retryLoopStarted) {
    retryLoopStarted = true;
    void (async () => {
      let attempt = 0;
      while (!retryController.signal.aborted && !hasConnectedOnce) {
        attempt += 1;
        const connected = await checkConnection();
        if (connected) {
          hasConnectedOnce = true;
          break;
        } else {
          const baseDelay = Math.min(2000 * (2 ** Math.max(0, attempt - 1)), 30000);
          const delay = Math.round(baseDelay * (0.8 + Math.random() * 0.4));
          console.info(`MongoDB initial connection attempt ${attempt} failed; retrying in about ${Math.ceil(delay / 1000)} seconds.`);
          await pause(delay);
        }
      }
    })().catch((error) => console.error("MongoDB retry loop error:", diagnose(error)));
  }
  return Promise.resolve(false);
}

function pause(delay) {
  return new Promise((resolve) => {
    const signal = retryController.signal;
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, delay);
    signal.addEventListener("abort", done, { once: true });
  });
}

export function stopDBRetry() { retryController.abort(); }
