import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListPartsCommand,
  UploadPartCommand,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { randomUUID } from "crypto";
import path from "path";
import UploadSession from "../models/UploadSession.js";
import Post from "../models/Post.js";
import { getR2Client, getR2Config } from "../config/r2.js";
import { storeMediaBuffer, deleteStoredMedia } from "../utils/mediaStorage.js";
import { normalizeETag } from "../utils/etag.js";
import { recordR2Failure } from "../services/storageHealth.js";
import cloudinary, { isCloudinaryConfigured } from "../config/cloudinary.js";
import { getUploadLimits } from "../config/uploadLimits.js";

const MiB = 1024 * 1024;
const MAX_PARTS = 10_000;
const URL_TTL_SECONDS = 15 * 60;
const DOWNLOAD_URL_TTL_SECONDS = 60 * 60;
const MIME_TYPES = {
  jpg: { contentType: "image/jpeg", resourceType: "image" },
  jpeg: { contentType: "image/jpeg", resourceType: "image" },
  png: { contentType: "image/png", resourceType: "image" },
  webp: { contentType: "image/webp", resourceType: "image" },
  avif: { contentType: "image/avif", resourceType: "image" },
  mp4: { contentType: "video/mp4", resourceType: "video" },
  m4v: { contentType: "video/mp4", resourceType: "video" },
  mov: { contentType: "video/quicktime", resourceType: "video" },
  webm: { contentType: "video/webm", resourceType: "video" },
  mkv: { contentType: "video/x-matroska", resourceType: "video" },
  avi: { contentType: "video/x-msvideo", resourceType: "video" },
  "3gp": { contentType: "video/3gpp", resourceType: "video" },
  mpg: { contentType: "video/mpeg", resourceType: "video" },
  mpeg: { contentType: "video/mpeg", resourceType: "video" },
};

function httpError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function safeProviderMessage(code, httpStatus) {
  if (["ECONNRESET", "ETIMEDOUT", "EHOSTUNREACH", "ENOTFOUND", "EAI_AGAIN", "ECONNREFUSED", "EACCES", "EPERM", "EPROTO"].includes(code)) return "Could not establish a connection to Cloudflare R2. Check outbound network access, DNS, TLS inspection and endpoint availability.";
  if (["AccessDenied", "AccessDeniedException"].includes(code) || httpStatus === 403) return "R2 denied this request. Check the token permissions for the configured bucket.";
  if (code === "NoSuchBucket") return "The configured R2 bucket was not found. Check R2_BUCKET_NAME.";
  if (["InvalidAccessKeyId", "SignatureDoesNotMatch"].includes(code)) return "R2 rejected the credentials or request signature. Check the access key, endpoint, region and server clock.";
  if (["NoSuchUpload", "NoSuchUploadException"].includes(code)) return "R2 no longer has this multipart upload. Start a new upload.";
  if (code === "InvalidPart") return "R2 could not match one or more uploaded parts. Retry the missing part and complete again.";
  if (code === "EntityTooSmall") return "An upload part is smaller than the minimum allowed size. Retry with the configured part size.";
  if (["RequestTimeout", "RequestTimeoutException", "SlowDown", "ServiceUnavailable", "InternalError"].includes(code) || httpStatus >= 500) return "Cloudflare R2 is temporarily unavailable. Retry this operation shortly.";
  return "Cloudflare R2 rejected the multipart request. Check the storage configuration and retry.";
}

function handleError(res, error, label, context = {}) {
  const metadata = error?.$metadata || {};
  const providerCode = error?.Code || error?.code || error?.name || "";
  const httpStatus = Number(metadata.httpStatusCode || error?.statusCode || error?.status || 0) || null;
  const requestId = metadata.requestId || metadata.extendedRequestId || error?.requestId || "";
  const isProviderError = Boolean(metadata.httpStatusCode || metadata.requestId || error?.$fault
    || (context.operation === "CreateMultipartUpload" && error?.code));
  if (!error.status && (isProviderError || ["ECONNRESET", "ETIMEDOUT", "EHOSTUNREACH", "ENOTFOUND", "EAI_AGAIN", "ECONNREFUSED", "EPROTO", "CERT_HAS_EXPIRED", "UNABLE_TO_VERIFY_LEAF_SIGNATURE"].includes(providerCode))) recordR2Failure(error);
  let credentialsLoaded = context.credentialsLoaded;
  if (credentialsLoaded === undefined) {
    try { getR2Config(); credentialsLoaded = true; }
    catch { credentialsLoaded = false; }
  }
  const diagnostic = {
    operation: context.operation || label,
    providerErrorCode: isProviderError ? providerCode : "",
    httpStatus,
    requestId,
    credentialsLoaded,
    storageDriver: (process.env.STORAGE_DRIVER || "auto").trim().toLowerCase(),
    r2EndpointReached: Boolean(context.r2EndpointReached || requestId || metadata.httpStatusCode),
    bucketReached: Boolean(context.bucketReached),
    uploadSessionState: context.uploadSessionState || "unknown",
  };
  if (error.code === "R2_NOT_CONFIGURED" || error.code === "R2_INVALID_CONFIGURATION") {
    return res.status(503).json({ success: false, message: error.message, diagnostic: { ...diagnostic, missingConfiguration: error.code === "R2_NOT_CONFIGURED" ? error.message.match(/Missing: (.*)$/)?.[1]?.split(", ") || [] : [] } });
  }
  if (error.status) {
    return res.status(error.status).json({ success: false, message: error.message, diagnostic });
  }
  const networkFailure = ["ECONNRESET", "ETIMEDOUT", "EHOSTUNREACH", "ENOTFOUND", "EAI_AGAIN", "ECONNREFUSED", "EACCES", "EPERM", "EPROTO", "CERT_HAS_EXPIRED", "UNABLE_TO_VERIFY_LEAF_SIGNATURE"].includes(providerCode);
  const responseStatus = networkFailure ? 503 : isProviderError ? (httpStatus === 403 ? 403 : httpStatus === 404 ? 404 : httpStatus >= 500 ? 503 : 502) : 500;
  console.error(JSON.stringify({ level: "error", event: "r2_multipart_failure", operation: diagnostic.operation, providerErrorCode: diagnostic.providerErrorCode, httpStatus, requestId, requestTraceId: res.getHeader("X-Request-Id") || "" }));
  return res.status(responseStatus).json({
    success: false,
    message: isProviderError ? safeProviderMessage(providerCode, httpStatus) : `${label} failed. Check the operation and retry.`,
    diagnostic,
  });
}

