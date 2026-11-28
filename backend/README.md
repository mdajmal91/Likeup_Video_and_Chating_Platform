
## Multipart video and reel uploads

Large video and reel uploads use the S3-compatible multipart adapter for Cloudflare R2. Set these backend environment variables before using that flow:

- `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, and `R2_BUCKET_NAME`
- `R2_PUBLIC_BASE_URL` to the public bucket domain or CDN base URL used to serve published media
- `MAX_VIDEO_SIZE_GB` (optional; code fallback is 10 GiB). `R2_MAX_VIDEO_SIZE_BYTES` can instead set an exact byte limit and takes precedence.
- `UPLOAD_PART_SIZE_MB` (recommended; code fallback is 128 MiB). `MAX_UPLOAD_CHUNK_MB` is a legacy alias; `R2_PART_SIZE_BYTES` is also supported. Multipart parts must be at least 5 MiB.
- `MAX_UPLOAD_CONCURRENCY` (optional; defaults to 3, maximum 10)
- `R2_UPLOAD_SESSION_TTL_HOURS` (optional; defaults to 24)

The browser upload CORS policy must expose `ETag`. Follow [`R2_CORS_SETUP.md`](./R2_CORS_SETUP.md) for the bucket dashboard steps. A backend `CreateMultipartUpload` error is not caused by browser CORS; the API returns a safe operation, provider code/status, request ID, and session state when R2 supplies those details.

Configure bucket CORS to allow authenticated browser `PUT` requests from the frontend origin and expose the `ETag` response header. Keep the R2 access key and secret only on the backend. The application cannot prove a particular account's limits; uploads above the configured ceiling are rejected, and provider/account constraints still apply.

Start the development stack from the project root with `npm run dev`. This starts one backend watcher and then Vite. To start only the backend in development, run `npm run dev` in `backend/`. Production starts one server with `npm start` (equivalent to `node server.js`); production does not use nodemon.

`GET /api/health` is a liveness endpoint and returns HTTP 200 while the HTTP server is running, including the live database connection state. `GET /api/ready` is a readiness endpoint and returns HTTP 503 unless MongoDB is connected. Database-backed APIs return service-unavailable responses while MongoDB is unavailable.

The startup batch file does not terminate existing processes. If port 5001 is occupied by another application, inspect it with `netstat -ano | findstr :5001` and stop it yourself only after identifying it. A second LikeUp instance detects the existing LikeUp health endpoint and exits without starting a competing listener.

## MongoDB connection behavior

The server starts its HTTP listener independently of MongoDB. Initial MongoDB connections retry with capped exponential backoff and jitter until connected or the process is shut down. After the first successful connection, Mongoose handles transient reconnection; the application does not launch a competing reconnect loop. Optional settings are `MONGO_SERVER_SELECTION_TIMEOUT_MS` (default 7000), `MONGO_CONNECT_TIMEOUT_MS` (default 10000), and `MONGO_SOCKET_TIMEOUT_MS` (default 45000). The server remains live while Atlas is unavailable; readiness reports HTTP 503 and database-backed routes return 503.

Run `npm run diagnose:db` in `backend/` for a credential-safe check of URI structure, DNS/SRV, target TCP reachability, MongoDB authentication, and ping. `npm run check:db` checks the configured `MONGO_URI` only; it does not use the optional local fallback, so it cannot mistake a local database for Atlas. These scripts never print the URI or password.

If DNS resolves but all MongoDB TCP targets fail, verify Atlas **Network Access** includes the current public IP for this machine, the cluster is running, and the local firewall/VPN/network permits outbound TCP 27017. If DNS SRV lookup reports `ENOTFOUND`, `ETIMEOUT`, or `ESERVFAIL`, verify the SRV hostname copied from Atlas and try another allowed DNS resolver/network; do not change Atlas access rules automatically. If TCP works but authentication fails, check the Atlas **Database Access** user, its password, and percent-encode reserved password characters in `MONGO_URI`. Never paste the URI into logs or support messages.
