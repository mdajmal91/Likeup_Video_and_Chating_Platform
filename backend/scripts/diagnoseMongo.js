import "dotenv/config";
import dns from "node:dns/promises";
import net from "node:net";
import mongoose from "mongoose";
import ConnectionString from "mongodb-connection-string-url";
import { checkConnection, getMongoConnectionIssue } from "../config/db.js";

const uri = process.env.MONGO_URI?.trim() || "";
const report = {
  configured: Boolean(uri),
  scheme: "unknown",
  credentialsPresent: false,
  placeholderCredentials: false,
  uriStructure: "unchecked",
  hostnamePresent: false,
  hostnameResolves: false,
  mongoTargetCount: 0,
  dnsResolvedTargetCount: 0,
  srvLookup: "not-applicable",
  srvRecordCount: 0,
  reachableMongoTargets: 0,
  tcpErrorCodes: [],
  authentication: "not-tested",
  ping: "not-tested",
  connectionIssue: "",
};

function getTarget(uriValue) {
  const parsed = new ConnectionString(uriValue);
  const scheme = parsed.protocol.slice(0, -1);
  const hosts = [...parsed.hosts].map((host) => {
    if (host.startsWith("[")) {
      const end = host.indexOf("]");
      return { hostname: host.slice(1, end), port: Number(host.slice(end + 2)) || 27017 };
    }
    const colon = host.lastIndexOf(":");
    const hasPort = colon > -1 && /^\d+$/.test(host.slice(colon + 1));
    return { hostname: hasPort ? host.slice(0, colon) : host, port: hasPort ? Number(host.slice(colon + 1)) : 27017 };
  });
  report.credentialsPresent = Boolean(parsed.username || parsed.password);
  report.placeholderCredentials = /(?:<[^>]*>|\b(?:username|password|your[-_ ]?user|your[-_ ]?password)\b)/i.test(`${parsed.username}:${parsed.password}`);
  return { scheme, hosts };
}

function canReach(host, port, timeoutMs = 2500) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port });
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(result);
    };
    socket.setTimeout(timeoutMs, () => finish({ reachable: false, code: "ETIMEDOUT" }));
    socket.once("connect", () => finish({ reachable: true, code: "" }));
    socket.once("error", (error) => finish({ reachable: false, code: error.code || "TCP_CONNECT_FAILED" }));
  });
}

async function main() {
  if (!uri) {
    console.log(JSON.stringify(report, null, 2));
    console.error("MONGO_URI is missing. Set it in backend/.env; its value is never printed by this diagnostic.");
    process.exitCode = 1;
    return;
  }

  let target;
  try {
    target = getTarget(uri);
    report.scheme = target?.scheme || "invalid-or-unsupported";
    if (!target?.hosts?.length || !["mongodb", "mongodb+srv"].includes(target.scheme)) {
      report.uriStructure = "missing-hostname-or-malformed-authority";
      throw new Error("invalid URI");
    }
    report.hostnamePresent = true;
    report.uriStructure = "valid";
    report.hostnamePresent = true;
  } catch {
    console.log(JSON.stringify(report, null, 2));
    report.uriStructure = "invalid-mongodb-connection-string";
    console.error("MONGO_URI is malformed. Use an Atlas connection string with the real hostname and URL-encoded credentials.");
    process.exitCode = 1;
    return;
  }

  let targets = [];
  try {
    const resolutions = await Promise.all(target.hosts.map((host) => dns.lookup(host.hostname, { all: true }).then((items) => ({ items }), () => ({ items: [] }))));
    report.hostnameResolves = resolutions.some(({ items }) => items.length > 0);
    report.mongoTargetCount = target.hosts.length;
    report.dnsResolvedTargetCount = resolutions.filter(({ items }) => items.length > 0).length;
    targets = target.scheme === "mongodb" ? target.hosts.filter((host, index) => resolutions[index].items.length).map((host) => ({ host: host.hostname, port: host.port })) : [];
  } catch (error) {
    report.hostnameDnsError = error.code || "DNS_LOOKUP_FAILED";
  }

  if (target.scheme === "mongodb+srv") {
    try {
      const records = await dns.resolveSrv(`_mongodb._tcp.${target.hosts[0].hostname}`);
      report.srvRecordCount = records.length;
      report.srvLookup = records.length ? "resolved" : "empty";
      targets = records.slice(0, 8).map(({ name, port }) => ({ host: name, port }));
    } catch (error) {
      report.srvLookup = error.code || "failed";
    }
  }

  const reachability = await Promise.all(targets.map(({ host, port }) => canReach(host, port)));
  report.reachableMongoTargets = reachability.filter((item) => item.reachable).length;
  report.tcpErrorCodes = [...new Set(reachability.filter((item) => item.code).map((item) => item.code))];

  if (report.reachableMongoTargets > 0) {
    try {
      const connected = await checkConnection({ includeFallback: false });
      report.authentication = connected ? "connected" : "failed";
      report.connectionIssue = connected ? "" : getMongoConnectionIssue();
      if (connected) {
        await mongoose.connection.db.admin().command({ ping: 1 });
        report.ping = "passed";
      }
    } catch (error) {
      report.authentication = error.code || error.name || "failed";
      report.connectionIssue = getMongoConnectionIssue();
    } finally {
      await mongoose.disconnect().catch(() => {});
    }
  } else {
    report.authentication = "not-tested-network-unreachable";
    report.ping = "not-tested-network-unreachable";
    report.connectionIssue = report.tcpErrorCodes.includes("EACCES") || report.tcpErrorCodes.includes("EPERM")
      ? "The current runtime denied outbound MongoDB TCP connections (EACCES/EPERM). Check its network policy; if outbound TCP 27017 is permitted, verify Atlas Network Access for this machine."
      : "No MongoDB target accepted a TCP connection; check Atlas Network Access, local firewall/VPN, and outbound TCP 27017.";
  }

  console.log(JSON.stringify(report, null, 2));
  if (report.authentication !== "connected" || report.ping !== "passed") process.exitCode = 1;
}

await main();