function getValidatedFile(body, config) {
  if (typeof body.fileName !== "string" || !body.fileName.trim() || body.fileName.length > 255) {
    throw httpError(400, "A valid fileName is required.");
  }

  const fileName = path.basename(body.fileName.replace(/\\/g, "/")).trim();
  const extension = path.extname(fileName).slice(1).toLowerCase();
  const type = MIME_TYPES[extension];
  if (!type) {
    throw httpError(415, "This file extension is not supported.");
  }

  const requestedType = typeof body.contentType === "string" ? body.contentType.trim().toLowerCase() : "";
  if (requestedType && requestedType !== type.contentType) {
    throw httpError(415, "The file extension and MIME type do not match.");
  }

  const fileSize = Number(body.fileSize);
  if (!Number.isSafeInteger(fileSize) || fileSize <= 0) {
    throw httpError(400, "A valid fileSize is required.");
  }

  const isReel = String(body.postType || "").toLowerCase() === "reel";
  const maximum = type.resourceType === "video"
    ? isReel ? config.maxReelSize : config.maxVideoSize
    : config.maxImageSize;
  if (fileSize > maximum) {
    throw httpError(
      413,
      `${isReel ? "Reel" : type.resourceType === "video" ? "Video" : "Image"} exceeds the configured maximum of ${maximum} bytes.`
    );
  }

  const totalParts = Math.ceil(fileSize / config.partSize);
  if (totalParts > MAX_PARTS) {
    throw httpError(413, "This file requires more parts than the storage provider allows.");
  }

  return { fileName, fileSize, extension, ...type, totalParts };
}

async function getAllParts(client, config, session) {
  const parts = [];
  let partNumberMarker;
  let isTruncated = true;

  while (isTruncated) {
    const response = await client.send(new ListPartsCommand({
      Bucket: config.bucketName,
      Key: session.objectKey,
      UploadId: session.uploadId,
      PartNumberMarker: partNumberMarker,
    }));
    parts.push(...(response.Parts || []));
    isTruncated = Boolean(response.IsTruncated);
    partNumberMarker = response.NextPartNumberMarker;
  }
  return parts;
}

function publicUpload(session, maxUploadConcurrency = 3) {
  return {
    uploadId: session.uploadId,
    objectKey: session.objectKey,
    fileName: session.fileName,
    contentType: session.contentType,
    resourceType: session.resourceType,
    fileSize: session.fileSize,
    partSize: session.partSize,
    totalParts: session.totalParts,
    maxUploadConcurrency,
    status: session.status,
    expiresAt: session.expiresAt,
  };
}

export async function getMultipartUploadStatus(req, res) {
  try {
    const config = getR2Config();
    const session = await UploadSession.findOne({ uploadId: req.params.uploadId, owner: req.user._id });
    if (!session) throw httpError(404, "Upload not found.");
    const parts = session.status === "uploading"
      ? await getAllParts(getR2Client(), config, session)
      : [];
    return res.json({
      success: true,
      upload: {
        ...publicUpload(session, config.maxUploadConcurrency),
        completedParts: parts.map(({ PartNumber, ETag }) => ({ partNumber: PartNumber, etag: ETag })),
      },
    });
  } catch (error) {
    return handleError(res, error, "Get multipart upload status");
  }
}

