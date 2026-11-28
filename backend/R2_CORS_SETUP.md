# Cloudflare R2 CORS for browser multipart uploads

The browser sends `PUT` requests to short-lived presigned `UploadPart` URLs. Backend `CreateMultipartUpload` calls do not use browser CORS. CORS is required for the browser PUT and for JavaScript to read the response `ETag`.

## Dashboard steps

1. Open Cloudflare Dashboard → **R2 object storage** → select the configured bucket.
2. Open **Settings** → **CORS Policy** → **Edit CORS policy**.
3. Add a rule with the exact LikeUp frontend origins. Include `http://localhost:5173` for local development and your deployed frontend origin (for example `https://app.example.com`) in production. Do not use `*` with credentialed/private application requests.
4. Allow methods `PUT`, `GET`, and `HEAD`.
5. Allow request headers `Content-Type`, `Authorization`, and `x-amz-*`. R2 may add checksum headers depending on SDK behavior; the wildcard covers those signed request headers.
6. Expose response header `ETag` (and `x-amz-request-id` if available for diagnostics).
7. Save the policy and retry a small upload from the browser origin. Check DevTools Network: the PUT must return 2xx and JavaScript must be able to read `ETag`.

Example shape (replace the production origin with the real site origin):

```json
[
  {
    "AllowedOrigins": ["http://localhost:5173", "https://app.example.com"],
    "AllowedMethods": ["PUT", "GET", "HEAD"],
    "AllowedHeaders": ["Content-Type", "Authorization", "x-amz-*"],
    "ExposeHeaders": ["ETag", "x-amz-request-id"],
    "MaxAgeSeconds": 3600
  }
]
```

CORS does not make a bucket or its objects public. Keep bucket public access disabled unless the product intentionally serves public media from a configured CDN/custom domain. `R2_PUBLIC_BASE_URL` is a delivery URL setting and must point to that intentionally configured public media origin.
