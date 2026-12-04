# DropShare

DropShare is an accountless content-sharing app. Share text, website links, images, and files between devices with a custom codeword.

![Project Screenshot](assets/projectImage.png)

## Technology

- Frontend: React, Vite, React Router DOM, Axios, Lucide React
- Backend: Node.js, Express, Mongoose, MongoDB, Helmet, CORS, express-rate-limit, Multer
- Storage: private Amazon S3 using AWS SDK v3

## Requirements and setup

Use Node.js 20.19+ (or 22.12+) and npm. Install dependencies in each app:

```sh
cd server && npm install
cd ../client && npm install
```

Copy `server/.env.example` to `server/.env` and configure `PORT`, `CLIENT_URL`, `MONGO_URI`, `AWS_REGION`, and `AWS_S3_BUCKET`. Generate a random `SHARE_ACCESS_TOKEN_SECRET` with `node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"`, then keep it private and stable while tokens are active. The client uses `http://localhost:5000/api` by default. Set `VITE_API_URL` in `client/.env` to either the API origin or a URL ending in `/api`.

AWS credentials are loaded server-side through the standard AWS SDK credential provider chain (for example, an attached IAM role or local AWS profile). Never put AWS keys in the client or commit them. Configure a private S3 bucket with Block Public Access enabled. Grant the application IAM identity `s3:PutObject`, `s3:GetObject`, and `s3:DeleteObject` for the `shares/` key prefix. Orphan reconciliation also needs bucket-scoped `s3:ListBucket`, restricted to that prefix. Objects are stored with SSE-S3 encryption.