export async function createMultipartUpload(req, res) {
  let client;
  let createdUploadId;
  let createdObjectKey;
  let credentialsLoaded = false;
  let bucketReached = false;
  let r2EndpointReached = false;
  let operation = "Load R2 configuration";
  let uploadSessionState = "not-created";
  try {
    const config = getR2Config();
    credentialsLoaded = true;
    if (!config.publicBaseUrl) throw httpError(503, "R2_PUBLIC_BASE_URL is required for durable published media URLs.");
    client = getR2Client();
    const file = getValidatedFile(req.body || {}, config);

    const idempotencyKey = typeof req.body.idempotencyKey === "string" ? req.body.idempotencyKey.trim() : "";
    if (!/^[a-z\d-]{20,64}$/i.test(idempotencyKey)) throw httpError(400, "A valid upload idempotency key is required.");
    const existingSession = req.body.resumeUploadId
      ? await UploadSession.findOne({
          uploadId: String(req.body.resumeUploadId),
          owner: req.user._id,
          status: { $in: ["uploading", "completed", "published"] },
          expiresAt: { $gt: new Date() },
        })
      : await UploadSession.findOne({ owner: req.user._id, idempotencyKey });
    if (existingSession) {
      if (
        existingSession.fileName !== file.fileName
        || existingSession.fileSize !== file.fileSize
        || existingSession.contentType !== file.contentType
      ) {
        throw httpError(409, "The selected file does not match the saved upload.");
      }
      if (existingSession.idempotencyKey && existingSession.idempotencyKey !== idempotencyKey) throw httpError(409, "This upload session belongs to a different upload request.");
      if (!existingSession.idempotencyKey) {
        existingSession.idempotencyKey = idempotencyKey;
        await existingSession.save();
      }

      if (existingSession.status === "published" && existingSession.post) {
        const publishedPost = await Post.findById(existingSession.post).populate("author", "name username profilePhoto");
        if (publishedPost) return res.json({ success: true, upload: { ...publicUpload(existingSession, config.maxUploadConcurrency), resumed: true, completedParts: [] }, publishedPost });
      }
      const parts = existingSession.status === "uploading" ? await getAllParts(client, config, existingSession) : [];
      return res.json({
        success: true,
        upload: {
          ...publicUpload(existingSession, config.maxUploadConcurrency),
          resumed: true,
          completedParts: parts.map(({ PartNumber, ETag }) => ({ partNumber: PartNumber, etag: ETag })),
        },
      });
    }
    if (req.body.resumeUploadId) throw httpError(404, "The resumable upload was not found or has expired.");

    const objectKey = `media/${req.user._id}/${new Date().toISOString().slice(0, 10)}/${randomUUID()}.${file.extension}`;
    const expiresAt = new Date(Date.now() + config.sessionTtlHours * 60 * 60 * 1000);
    operation = "CreateMultipartUpload";
    const initiated = await client.send(new CreateMultipartUploadCommand({
      Bucket: config.bucketName,
      Key: objectKey,
      ContentType: file.contentType,
      Metadata: { owner: String(req.user._id) },
    }));
    r2EndpointReached = true;
    bucketReached = true;

    if (!initiated.UploadId) {
      throw new Error("R2 did not return a multipart upload ID.");
    }
    createdUploadId = initiated.UploadId;
    createdObjectKey = objectKey;
    uploadSessionState = "storage-upload-created-session-pending";

    operation = "UploadSession.create";
    const session = await UploadSession.create({
      uploadId: initiated.UploadId,
      owner: req.user._id,
      idempotencyKey,
      objectKey,
      fileName: file.fileName,
      contentType: file.contentType,
      resourceType: file.resourceType,
      fileSize: file.fileSize,
      partSize: config.partSize,
      totalParts: file.totalParts,
      expiresAt,
    });
    uploadSessionState = "uploading";

    return res.status(201).json({
      success: true,
      upload: {
        ...publicUpload(session, config.maxUploadConcurrency),
        resumed: false,
        completedParts: [],
      },
    });
  } catch (error) {
    let cleanupSucceeded = false;
    if (createdUploadId && createdObjectKey && client) {
      try {
        const config = getR2Config();
        await client.send(new AbortMultipartUploadCommand({
          Bucket: config.bucketName,
          Key: createdObjectKey,
          UploadId: createdUploadId,
        }));
        cleanupSucceeded = true;
      } catch (cleanupError) {
        console.error("Could not abort untracked R2 upload:", cleanupError.message);
      }
    }
    if (uploadSessionState === "storage-upload-created-session-pending") {
      uploadSessionState = cleanupSucceeded ? "session-save-failed-storage-upload-aborted" : "session-save-failed-storage-upload-may-be-open";
    }
    const errorMetadata = error?.$metadata || {};
    return handleError(res, error, "Create multipart upload", {
      operation: error?.code === "R2_NOT_CONFIGURED" || error?.code === "R2_INVALID_CONFIGURATION" ? "Load R2 configuration" : operation,
      credentialsLoaded,
      r2EndpointReached: r2EndpointReached || Boolean(errorMetadata.requestId || errorMetadata.httpStatusCode),
      bucketReached,
      uploadSessionState,
    });
  }
}

export async function createPartUrl(req, res) {
  try {
    const config = getR2Config();
    const session = await UploadSession.findOne({
      uploadId: req.params.uploadId,
      owner: req.user._id,
      status: "uploading",
      expiresAt: { $gt: new Date() },
    });
    if (!session) throw httpError(404, "Upload not found or expired.");

    const partNumber = Number(req.body?.partNumber);
    if (!Number.isInteger(partNumber) || partNumber < 1 || partNumber > session.totalParts) {
      throw httpError(400, "Invalid part number.");
    }

    const url = await getSignedUrl(
      getR2Client(),
      new UploadPartCommand({
        Bucket: config.bucketName,
        Key: session.objectKey,
        UploadId: session.uploadId,
        PartNumber: partNumber,
      }),
      { expiresIn: URL_TTL_SECONDS }
    );
    return res.json({ success: true, url, expiresIn: URL_TTL_SECONDS });
  } catch (error) {
    return handleError(res, error, "Create upload part URL");
  }
}

function startsWith(bytes, signature) {
  return signature.every((value, index) => bytes[index] === value);
}

function hasAscii(bytes, offset, text) {
  return String.fromCharCode(...bytes.slice(offset, offset + text.length)) === text;
}

function matchesFileSignature(bytes, session) {
  const ext = path.extname(session.fileName).slice(1).toLowerCase();
  if (ext === "jpg" || ext === "jpeg") return startsWith(bytes, [0xff, 0xd8, 0xff]);
  if (ext === "png") return startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (ext === "webp") return hasAscii(bytes, 0, "RIFF") && hasAscii(bytes, 8, "WEBP");
  if (ext === "avif") {
    return hasAscii(bytes, 4, "ftyp") && ["avif", "avis"].includes(hasAsciiValue(bytes, 8, 4));
  }
  if (ext === "webm") return startsWith(bytes, [0x1a, 0x45, 0xdf, 0xa3]);
  if (["mp4", "m4v", "mov"].includes(ext)) {
    return hasAscii(bytes, 4, "ftyp");
  }
  if (ext === "3gp") return hasAscii(bytes, 4, "ftyp");
  if (ext === "mkv") return startsWith(bytes, [0x1a, 0x45, 0xdf, 0xa3]);
  if (ext === "avi") return hasAscii(bytes, 0, "RIFF") && hasAscii(bytes, 8, "AVI ");
  if (["mpg", "mpeg"].includes(ext)) {
    return startsWith(bytes, [0x00, 0x00, 0x01]) || bytes[0] === 0x47;
  }
  return false;
}

function hasAsciiValue(bytes, offset, length) {
  return String.fromCharCode(...bytes.slice(offset, offset + length));
}

async function verifyObject(client, config, session) {
  const head = await client.send(new HeadObjectCommand({
    Bucket: config.bucketName,
    Key: session.objectKey,
  }));
  if (Number(head.ContentLength) !== session.fileSize) {
    throw httpError(422, "Uploaded object size does not match the selected file.");
  }

  const response = await client.send(new GetObjectCommand({
    Bucket: config.bucketName,
    Key: session.objectKey,
    Range: "bytes=0-63",
  }));
  if (!response.Body) throw httpError(422, "Uploaded object could not be verified.");
  const bytes = new Uint8Array(await response.Body.transformToByteArray());
  if (!matchesFileSignature(bytes, session)) {
    throw httpError(415, "The file content does not match a supported image or video format.");
  }
  return head;
}

