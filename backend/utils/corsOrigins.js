const ONRENDER_ORIGIN = /^https:\/\/[a-z0-9-]+\.onrender\.com$/i;

export function createAllowedOrigins() {
  return new Set(
    [
      "http://localhost:5001",
      "http://localhost:5173",
      "http://127.0.0.1:5001",
      "http://127.0.0.1:5173",
      ...(process.env.CLIENT_URLS || "").split(","),
      process.env.CLIENT_URL || "",
      process.env.FRONTEND_URL || "",
      process.env.RENDER_EXTERNAL_URL || "",
      "https://likeup-video-and-chating-platform.onrender.com",
      "https://likeup-video-and-chating-platform-1.onrender.com",
    ]
      .map((origin) => origin.trim().replace(/\/+$/, ""))
      .filter(Boolean)
  );
}

export function isAllowedOrigin(origin, allowedOrigins = createAllowedOrigins()) {
  if (!origin) return true;

  if (allowedOrigins.has(origin)) return true;

  if (ONRENDER_ORIGIN.test(origin)) return true;

  const configuredPattern = process.env.CLIENT_URL_PATTERN;

  if (configuredPattern && new RegExp(configuredPattern).test(origin))
    return true;

  return false;
}
