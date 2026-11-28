import crypto from "node:crypto";
import fs from "node:fs";

const INLINE_SCRIPT_PATTERN = /<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi;

// The Vite build bootstraps the saved theme with a tiny inline script. Instead of
// weakening the CSP with 'unsafe-inline', allow those exact scripts by hash.
export function inlineScriptHashes(indexHtmlPath) {
  try {
    const html = fs.readFileSync(indexHtmlPath, "utf8");
    const hashes = new Set();

    for (const match of html.matchAll(INLINE_SCRIPT_PATTERN)) {
      const code = match[1];

      if (!code || !code.trim()) continue;

      const digest = crypto
        .createHash("sha256")
        .update(code, "utf8")
        .digest("base64");

      hashes.add(`'sha256-${digest}'`);
    }

    return [...hashes];
  } catch {
    return [];
  }
}

// Remote media (Cloudinary, R2 public buckets, TURN) must stay loadable while
// scripts remain same-origin only.
export function buildContentSecurityPolicy(scriptHashes = []) {
  return {
    "default-src": ["'self'"],
    "base-uri": ["'self'"],
    "font-src": ["'self'", "https:", "data:"],
    "form-action": ["'self'"],
    "frame-ancestors": ["'self'"],
    "img-src": ["'self'", "data:", "blob:", "https:"],
    "media-src": ["'self'", "blob:", "https:"],
    "object-src": ["'none'"],
    "script-src": ["'self'", ...scriptHashes],
    "script-src-attr": ["'none'"],
    "style-src": ["'self'", "https:", "'unsafe-inline'"],
    "connect-src": ["'self'", "https:", "wss:"],
    "worker-src": ["'self'", "blob:"],
  };
}