function validatedMetadata(value, max) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 && number <= max ? number : null;
}

export async function completeMultipartUpload(req, res) {
  const client = getR2Client();
  let session;
  try {
    const config = getR2Config();
    session = await UploadSession.findOne({
      uploadId: req.params.uploadId,
      owner: req.user._id,
      status: { $in: ["uploading", "completed"] },
      expiresAt: { $gt: new Date() },
    });
    if (!session) throw httpError(404, "Upload not found or expired.");

    if (session.status === "completed") {
      return res.json({ success: true, upload: publicUpload(session, config.maxUploadConcurrency), media: await createMediaResponse(client, config, session) });
    }

    const suppliedParts = req.body?.parts;
    if (!Array.isArray(suppliedParts) || suppliedParts.length !== session.totalParts) {
      throw httpError(400, `Exactly ${session.totalParts} uploaded parts are required.`);
    }
    const normalizedParts = suppliedParts.map((part) => ({
      PartNumber: Number(part?.partNumber),
      ETag: typeof part?.etag === "string" ? part.etag : "",
    }));
    if (normalizedParts.some((part, index) => (
      part.PartNumber !== index + 1 || !part.ETag || part.ETag.length > 200
    ))) {
      throw httpError(400, "Parts must include consecutive part numbers and their ETags.");
    }

    const storedParts = await getAllParts(client, config, session);
    if (storedParts.length !== session.totalParts) {
      throw httpError(409, "Not all upload parts have reached R2.");
    }
    const completeParts = normalizedParts.map((part, index) => {
      const stored = storedParts.find((item) => item.PartNumber === part.PartNumber);
      if (!stored || normalizeETag(stored.ETag) !== normalizeETag(part.ETag)) {
        throw httpError(409, `Part ${part.PartNumber} is missing or has changed; retry that part.`);
      }
      const expectedSize = part.PartNumber < session.totalParts
        ? session.partSize
        : session.fileSize - session.partSize * (session.totalParts - 1);
      if (Number(stored.Size) !== expectedSize) {
        throw httpError(409, `Part ${part.PartNumber} has an unexpected size.`);
      }
      return { PartNumber: part.PartNumber, ETag: stored.ETag };
    });

    const claimedBy = await UploadSession.findOneAndUpdate(
      { _id: session._id, status: "uploading" },
      {
        $set: {
          status: "completing",
          duration: validatedMetadata(req.body.duration, 36_000),
          width: validatedMetadata(req.body.width, 32_768),
          height: validatedMetadata(req.body.height, 32_768),
          hasAudio: typeof req.body.hasAudio === "boolean" ? req.body.hasAudio : null,
        },
      },
      { new: true }
    );
    if (!claimedBy) throw httpError(409, "This upload is already being completed.");

    try {
      let objectAlreadyCompleted = false;
      try {
        await client.send(new CompleteMultipartUploadCommand({
          Bucket: config.bucketName,
          Key: session.objectKey,
          UploadId: session.uploadId,
          MultipartUpload: { Parts: completeParts },
        }));
      } catch (completeError) {
        try {
          await verifyObject(client, config, session);
          objectAlreadyCompleted = true;
        } catch {
          throw completeError;
        }
      }
      if (!objectAlreadyCompleted) await verifyObject(client, config, session);
      session = await UploadSession.findByIdAndUpdate(
        session._id,
        { $set: { status: "completed" } },
        { new: true }
      );
    } catch (completionError) {
      await UploadSession.updateOne(
        { _id: session._id, status: "completing" },
        { $set: { status: "uploading" } }
      );
      if (completionError.status === 415 || completionError.status === 422) {
        try {
          await client.send(new DeleteObjectCommand({
            Bucket: config.bucketName,
            Key: session.objectKey,
          }));
          await UploadSession.updateOne({ _id: session._id }, { $set: { status: "aborted" } });
        } catch (deleteError) {
          console.error("Could not remove invalid R2 upload:", deleteError.message);
        }
      }
      throw completionError;
    }

    return res.json({
      success: true,
      upload: publicUpload(session, config.maxUploadConcurrency),
      media: await createMediaResponse(client, config, session),
    });
  } catch (error) {
    return handleError(res, error, "Complete multipart upload");
  }
}

