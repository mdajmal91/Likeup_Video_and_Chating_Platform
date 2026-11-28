const MiB = 1024 * 1024;
const GiB = 1024 * MiB;
const TiB = 1024 * GiB;
const MIN_R2_PART_SIZE = 5 * MiB;
const MAX_R2_PART_SIZE = 5 * GiB;
const MAX_R2_OBJECT_SIZE = 5 * TiB;
const MAX_R2_PARTS = 10_000;

function invalid(message) {
  const error = new Error(message);
  error.code = "R2_INVALID_CONFIGURATION";
  throw error;
}

function positiveBytes(value, name, fallback) {
  if (value === undefined || value === "") return fallback;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) invalid(`${name} must be a positive whole number.`);
  return parsed;
}

function bytesFromUnits(value, name, bytesPerUnit, fallback) {
  if (value === undefined || value === "") return fallback;
  const parsed = Number(value) * bytesPerUnit;
  if (!Number.isSafeInteger(parsed) || parsed <= 0) invalid(`${name} must produce a positive, safe byte limit.`);
  return parsed;
}

export function getUploadLimits() {
  const configuredPartSize = process.env.UPLOAD_PART_SIZE_MB
    ? bytesFromUnits(process.env.UPLOAD_PART_SIZE_MB, "UPLOAD_PART_SIZE_MB", MiB)
    : process.env.MAX_UPLOAD_CHUNK_MB
      ? bytesFromUnits(process.env.MAX_UPLOAD_CHUNK_MB, "MAX_UPLOAD_CHUNK_MB", MiB)
      : positiveBytes(process.env.R2_PART_SIZE_BYTES, "R2_PART_SIZE_BYTES", 128 * MiB);
  if (configuredPartSize < MIN_R2_PART_SIZE || configuredPartSize > MAX_R2_PART_SIZE) {
    invalid(`Upload chunk size must be between ${MIN_R2_PART_SIZE} bytes and ${MAX_R2_PART_SIZE} bytes for R2 multipart uploads.`);
  }

  const configuredVideoLimit = bytesFromUnits(
    process.env.MAX_VIDEO_SIZE_GB,
    "MAX_VIDEO_SIZE_GB",
    GiB,
    bytesFromUnits(process.env.MAX_VIDEO_MB, "MAX_VIDEO_MB", MiB, 10 * GiB)
  );
  const maxVideoSize = positiveBytes(process.env.R2_MAX_VIDEO_SIZE_BYTES, "R2_MAX_VIDEO_SIZE_BYTES", configuredVideoLimit);
  const configuredReelLimit = bytesFromUnits(process.env.MAX_REEL_SIZE_GB, "MAX_REEL_SIZE_GB", GiB, maxVideoSize);
  const maxReelSize = positiveBytes(process.env.R2_MAX_REEL_SIZE_BYTES, "R2_MAX_REEL_SIZE_BYTES", configuredReelLimit);
  const providerCapacity = Math.min(MAX_R2_OBJECT_SIZE, configuredPartSize * MAX_R2_PARTS);
  if (maxVideoSize > providerCapacity || maxReelSize > providerCapacity) {
    invalid(`Configured video/reel size exceeds R2 multipart capacity for ${configuredPartSize}-byte parts (${providerCapacity} bytes).`);
  }
  const maxUploadConcurrency = Number(process.env.MAX_UPLOAD_CONCURRENCY || 3);
  if (!Number.isInteger(maxUploadConcurrency) || maxUploadConcurrency < 1 || maxUploadConcurrency > 10) {
    invalid("MAX_UPLOAD_CONCURRENCY must be an integer between 1 and 10.");
  }

  return {
    provider: "Cloudflare R2",
    maxVideoSize,
    maxReelSize,
    maxPostMediaSize: bytesFromUnits(process.env.MAX_POST_MEDIA_SIZE_MB, "MAX_POST_MEDIA_SIZE_MB", MiB, 100 * MiB),
    maxImageSize: bytesFromUnits(process.env.MAX_IMAGE_SIZE_MB, "MAX_IMAGE_SIZE_MB", MiB, 10 * MiB),
    partSize: configuredPartSize,
    maxUploadConcurrency,
    maxParts: MAX_R2_PARTS,
    providerMaxObjectSize: MAX_R2_OBJECT_SIZE,
  };
}

export { MiB, GiB, TiB, MIN_R2_PART_SIZE, MAX_R2_PART_SIZE, MAX_R2_OBJECT_SIZE, MAX_R2_PARTS };