Example least-privilege IAM policy (replace the bucket name):

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": ["s3:PutObject", "s3:GetObject", "s3:DeleteObject"],
      "Resource": "arn:aws:s3:::<bucket-name>/shares/*"
    },
    {
      "Effect": "Allow",
      "Action": "s3:ListBucket",
      "Resource": "arn:aws:s3:::<bucket-name>",
      "Condition": { "StringLike": { "s3:prefix": ["shares/*"] } }
    }
  ]
}
```

File limits are configurable in `server/.env`: `MAX_FILES_PER_REQUEST` (default 10), `MAX_FILES_PER_SHARE` (default 40), `MAX_FILE_SIZE_MB` (default 25), and `MAX_SHARE_SIZE_MB` (default 100). The server uses temporary disk-backed Multer uploads, verifies file signatures, then streams files to S3. Supported formats: JPEG, PNG, WebP, GIF, PDF, DOC/DOCX, XLS/XLSX, PPT/PPTX, TXT, and ZIP. HTML, SVG, executables, and mismatched extension/content pairs are rejected.

Start MongoDB locally or use a MongoDB Atlas URI. The API connects to MongoDB before listening. If the initial connection fails, it exits with an error. SIGINT and SIGTERM close the HTTP listener and MongoDB connection.

Run the apps in separate terminals:

```sh
cd server && npm run dev
cd client && npm run dev
```

## Sharing API

- `GET /api/health` reports API and database status.
- `POST /api/shares` creates a text, link, file, or combined share.
- `GET /api/shares/:codeword` retrieves a live share.
- `POST /api/shares` also accepts multipart form data with `codeword`, `text`, `links` (JSON array), `expirationHours`, and repeated `files` fields, allowing file-only shares to be created atomically.
- `POST /api/shares/:codeword/files` adds multiple files to an existing active share.
- `GET /api/shares/:codeword/files/:fileId` returns a short-lived (120 second) presigned download URL after checking the share, expiry, and file ownership.
- `GET /api/shares/:codeword/files/:fileId/preview` returns a short-lived inline URL for validated image files only.
- `GET /api/shares/:codeword/download-all` streams a ZIP archive of all files without buffering the archive in memory.
- `POST /api/shares/:codeword/verify` verifies a protected share password and returns a ten-minute, share-scoped bearer access token.
- `DELETE /api/shares/:codeword` requires the one-time `X-Deletion-Token` returned when the share is created. Deletion immediately deactivates access, then removes S3 objects; if cleanup fails, retry with the same token.

Create request:

```json
{
  "codeword": "MYPROJECT2026",
  "content": { "text": "Project notes", "links": ["https://github.com"] },
  "expirationHours": 24,
  "password": "optional password",
  "isOneTime": false,
  "maxDownloads": 5
}
```

Choose expiration of `1`, `6`, `24`, or `168` hours. Codewords are trimmed and uppercased, must be 4â€“32 characters, and may contain letters, numbers, underscores, or hyphens. `ADMIN`, `API`, and `LOGIN` are reserved. Links must be valid HTTP or HTTPS URLs. Text, links, and files are optional individually, but at least one item is required. Passwords are optional, 10â€“128 characters by default, and stored as bcrypt hashes.

On success, creation returns HTTP 201 with the codeword, expiry time, content types, safe file metadata, and the deletion token once. Retrieval returns HTTP 200 with the codeword, text, links, safe file metadata, expiry time, and creation time. Storage keys, password hashes, deletion-token hashes, and credentials are not returned in share JSON. Presigned URLs are short-lived access grants and are returned only after share authorization and file ownership checks. Download responses use attachment disposition; only validated image previews use inline disposition.

Common errors are HTTP 400 for invalid input, 404 for an unknown codeword, 409 when an active codeword is already in use, 410 when a share is expired or inactive, and 429 when the rate limit is reached. Expired shares are denied immediately by request handlers and queued for background cleanup; the scheduled worker also finds expirations that receive no requests.

For unprotected shares, the codeword grants access. Use password protection and a hard-to-guess codeword for sensitive material.

## Share data model

The Mongoose `Share` model stores content, file metadata, access controls, expiration, and cleanup lifecycle state. Hash fields are excluded from serialization. MongoDB enforces a unique codeword among active records. Cleanup tombstones retain no content or file references after successful deletion; no TTL deletion is configured.

## Security behavior and limits

Passwords are optional, 10 to 128 characters by default, and stored as bcrypt hashes. New hashes use a versioned SHA-256 prehash before bcrypt so long Unicode passwords are not silently truncated at bcrypt's 72-byte input limit. Existing unversioned bcrypt hashes continue to verify. Successful password verification returns a temporary bearer token; send it as `Authorization: Bearer <token>` for subsequent retrieval and file access. Tokens stay in frontend memory only. Share creation returns a plaintext deletion token once; save it because it cannot be recovered. Password hashes, deletion-token hashes, and storage keys are never returned.

One-time retrieval grants a short-lived token for the first metadata response so files remain available during that retrieval session. Download limits count successful download authorizations (including ZIP authorization), not completed transfers; S3 presigned URLs cannot report whether a recipient finished downloading. Preview requests do not count. When deletion cleanup succeeds, S3 objects are removed and new reads fail; a transfer already in progress may finish. If cleanup fails, the share is inactive and the API returns an error until cleanup is retried, while any previously issued URL may remain usable until it expires (up to 120 seconds).

Rate limits are configurable through `RATE_LIMIT_*` settings and use in-memory state per process. For multiple production instances, configure a shared rate-limit store. `TRUST_PROXY_HOPS` defaults to `0`; set it only to the exact number of trusted reverse-proxy hops.

## Tests

Run the backend and frontend checks separately:

```sh
cd server && npm test
cd ../client && npm test
cd ../client && npm run build
```

Backend tests require a reachable MongoDB instance using `MONGO_URI`. They mock S3 calls and do not require AWS credentials. Point `MONGO_URI` at a disposable test database before running them; the tests clear only their randomized codeword prefixes. Frontend component tests use Vitest, jsdom, and Testing Library.


## Production deployment

For a public share link, deploy the frontend and API separately: GitHub stores the repository, Netlify serves the React frontend, and Render runs the Express API and cleanup worker. MongoDB and the existing private S3 bucket remain the data services. Netlify alone cannot host this persistent API and background worker.

1. Push the project to a Git repository. The root [`netlify.toml`](netlify.toml) sets the client build directory, Node 22, `dist` publish directory, and SPA route fallback.
2. In Netlify, import the repository as a site. Set the base directory to `client` if it is not read from `netlify.toml`. After creation, copy the site's HTTPS URL.
3. In Render, create a Blueprint from the same repository using [`render.yaml`](render.yaml). It creates an always-on Node API in Singapore and generates `SHARE_ACCESS_TOKEN_SECRET`. During setup, enter `CLIENT_URL` as the Netlify site's exact origin, plus `MONGO_URI`, `AWS_REGION`, `AWS_S3_BUCKET`, `AWS_ACCESS_KEY_ID`, and `AWS_SECRET_ACCESS_KEY`. The API needs a paid, always-on instance because its expiration and cleanup worker runs in-process; check the current [Render compute pricing](https://render.com/pricing) before creation. Singapore is near the current S3 region, `ap-southeast-2`; if MongoDB is elsewhere, edit the Blueprint region before deploying because Render service regions cannot be changed later.
4. After Render deploys, copy the API URL and add `/api` to it. Set Netlify's `VITE_API_URL` environment variable to that value and trigger a new deploy. The frontend accepts either the API origin or an origin ending in `/api`.
5. Confirm `/api/health` reports a connected database. Create and retrieve a text share, then test a private file upload/download and cleanup with a disposable share. Share the Netlify HTTPS URL with users.

Keep MongoDB network access restricted to the API host where practical. Store AWS credentials only in Render's secret environment settings; use a dedicated least-privilege IAM identity, never temporary local login credentials. Keep S3 Block Public Access enabled and use the IAM policy above. For multiple API instances, first add a shared rate-limit store and move cleanup scheduling to one coordinated worker. See [Netlify's Git deploy guide](https://docs.netlify.com/welcome/add-new-site/), [Render Blueprints](https://render.com/docs/infrastructure-as-code), [Render web services](https://render.com/docs/web-services), and [Render environment variables](https://render.com/docs/configure-environment-variables).

If file upload logs `CredentialsProviderError` or `Could not load credentials from any providers`, the API process cannot find AWS credentials. For local development, select a configured AWS profile in the server process environment or use the standard shared credentials/config files. On a hosted non-AWS service, add the dedicated IAM credentials to that service's secret environment variables and restart/redeploy. Confirm the configured bucket and region match; a passing test suite does not validate AWS credentials because tests mock S3.

## File storage architecture

MongoDB stores only metadata: random file ID, sanitized original name, detected MIME type, byte size, SHA-256 checksum, upload time, and an internal random S3 key. File bytes remain in private S3. Presigned image URLs expire after 120 seconds. Download-all streams each S3 object into an archive; no temporary ZIP is written to disk. If an upload or MongoDB save fails, already uploaded objects are deleted on a best-effort basis. Failed cleanup is logged server-side for reconciliation.

Expired and manually deleted shares are made inactive before S3 cleanup. The scheduled worker retries failures with bounded exponential backoff and reclaims stale processing jobs after at least a 30 minute lease (four cleanup intervals). Cleanup settings include `CLEANUP_INTERVAL_MINUTES`, `CLEANUP_BATCH_SIZE`, `CLEANUP_MAX_ATTEMPTS`, `CLEANUP_DRY_RUN`, and `ORPHAN_FILE_GRACE_HOURS`. Orphan reconciliation paginates only the application's `shares/` key prefix, checks MongoDB references, and honors the grace period; the S3 role needs `s3:ListBucket` scoped to `shares/` for this feature. A transfer already in progress during deletion may finish, and a previously issued presigned URL can remain usable for up to 120 seconds.

## Current implementation status

Implemented protections include optional password protection, short-lived access tokens, private deletion tokens, one-time retrieval, atomic download authorization limits, upload validation, and dedicated rate limiters. Lifecycle handling includes expiration cleanup, bounded retries, stale-job recovery, dry-run-safe cleanup, and scoped orphan reconciliation. Phase 9 adds production deployment guidance and backend/frontend regression coverage. QR codes are not implemented.