export async function publishMultipartUpload(req, res) {
  let storedThumbnail;
  try {
    const config = getR2Config();
    if (!config.publicBaseUrl) {
      throw httpError(503, "Set R2_PUBLIC_BASE_URL to a public CDN or bucket URL before publishing uploaded media.");
    }
    const session = await UploadSession.findOne({
      uploadId: req.params.uploadId,
      owner: req.user._id,
      status: { $in: ["completed", "published"] },
      expiresAt: { $gt: new Date() },
    });
    if (!session) throw httpError(404, "Completed upload not found or expired.");
    if (session.status === "published" && session.post) {
      const existingPost = await Post.findById(session.post).populate("author", "name username profilePhoto");
      if (existingPost) return res.status(200).json({ success: true, data: existingPost });
    }

    const { postType, caption = "", title = "", category = "Entertainment", visibility = "public", location = "", musicName = "" } = req.body || {};
    if (!["video", "reel"].includes(postType)) throw httpError(400, "Upload postType must be video or reel.");
    if (typeof caption !== "string" || caption.length > 2000 || typeof title !== "string" || title.length > 160) {
      throw httpError(400, "Caption or title exceeds the allowed length.");
    }
    if (!["public", "followers", "private"].includes(visibility)) throw httpError(400, "Invalid visibility.");
    const url = `${config.publicBaseUrl}/${session.objectKey.split("/").map(encodeURIComponent).join("/")}`;
    const hashtags = caption.match(/#[\p{L}\p{N}_]+/gu) || [];
    if (req.file) storedThumbnail = await storeMediaBuffer(req.file, "likeup/videos/thumbnails", "image");
    const thumbnailUrl = storedThumbnail?.secure_url || "";
    const post = await Post.create({
      uploadSessionId: session.uploadId,
      author: req.user._id,
      caption: caption.trim(),
      title: title.trim(),
      category: typeof category === "string" ? category.trim().slice(0, 80) : "Entertainment",
      location: typeof location === "string" ? location.trim().slice(0, 120) : "",
      musicName: typeof musicName === "string" ? musicName.trim().slice(0, 120) : "",
      postType,
      visibility,
      hashtags: hashtags.map((tag) => tag.slice(1).toLowerCase()),
      thumbnailUrl,
      media: [{
        url,
        publicId: session.objectKey,
        storageProvider: "r2",
        resourceType: "video",
        format: path.extname(session.fileName).slice(1).toLowerCase(),
        bytes: session.fileSize,
        size: session.fileSize,
        width: session.width,
        height: session.height,
        duration: session.duration,
        hasAudio: session.hasAudio,
        audioAvailable: session.hasAudio,
        audioCodec: session.audioCodec || "",
        mimeType: session.contentType,
        thumbnailUrl,
      }],
    });
    session.status = "published";
    session.post = post._id;
    await session.save();
    await post.populate("author", "name username profilePhoto");
    return res.status(201).json({ success: true, data: post });
  } catch (error) {
    if (storedThumbnail) await deleteStoredMedia({
      publicId: storedThumbnail.public_id,
      resourceType: "image",
      storageProvider: storedThumbnail.storageProvider,
      localPath: storedThumbnail.localPath,
    }).catch(() => {});
    return handleError(res, error, "Publish multipart upload");
  }
}

async function createMediaResponse(client, config, session, visibility = "private") {
  const publicUrl = visibility === "public" && config.publicBaseUrl
    ? `${config.publicBaseUrl}/${session.objectKey.split("/").map(encodeURIComponent).join("/")}`
    : "";
  const url = publicUrl || await getSignedUrl(
    client,
    new GetObjectCommand({ Bucket: config.bucketName, Key: session.objectKey }),
    { expiresIn: DOWNLOAD_URL_TTL_SECONDS }
  );
  return {
    uploadId: session.uploadId,
    url,
    objectKey: session.objectKey,
    fileName: session.fileName,
    contentType: session.contentType,
    resourceType: session.resourceType,
    size: session.fileSize,
    width: session.width,
    height: session.height,
    duration: session.duration,
    expiresAt: publicUrl ? null : new Date(Date.now() + DOWNLOAD_URL_TTL_SECONDS * 1000),
  };
}

export async function abortMultipartUpload(req, res) {
  try {
    const config = getR2Config();
    const client = getR2Client();
    const session = await UploadSession.findOne({
      uploadId: req.params.uploadId,
      owner: req.user._id,
      status: { $in: ["uploading", "completed"] },
    });
    if (!session) throw httpError(404, "Upload not found.");

    if (session.status === "uploading") {
      await client.send(new AbortMultipartUploadCommand({
        Bucket: config.bucketName,
        Key: session.objectKey,
        UploadId: session.uploadId,
      }));
    } else {
      await client.send(new DeleteObjectCommand({
        Bucket: config.bucketName,
        Key: session.objectKey,
      }));
    }
    session.status = "aborted";
    await session.save();
    return res.json({ success: true, message: "Upload cancelled." });
  } catch (error) {
    return handleError(res, error, "Abort multipart upload");
  }
}

function cloudinaryCloudName() {
  return process.env.CLOUDINARY_CLOUD_NAME.trim();
}

function isTrustedCloudinaryUrl(value, cloudName) {
  try {
    const url = new URL(String(value));
    return url.protocol === "https:"
      && url.hostname === "res.cloudinary.com"
      && url.pathname.startsWith(`/${cloudName}/`);
  } catch {
    return false;
  }
}

/**
 * Cloudinary confirmed a chunk. Intermediate chunks answer with { done: false };
 * the final chunk answers with the complete upload resource. Keep only the
 * completion payload that Cloudinary sent to this server, never one supplied by
 * the browser, and always verify the stored asset before publishing.
 */
async function resolveCloudinaryVideo(session) {
  const cloudName = cloudinaryCloudName();
  const stored = session.cloudinaryResult;
  if (
    stored
    && stored.public_id === session.objectKey
    && stored.resource_type === "video"
    && isTrustedCloudinaryUrl(stored.secure_url, cloudName)
  ) {
    return stored;
  }

  let lastError;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      const resource = await cloudinary.api.resource(session.objectKey, { resource_type: "video" });
      if (resource?.public_id === session.objectKey
        && resource?.resource_type === "video"
        && isTrustedCloudinaryUrl(resource.secure_url, cloudName)) {
        return resource;
      }
      break;
    } catch (error) {
      lastError = error;
      if (Number(error?.http_code) !== 404 || attempt === 3) break;
      await new Promise((resolve) => setTimeout(resolve, 600 * (attempt + 1)));
    }
  }
  const error = httpError(502, "Cloudinary has not confirmed this video yet. Check the upload and retry publishing.");
  error.cause = lastError;
  throw error;
}

function cloudinaryChunkSize() {
  const raw = process.env.CLOUDINARY_UPLOAD_CHUNK_MB;
  const size = raw === undefined || raw === "" ? 20 * MiB : Number(raw) * MiB;
  if (!Number.isSafeInteger(size) || size <= 5 * MiB || size > 512 * MiB) throw httpError(503, "CLOUDINARY_UPLOAD_CHUNK_MB must be greater than 5 and no more than 512 MiB.");
  return size;
}

function uploadSessionTtlHours() {
  const raw = process.env.UPLOAD_SESSION_TTL_HOURS || process.env.R2_UPLOAD_SESSION_TTL_HOURS || "24";
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 1 || value > 720) throw httpError(503, "UPLOAD_SESSION_TTL_HOURS must be a whole number from 1 to 720.");
  return value;
}

function cloudinaryFailure(res, error, message) {
  console.error(JSON.stringify({ level: "error", event: "cloudinary_upload_failure", operation: message, code: error?.http_code || error?.name || "upload_error", requestId: res.getHeader("X-Request-Id") || "" }));
  return res.status(error.status || error.http_code || 502).json({ success: false, message: error.status ? error.message : message });
}

