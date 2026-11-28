export function normalizeETag(value) {
  return typeof value === "string" ? value.trim().replace(/^\"|\"$/g, "") : "";
}
