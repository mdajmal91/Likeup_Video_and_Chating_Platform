import { HeadBucketCommand } from "@aws-sdk/client-s3";
import { getR2Client, getR2Config } from "../config/r2.js";

let state = { r2: "degraded", checkedAt: null, errorCode: "not_checked", driver: "local" };
let timer;
let probePromise;
const loggedFailureCodes = new Set();

function exactFix(code) {
  if (["ENOTFOUND", "EAI_AGAIN"].includes(code)) return "DNS could not resolve the host; set Windows DNS to 1.1.1.1 or 8.8.8.8.";
  if (["ETIMEDOUT", "ECONNRESET", "ECONNREFUSED", "EHOSTUNREACH"].includes(code)) return "Allow outbound TCP 443 through the firewall, VPN, antivirus, and ISP network.";
  if (["EPROTO", "CERT_HAS_EXPIRED", "UNABLE_TO_VERIFY_LEAF_SIGNATURE", "ERR_TLS_CERT_ALTNAME_INVALID"].includes(code)) return "Check TLS inspection; set NODE_EXTRA_CA_CERTS to the trusted corporate/antivirus root certificate if inspection is required.";
  if (["SignatureDoesNotMatch", "InvalidAccessKeyId"].includes(code)) return "Check R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY and synchronize Windows time.";
  if (code === "AccessDenied") return "Grant the R2 token Object Read & Write access to this bucket.";
  if (code === "NoSuchBucket") return "Check R2_BUCKET and R2_ACCOUNT_ID; R2_ENDPOINT must be the account endpoint without a bucket path.";
  if (code === "R2_NOT_CONFIGURED") return "Set the missing R2 variable names in backend/.env, or use STORAGE_DRIVER=local.";
  return "Check R2_ENDPOINT, bucket configuration, outbound network access, and R2 token permissions.";
}

export function recordR2Failure(error) {
  const code = String(error?.Code || error?.code || error?.name || "R2_UNAVAILABLE");
  state = { r2: ["R2_NOT_CONFIGURED", "R2_INVALID_CONFIGURATION"].includes(code) ? "down" : "degraded", checkedAt: new Date().toISOString(), errorCode: code, driver: "local" };
  if (!loggedFailureCodes.has(code)) {
    loggedFailureCodes.add(code);
    console.warn(`R2 is unavailable (${code}). Fix: ${exactFix(code)}`);
  }
}

export function recordR2Success() {
  state = { r2: "ok", checkedAt: new Date().toISOString(), errorCode: "", driver: "r2" };
  loggedFailureCodes.clear();
}

export function getStorageDriverActive() {
  const configured = (process.env.STORAGE_DRIVER || "auto").trim().toLowerCase();
  if (configured === "cloudinary") return "cloudinary";
  if (configured === "local") return "local";
  if (configured === "r2") return "r2";
  if (configured === "auto" && process.env.CLOUDINARY_CLOUD_NAME && process.env.CLOUDINARY_API_KEY && process.env.CLOUDINARY_API_SECRET) return "cloudinary";
  return state.r2 === "ok" ? "r2" : "local";
}

export function getStorageHealth() {
  const driver = getStorageDriverActive();
  return { r2: state.r2, storageDriverActive: driver, storageCheckedAt: state.checkedAt, storageErrorCode: state.errorCode };
}

export async function checkR2Health(timeoutMs = 5000) {
  if (probePromise) return probePromise;
  probePromise = (async () => {
    let timerId;
    try {
      const config = getR2Config();
      const probe = getR2Client().send(new HeadBucketCommand({ Bucket: config.bucketName }));
      await Promise.race([
        probe,
        new Promise((_, reject) => {
          timerId = setTimeout(() => reject(Object.assign(new Error("R2 health check timed out."), { code: "ETIMEDOUT" })), timeoutMs);
          timerId.unref?.();
        }),
      ]);
      recordR2Success();
    } catch (error) {
      const errorCode = error?.Code || error?.code || error?.name || "R2_UNAVAILABLE";
      const configFailure = ["R2_NOT_CONFIGURED", "R2_INVALID_CONFIGURATION"].includes(errorCode);
      recordR2Failure(Object.assign(error, { code: errorCode }));
      if (configFailure) state = { ...state, r2: "down" };
    } finally {
      if (timerId) clearTimeout(timerId);
      probePromise = null;
    }
    return getStorageHealth();
  })();
  return probePromise;
}

export function startStorageHealthMonitor() {
  if (timer) return;
  void checkR2Health();
  timer = setInterval(() => { void checkR2Health(); }, 60_000);
  timer.unref?.();
}

export function stopStorageHealthMonitor() {
  if (timer) clearInterval(timer);
  timer = undefined;
}