export async function createCloudinaryUpload(req, res) {
  try {
    if (!isCloudinaryConfigured) throw httpError(503, "Cloudinary backend credentials are incomplete. Set CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY and CLOUDINARY_API_SECRET.");
    const body = req.body || {};
    const fileName = typeof body.fileName === "string" ? path.basename(body.fileName.replace(/\\/g, "/")).trim() : "";
    const extension = path.extname(fileName).slice(1).toLowerCase();
    const file = MIME_TYPES[extension];
    const fileSize = Number(body.fileSize);
    const idempotencyKey = typeof body.idempotencyKey === "string" ? body.idempotencyKey.trim() : "";
    if (!fileName || fileName.length > 255 || !file || file.resourceType !== "video") throw httpError(415, "Choose a supported video file.");
    if (body.contentType && String(body.contentType).toLowerCase() !== file.contentType) throw httpError(415, "The file extension and MIME type do not match.");
    if (!Number.isSafeInteger(fileSize) || fileSize <= 0) throw httpError(400, "A valid file size is required.");
    if (!/^[a-z\d-]{20,64}$/i.test(idempotencyKey)) throw httpError(400, "A valid upload idempotency key is required.");

    const limits = getUploadLimits();
    const chunkSize = cloudinaryChunkSize();
    const isReel = String(body.postType).toLowerCase() === "reel";
    const maximum = isReel ? limits.maxReelSize : limits.maxVideoSize;
    if (fileSize > maximum) throw httpError(413, `${isReel ? "Reel" : "Video"} exceeds the configured maximum of ${maximum} bytes.`);
    let session = body.resumeUploadId
      ? await UploadSession.findOne({ uploadId: String(body.resumeUploadId), owner: req.user._id, storageProvider: "cloudinary", status: { $in: ["uploading", "completed", "published"] }, expiresAt: { $gt: new Date() } })
      : await UploadSession.findOne({ owner: req.user._id, idempotencyKey, storageProvider: "cloudinary", status: { $in: ["uploading", "completed", "published"] }, expiresAt: { $gt: new Date() } });
    if (session) {
      if (session.fileName !== fileName || session.fileSize !== fileSize || session.contentType !== file.contentType) throw httpError(409, "The selected file does not match the saved upload.");
      if (session.status === "published" && session.post) {
        const post = await Post.findById(session.post).populate("author", "name username profilePhoto");
        if (post) return res.json({ success: true, publishedPost: post, upload: { uploadId: session.uploadId, status: "published" } });
      }
    } else {
      if (body.resumeUploadId) throw httpError(404, "The resumable upload was not found or has expired.");
      const uploadId = randomUUID();
      const publicId = `likeup/${req.user._id}/${new Date().toISOString().slice(0, 10)}/${uploadId}`;
      try {
        session = await UploadSession.create({
          uploadId, idempotencyKey, owner: req.user._id, objectKey: publicId, fileName,
          contentType: file.contentType, resourceType: "video", storageProvider: "cloudinary",
          fileSize, partSize: chunkSize, totalParts: Math.ceil(fileSize / chunkSize),
          expiresAt: new Date(Date.now() + uploadSessionTtlHours() * 3600000),
        });
      } catch (error) {
        if (error.code !== 11000) throw error;
        session = await UploadSession.findOne({ owner: req.user._id, idempotencyKey, storageProvider: "cloudinary" });
        if (!session) throw error;
      }
    }
    // Signed upload parameters are never sent to the browser. The browser sends
    // each chunk to this authenticated endpoint and the server relays it to
    // Cloudinary, so no Cloudinary credential or CORS/DNS path is exposed there.
    return res.status(200).json({
      success: true,
      upload: {
        uploadId: session.uploadId,
        chunkSize: session.partSize,
        totalParts: session.totalParts,
        fileSize: session.fileSize,
        status: session.status,
        uploadedParts: Array.isArray(session.uploadedParts) ? session.uploadedParts : [],
      },
      cloudinary: { publicId: session.objectKey },
    });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ success: false, message: error.message });
    return cloudinaryFailure(res, error, "Cloudinary upload could not be initialized.");
  }
}

