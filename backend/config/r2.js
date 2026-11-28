import { S3Client } from "@aws-sdk/client-s3";
import { NodeHttpHandler } from "@smithy/node-http-handler";
import dns from "node:dns";
import https from "node:https";
import { getUploadLimits } from "./uploadLimits.js";

let client;
let httpsAgent;
const endpointWarnings = new Set();

function positiveInteger(value, name, fallback) {
  if (value === undefined || value === "") return fallback;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    const error = new Error(`${name} must be a positive whole number.`);
    error.code = "R2_INVALID_CONFIGURATION";
    throw error;
  }
  return parsed;
}

export function getR2Config() {
  const accountId = process.env.R2_ACCOUNT_ID?.trim();
  const accessKeyId = process.env.R2_ACCESS_KEY_ID?.trim();
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY?.trim();
  const bucketName = (process.env.R2_BUCKET || process.env.R2_BUCKET_NAME)?.trim();
  const missing = [
    !accountId && "R2_ACCOUNT_ID",
    !accessKeyId && "R2_ACCESS_KEY_ID",
    !secretAccessKey && "R2_SECRET_ACCESS_KEY",
    !bucketName && "R2_BUCKET_NAME",
  ].filter(Boolean);

  if (missing.length) {
    const error = new Error(`R2 is not configured. Missing: ${missing.join(", ")}`);
    error.code = "R2_NOT_CONFIGURED";
    throw error;
  }

  const uploadLimits = getUploadLimits();
  const defaultEndpoint = `https://${accountId}.r2.cloudflarestorage.com`;
  const configuredEndpoint = process.env.R2_ENDPOINT?.trim() || defaultEndpoint;
  let endpoint = configuredEndpoint;
  if (!/^https?:\/\//i.test(endpoint)) {
    endpoint = `https://${endpoint}`;
    warnEndpointOnce("R2_ENDPOINT did not include a scheme; added https://.");
  }
  if (/\/+\s*$/.test(endpoint)) warnEndpointOnce("R2_ENDPOINT had trailing slashes; removed them.");
  endpoint = endpoint.replace(/\/+$/, "");
  let parsedEndpoint;
  try { parsedEndpoint = new URL(endpoint); }
  catch {
    const error = new Error("R2_ENDPOINT is invalid. Use https://<ACCOUNT_ID>.r2.cloudflarestorage.com or a valid S3-compatible endpoint.");
    error.code = "R2_INVALID_CONFIGURATION";
    throw error;
  }
  if (parsedEndpoint.pathname && parsedEndpoint.pathname !== "/") {
    endpoint = defaultEndpoint;
    warnEndpointOnce("R2_ENDPOINT included a path (often the bucket name); corrected it to the account endpoint.");
  }
  if (parsedEndpoint.hostname.toLowerCase().startsWith(`${bucketName.toLowerCase()}.`) && parsedEndpoint.hostname.endsWith(".r2.cloudflarestorage.com")) {
    endpoint = defaultEndpoint;
    warnEndpointOnce("R2_ENDPOINT included the bucket in the hostname; corrected it to the account endpoint.");
  }
  if (!endpoint.startsWith(defaultEndpoint) && parsedEndpoint.protocol !== "https:") {
    parsedEndpoint.protocol = "https:";
    endpoint = parsedEndpoint.toString().replace(/\/+$/, "");
    warnEndpointOnce("R2_ENDPOINT must use HTTPS; corrected the scheme.");
  }
  const storageDriver = (process.env.STORAGE_DRIVER || "auto").trim().toLowerCase();
  if (!["r2", "local", "auto", "cloudinary"].includes(storageDriver)) {
    const error = new Error("STORAGE_DRIVER must be r2, local, auto, or cloudinary.");
    error.code = "R2_INVALID_CONFIGURATION";
    throw error;
  }

  return {
    accountId,
    accessKeyId,
    secretAccessKey,
    bucketName,
    endpoint,
    storageDriver,
    publicBaseUrl: process.env.R2_PUBLIC_BASE_URL?.trim().replace(/\/+$/, "") || "",
    ...uploadLimits,
    sessionTtlHours: positiveInteger(process.env.R2_UPLOAD_SESSION_TTL_HOURS, "R2_UPLOAD_SESSION_TTL_HOURS", 24),
  };
}

function warnEndpointOnce(message) {
  if (endpointWarnings.has(message)) return;
  endpointWarnings.add(message);
  console.warn(message);
}

export function validateR2Environment() {
  try {
    const config = getR2Config();
    return {
      configured: true,
      endpoint: config.endpoint,
      storageDriver: config.storageDriver,
      publicBaseUrlConfigured: Boolean(config.publicBaseUrl),
      partSize: config.partSize,
      maxVideoSize: config.maxVideoSize,
    };
  } catch (error) {
    return { configured: false, message: error.message, code: error.code || "R2_CONFIGURATION_ERROR" };
  }
}

export function getR2Client() {
  const config = getR2Config();
  if (!client) {
    if (!httpsAgent) {
      httpsAgent = new https.Agent({
        timeout: 120_000,
        keepAlive: true,
        lookup(hostname, options, callback) {
          if (typeof options === "function") callback = options;
          dns.lookup(hostname, { family: 4, all: false }, callback);
        },
      });
    }
    client = new S3Client({
      endpoint: config.endpoint,
      region: "auto",
      forcePathStyle: true,
      maxAttempts: 5,
      retryMode: "adaptive",
      requestHandler: new NodeHttpHandler({
        connectionTimeout: 10_000,
        requestTimeout: 120_000,
        httpsAgent,
      }),
      credentials: {
        accessKeyId: config.accessKeyId,
        secretAccessKey: config.secretAccessKey,
      },
    });
  }
  return client;
}

export function getPublicObjectUrl(objectKey) {
  const { publicBaseUrl } = getR2Config();
  if (!publicBaseUrl) return "";
  const encodedKey = objectKey.split("/").map(encodeURIComponent).join("/");
  return `${publicBaseUrl}/${encodedKey}`;
}
