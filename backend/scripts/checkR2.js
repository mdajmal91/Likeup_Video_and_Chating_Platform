import "dotenv/config";
import dns from "node:dns/promises";
import net from "node:net";
import tls from "node:tls";
import https from "node:https";
import { randomUUID } from "node:crypto";
import { GetObjectCommand, PutObjectCommand, DeleteObjectCommand } from "@aws-sdk/client-s3";
import { getR2Client, getR2Config } from "../config/r2.js";

const fixes = {
  ENOTFOUND: "DNS could not resolve the R2 host; set Windows DNS to 1.1.1.1 or 8.8.8.8.",
  EAI_AGAIN: "DNS lookup timed out; set Windows DNS to 1.1.1.1 or 8.8.8.8 and retry.",
  ETIMEDOUT: "Allow outbound TCP 443 through firewall, VPN, antivirus, and ISP filtering.",
  ECONNRESET: "Allow outbound TCP 443; inspect VPN/firewall/antivirus HTTPS filtering.",
  EPROTO: "TLS negotiation failed; allow the R2 host through TLS inspection or set NODE_EXTRA_CA_CERTS to the trusted inspection root certificate.",
  CERT_HAS_EXPIRED: "Correct the system clock and verify the TLS certificate chain.",
  UNABLE_TO_VERIFY_LEAF_SIGNATURE: "Set NODE_EXTRA_CA_CERTS to the trusted corporate/antivirus root certificate when TLS inspection is enabled.",
  SignatureDoesNotMatch: "Check R2 key values and synchronize Windows date/time.",
  InvalidAccessKeyId: "Check R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY in backend/.env.",
  AccessDenied: "Grant the R2 API token Object Read & Write access to this bucket.",
  NoSuchBucket: "Check R2_BUCKET and the account endpoint.",
};

function report(name, passed, detail, code = "") {
  console.log(`${passed ? "PASS" : "FAIL"} ${name}: ${detail}${!passed ? ` Fix: ${fixes[code] || "Check backend/.env variable names, bucket permissions, and R2 endpoint."}` : ""}`);
}

function connectTcp(host, address) {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host: address, port: 443, family: 4 });
    socket.setTimeout(5000);
    socket.once("connect", () => { socket.destroy(); resolve(); });
    socket.once("timeout", () => { socket.destroy(); reject(Object.assign(new Error("TCP timeout"), { code: "ETIMEDOUT" })); });
    socket.once("error", reject);
  });
}

function connectTls(host, address) {
  return new Promise((resolve, reject) => {
    const socket = tls.connect({ host: address, port: 443, servername: host, family: 4, rejectUnauthorized: true });
    socket.setTimeout(7000);
    socket.once("secureConnect", () => { socket.end(); resolve(); });
    socket.once("timeout", () => { socket.destroy(); reject(Object.assign(new Error("TLS timeout"), { code: "ETIMEDOUT" })); });
    socket.once("error", reject);
  });
}

function responseDate(host) {
  return new Promise((resolve, reject) => {
    const request = https.request({ hostname: host, method: "HEAD", path: "/", timeout: 7000, lookup: (name, options, callback) => dns.lookup(name, { family: 4, all: false }, callback) }, (response) => {
      response.resume();
      resolve(response.headers.date || "");
    });
    request.once("timeout", () => request.destroy(Object.assign(new Error("HTTPS timeout"), { code: "ETIMEDOUT" })));
    request.once("error", reject);
    request.end();
  });
}

async function main() {
  let config;
  try { config = getR2Config(); }
  catch (error) { report("Configuration", false, `${error.code || "R2_CONFIGURATION_ERROR"}: ${error.message}`, error.code); process.exitCode = 1; return; }
  const host = new URL(config.endpoint).hostname;
  let address;
  try {
    let dnsTimer;
    try {
      [address] = await Promise.race([
        dns.resolve4(host),
        new Promise((_, reject) => { dnsTimer = setTimeout(() => reject(Object.assign(new Error("DNS lookup timed out"), { code: "EAI_AGAIN" })), 5000); }),
      ]);
    } finally { clearTimeout(dnsTimer); }
    report("DNS IPv4", true, `${host} resolved to an IPv4 address`);
  } catch (error) { report("DNS IPv4", false, error.code || "lookup failed", ["ETIMEDOUT", "ETIMEOUT"].includes(error.code) ? "EAI_AGAIN" : error.code); process.exitCode = 1; return; }
  try { await connectTcp(host, address); report("TCP 443", true, "outbound TCP connection succeeded"); }
  catch (error) { report("TCP 443", false, error.code || "connection failed", error.code); process.exitCode = 1; return; }
  try { await connectTls(host, address); report("TLS", true, "certificate validation and TLS handshake succeeded"); }
  catch (error) { report("TLS", false, error.code || "handshake failed", error.code); process.exitCode = 1; return; }
  try {
    const date = await responseDate(host);
    if (!date) throw Object.assign(new Error("R2 response did not include Date header"), { code: "R2_DATE_MISSING" });
    const skew = Math.abs(Date.now() - Date.parse(date));
    const ok = Number.isFinite(skew) && skew <= 5 * 60_000;
    report("System time skew", ok, ok ? `within ${Math.round(skew / 1000)} seconds of the R2 response` : `difference is ${Math.round(skew / 1000)} seconds; synchronize Windows time`, "SignatureDoesNotMatch");
    if (!ok) process.exitCode = 1;
  } catch (error) { report("System time skew", false, error.code || "R2 response Date unavailable", error.code); process.exitCode = 1; return; }

  const key = `likeup-diagnostics/${randomUUID()}.txt`;
  const body = Buffer.from("likeup-r2-check\n", "utf8");
  const client = getR2Client();
  let putSucceeded = false;
  try {
    await client.send(new PutObjectCommand({ Bucket: config.bucketName, Key: key, Body: body, ContentLength: body.length, ContentType: "text/plain" }));
    putSucceeded = true;
    report("PutObject", true, "temporary diagnostic object created");
  } catch (error) { report("PutObject", false, error.Code || error.code || error.name, error.Code || error.code); process.exitCode = 1; }
  try {
    if (!putSucceeded) throw Object.assign(new Error("PutObject failed"), { code: "PREVIOUS_STEP_FAILED" });
    const result = await client.send(new GetObjectCommand({ Bucket: config.bucketName, Key: key }));
    const received = Buffer.from(await result.Body.transformToByteArray());
    if (!received.equals(body)) throw Object.assign(new Error("Downloaded body did not match"), { code: "R2_BODY_MISMATCH" });
    report("GetObject", true, "diagnostic object contents verified");
  } catch (error) { report("GetObject", false, error.Code || error.code || error.name, error.Code || error.code); process.exitCode = 1; }
  try {
    if (putSucceeded) await client.send(new DeleteObjectCommand({ Bucket: config.bucketName, Key: key }));
    report("DeleteObject", putSucceeded, putSucceeded ? "temporary diagnostic object removed" : "not attempted because PutObject failed", putSucceeded ? "" : "PREVIOUS_STEP_FAILED");
    if (!putSucceeded) process.exitCode = 1;
  } catch (error) { report("DeleteObject", false, error.Code || error.code || error.name, error.Code || error.code); process.exitCode = 1; }
}

main().catch((error) => { report("R2 diagnostic", false, error.code || error.name || "unexpected failure", error.code); process.exitCode = 1; });