export async function publishCloudinaryUpload(req, res) {
  let storedThumbnail;
  let session;
  try {
    session = await UploadSession.findOne({ uploadId: req.params.uploadId, owner: req.user._id, storageProvider: "cloudinary", status: { $in: ["uploading", "completed", "published"] }, expiresAt: { $gt: new Date() } });
    if (!session) throw httpError(404, "Cloudinary upload not found or expired.");
    if (session.status === "published" && session.post) {
      const existingPost = await Post.findById(session.post).populate("author", "name username profilePhoto");
      if (existingPost) return res.json({ success: true, data: existingPost });
    }
    const body = req.body || {};
    const postType = body.postType;
    if (!["video", "reel"].includes(postType)) throw httpError(400, "Upload postType must be video or reel.");
    if (typeof body.caption !== "string" || body.caption.length > 2000 || typeof body.title !== "string" || body.title.length > 160) throw httpError(400, "Caption or title exceeds the allowed length.");
    const visibility = ["public", "followers", "private"].includes(body.visibility) ? body.visibility : "public";
    if (session.status !== "completed") {
      throw httpError(409, "Cloudinary has not received every part of this video yet. Resume the upload before publishing.");
    }
    const cloudResult = await resolveCloudinaryVideo(session);
    if (!Number.isSafeInteger(Number(cloudResult.bytes)) || Number(cloudResult.bytes) !== session.fileSize) {
      throw httpError(422, "Cloudinary stored a different byte count than this upload session. The video was not published.");
    }

    const existingPost = await Post.findOne({ uploadSessionId: session.uploadId });
    if (existingPost) {
      session.status = "published";
      session.post = existingPost._id;
      await session.save();
      await existingPost.populate("author", "name username profilePhoto");
      return res.json({ success: true, data: existingPost });
    }
    if (req.file) storedThumbnail = await storeMediaBuffer(req.file, "likeup/videos/thumbnails", "image");
    const thumbnailUrl = storedThumbnail?.secure_url || "";
    let eagerPlaybackUrl = cloudResult.secure_url;
    let eagerAudioCodec = cloudResult.audio?.codec || "";
    let eagerHasAudio = cloudResult.audio ? Boolean(cloudResult.audio.codec) : null;
    if (Array.isArray(cloudResult.eager) && cloudResult.eager.length > 0) {
      const mp4Eager = cloudResult.eager.find((e) => e.format === "mp4" && /h264/i.test(e.video_codec || "") && /aac/i.test(e.audio_codec || ""));
      if (mp4Eager) {
        eagerPlaybackUrl = mp4Eager.secure_url;
        eagerAudioCodec = mp4Eager.audio_codec || "";
        eagerHasAudio = Boolean(mp4Eager.audio_codec);
      }
    }
    const media = {
      // Keep Cloudinary's original secure_url as the canonical asset URL. The optional
      // eager rendition is stored separately so source metadata and playback stay distinct.
      url: cloudResult.secure_url,
      playbackUrl: eagerPlaybackUrl !== cloudResult.secure_url ? eagerPlaybackUrl : "",
      publicId: cloudResult.public_id, storageProvider: "cloudinary", resourceType: "video",
      format: String(cloudResult.format || ""), bytes: Number(cloudResult.bytes), size: Number(cloudResult.bytes),
      width: Number(cloudResult.width) || null, height: Number(cloudResult.height) || null, duration: Number(cloudResult.duration) || null,
      hasAudio: eagerHasAudio, audioCodec: eagerAudioCodec,
      audioAvailable: eagerHasAudio,
      videoCodec: String(cloudResult.video_codec || ""),
      // The original asset is stored without a transformation, so its original
      // audio track is preserved. Cloudinary omits `audio` for silent videos.
      mimeType: session.contentType || (cloudResult.format ? `video/${String(cloudResult.format).toLowerCase()}` : "video/mp4"), thumbnailUrl,
    };
    const hashtags = body.caption.match(/#[\p{L}\p{N}_]+/gu) || [];
    const post = await Post.findOneAndUpdate({ uploadSessionId: session.uploadId }, { $setOnInsert: {
      uploadSessionId: session.uploadId, author: req.user._id, caption: body.caption.trim(), title: body.title.trim(), postType,
      visibility, category: String(body.category || "Entertainment").trim().slice(0, 80), location: String(body.location || "").trim().slice(0, 120),
      musicName: String(body.musicName || "").trim().slice(0, 120), hashtags: hashtags.map((tag) => tag.slice(1).toLowerCase()), thumbnailUrl, media: [media],
    } }, { upsert: true, new: true, setDefaultsOnInsert: true });
    session.status = "published";
    session.post = post._id;
    session.duration = media.duration;
    session.width = media.width;
    session.height = media.height;
    session.hasAudio = media.hasAudio;
    session.cloudinaryVersion = Number(cloudResult.version) || session.cloudinaryVersion;
    await session.save();
    await post.populate("author", "name username profilePhoto");
    return res.status(201).json({ success: true, data: post });
  } catch (error) {
    if (storedThumbnail) await deleteStoredMedia({ publicId: storedThumbnail.public_id, resourceType: "image", storageProvider: storedThumbnail.storageProvider, localPath: storedThumbnail.localPath }).catch(() => {});
    if (error.status) return res.status(error.status).json({ success: false, message: error.message });
    return cloudinaryFailure(res, error, "Cloudinary video could not be published.");
  }
}

export async function abortCloudinaryUpload(req, res) {
  try {
    const session = await UploadSession.findOne({ uploadId: req.params.uploadId, owner: req.user._id, storageProvider: "cloudinary", status: { $in: ["uploading", "completed"] } });
    if (!session) throw httpError(404, "Upload not found.");
    // An incomplete chunked upload may not exist as an asset yet, so a failed
    // provider cleanup must not prevent the session from being cancelled.
    await cloudinary.uploader.destroy(session.objectKey, { resource_type: "video", invalidate: true }).catch(() => {});
    session.status = "aborted";
    await session.save();
    return res.json({ success: true, message: "Upload cancelled." });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ success: false, message: error.message });
    return cloudinaryFailure(res, error, "Cloudinary upload could not be cancelled.");
  }
}

function publicCloudinarySession(session) {
  return {
    uploadId: session.uploadId,
    status: session.status,
    fileSize: session.fileSize,
    chunkSize: session.partSize,
    totalParts: session.totalParts,
    uploadedParts: Array.isArray(session.uploadedParts) ? [...session.uploadedParts].sort((a, b) => a - b) : [],
    expiresAt: session.expiresAt,
  };
}

export async function getCloudinaryUploadStatus(req, res) {
  try {
    const session = await UploadSession.findOne({
      uploadId: req.params.uploadId,
      owner: req.user._id,
      storageProvider: "cloudinary",
    });
    if (!session) throw httpError(404, "Upload not found.");
    return res.json({ success: true, upload: publicCloudinarySession(session) });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ success: false, message: error.message });
    return cloudinaryFailure(res, error, "Upload status could not be loaded.");
  }
}

const CLOUDINARY_CHUNK_TIMEOUT_MS = 10 * 60 * 1000;

/**
 * Relay one chunk from the authenticated browser to Cloudinary.
 *
 * Browsers frequently fail to reach api.cloudinary.com directly (CORS
 * preflight, DNS, firewall, TLS inspection, offline networks). Relaying the
 * bytes through this endpoint removes that failure mode, keeps the API secret
 * server-side, and lets the server record exactly which parts Cloudinary
 * accepted so an interrupted upload can resume without re-sending them.
 */
export async function relayCloudinaryChunk(req, res) {
  let operation = "Relay Cloudinary chunk";
  try {
    if (!isCloudinaryConfigured) {
      throw httpError(503, "Cloudinary backend credentials are incomplete. Set CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY and CLOUDINARY_API_SECRET.");
    }
    const session = await UploadSession.findOne({
      uploadId: req.params.uploadId,
      owner: req.user._id,
      storageProvider: "cloudinary",
    });
    if (!session) throw httpError(404, "Upload session not found. Start the upload again.");
    if (session.status === "published") return res.json({ success: true, done: true, alreadyPublished: true, upload: publicCloudinarySession(session) });
    if (session.status === "completed") return res.json({ success: true, done: true, upload: publicCloudinarySession(session) });
    if (session.status === "aborted") throw httpError(410, "This upload was cancelled.");
    if (session.status === "expired" || session.expiresAt.getTime() <= Date.now()) {
      if (session.status !== "expired") {
        session.status = "expired";
        await session.save();
      }
      throw httpError(410, "This upload session expired. Start a new upload.");
    }
    if (!req.file?.buffer?.length) throw httpError(400, "A video chunk is required.");

    const partNumber = Number(req.body.partNumber);
    if (!Number.isInteger(partNumber) || partNumber < 1 || partNumber > session.totalParts) {
      throw httpError(400, "A valid chunk part number is required.");
    }
    const start = (partNumber - 1) * session.partSize;
    const end = Math.min(start + session.partSize, session.fileSize);
    const expectedBytes = end - start;
    if (req.file.size !== expectedBytes) {
      throw httpError(400, `Chunk ${partNumber} must contain exactly ${expectedBytes} bytes.`);
    }

    operation = "Upload chunk to Cloudinary";
    const timestamp = Math.floor(Date.now() / 1000);
    const params = { public_id: session.objectKey, timestamp };
    const signature = cloudinary.utils.api_sign_request(params, process.env.CLOUDINARY_API_SECRET.trim());
    const form = new FormData();
    form.append("file", new Blob([req.file.buffer], { type: session.contentType }), session.fileName);
    form.append("api_key", process.env.CLOUDINARY_API_KEY.trim());
    form.append("timestamp", String(timestamp));
    form.append("signature", signature);
    form.append("public_id", session.objectKey);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), CLOUDINARY_CHUNK_TIMEOUT_MS);
    let response;
    let text = "";
    try {
      response = await fetch(`https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudinaryCloudName())}/video/upload`, {
        method: "POST",
        body: form,
        headers: {
          "Content-Range": `bytes ${start}-${end - 1}/${session.fileSize}`,
          "X-Unique-Upload-Id": session.uploadId,
        },
        signal: controller.signal,
      });
      text = await response.text();
    } catch (networkError) {
      const timedOut = networkError?.name === "AbortError";
      console.error(JSON.stringify({
        level: "error",
        event: "cloudinary_chunk_relay_failure",
        partNumber,
        timedOut,
        code: networkError?.cause?.code || networkError?.code || networkError?.name || "network_error",
        requestId: res.getHeader("X-Request-Id") || "",
      }));
      throw httpError(
        504,
        timedOut
          ? "Cloudinary did not answer this chunk within ten minutes. Retry the upload to resume from this part."
          : "The LikeUp server could not reach Cloudinary. Check the server's outbound network, DNS and TLS configuration, then retry."
      );
    } finally {
      clearTimeout(timer);
    }

    let payload = null;
    try { payload = text ? JSON.parse(text) : null; } catch { payload = null; }

    if (!response.ok) {
      const providerMessage = payload?.error?.message;
      console.error(JSON.stringify({
        level: "error",
        event: "cloudinary_chunk_rejected",
        partNumber,
        httpStatus: response.status,
        requestId: res.getHeader("X-Request-Id") || "",
      }));
      const status = response.status === 401 || response.status === 403 ? 502
        : response.status === 400 ? 422
        : response.status === 413 ? 413
        : response.status === 429 ? 429
        : 502;
      throw httpError(
        status,
        response.status === 401 || response.status === 403
          ? "Cloudinary rejected the server signature. Check CLOUDINARY_API_KEY and CLOUDINARY_API_SECRET."
          : providerMessage
            ? `Cloudinary rejected this chunk: ${providerMessage}`
            : "Cloudinary rejected this video chunk. Retry the upload; if it repeats, verify the Cloudinary upload settings."
      );
    }

    const isFinalPart = partNumber === session.totalParts;
    const confirmed = payload?.done === true || Boolean(payload?.secure_url);
    if (isFinalPart && !confirmed) {
      throw httpError(502, "Cloudinary did not confirm the final video part. Retry the upload to resume from this part.");
    }

    const update = { $addToSet: { uploadedParts: partNumber } };
    if (confirmed) {
      update.$set = { status: "completed", cloudinaryResult: payload };
    }
    await UploadSession.updateOne({ _id: session._id, status: { $in: ["uploading", "completing"] } }, update);

    return res.json({
      success: true,
      done: confirmed,
      partNumber,
      upload: {
        ...publicCloudinarySession(session),
        status: confirmed ? "completed" : session.status,
        uploadedParts: [...new Set([...(session.uploadedParts || []), partNumber])].sort((a, b) => a - b),
      },
    });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ success: false, message: error.message });
    return cloudinaryFailure(res, error, `${operation} failed.`);
  }
}

export function getCloudinaryChunkSizeBytes() {
  return cloudinaryChunkSize();
}

export async function cleanupExpiredMultipartUploads() {
  const expiredSessions = await UploadSession.find({
    status: { $in: ["uploading", "completed"] },
    expiresAt: { $lt: new Date() },
  }).limit(100);

  for (const session of expiredSessions) {
    try {
      if (session.storageProvider === "cloudinary") {
        await cloudinary.uploader.destroy(session.objectKey, { resource_type: "video", invalidate: true });
      } else {
        const config = getR2Config();
        const client = getR2Client();
        if (session.status === "uploading") await client.send(new AbortMultipartUploadCommand({ Bucket: config.bucketName, Key: session.objectKey, UploadId: session.uploadId }));
        else await client.send(new DeleteObjectCommand({ Bucket: config.bucketName, Key: session.objectKey }));
      }
      session.status = "expired";
      await session.save();
    } catch (error) {
      console.error("Expired R2 upload cleanup failed:", error.name || "Error", error.message || "Unknown error");
    }
  }
}
