# Deployment readiness

## Application controls

Set `SHOTSUTRA_ENV=production` at process startup. Production disables the API documentation endpoints and defaults to same-origin browser use. For a separate frontend, set `ALLOWED_ORIGINS` to an exact comma-separated list of HTTPS origins without paths or trailing slashes. Development defaults to the loopback frontend origins on ports 5173 and 3000. Cross-origin requests currently use no cookies or credentialed CORS. An Authorization header is permitted for future authentication. CORS is a browser control and does not authorize API callers.

The following limits apply to video prediction and explanation on both model versions.

| Control | Default |
| --- | --- |
| Video file size | 52.4288 MB (52,428,800 bytes) by default. `MAX_UPLOAD_SIZE_MB` accepts integers from 1 to 50, with each unit equal to 1,048,576 bytes. |
| Entire multipart body | File limit plus 64 KiB, checked before parsing when Content-Length is present and counted while streaming. |
| Upload receive deadline | 30 seconds total while receiving the body. Set `SHOTSUTRA_UPLOAD_TIMEOUT_SECONDS` from 1 to 300. |
| Upload admission | One upload or model operation per process, with no inference queue. Busy requests receive HTTP 503. |
| Rate | 12 admitted attempts per 60 seconds per client in production, 120 in development. Set `SHOTSUTRA_UPLOADS_PER_MINUTE` from 0 to 6000. Zero disables the application limiter. |
| Rate table | `SHOTSUTRA_RATE_MAX_CLIENTS` defaults to 4096, range 1–65536. A new client is rejected once the table is full until the next window. Limited requests get HTTP 429 and Retry-After. |
| Video metadata | Up to 1920 pixels on the long side, 1080 on the short side, 2,073,600 pixels total, 20 seconds, and 14,400 source frames. Headers and decoded samples are checked. |

The limiter uses the ASGI client address and does not parse forwarded headers. At a reverse proxy, configure the server to trust forwarded addresses only from the proxy and have the proxy replace inbound forwarding headers. Without trusted forwarding, users behind the same proxy can share a limit. The in-process limit resets on restart and is not shared across replicas. Apply connection limits, upload and header timeouts, body limits, and broader rate limits at the ingress as well.

Health and capability checks are unthrottled and sent with `Cache-Control: no-store`. Use the selected model’s health route for readiness. A healthy response confirms model initialization. Saturation is reported by upload admission.

## Hosting and privacy requirements

- Start with one web worker per model instance and set host-level CPU, memory, disk and connection budgets. Use a private, quota-limited temporary directory with restricted permissions. Verify cold start, prediction, explanation and shutdown on the intended host.
- The receive deadline applies to upload reads. The in-process OpenCV, PyTorch and Ultralytics worker cannot be forcibly stopped safely by an asyncio timeout. The worker retains its slot and temporary file if the HTTP request is cancelled. A hard processing deadline requires an isolated, supervised worker process that the host can terminate and recover, with explicit cleanup.
- Run native decoding under a low-privilege account or isolated container, with no model-file write access and no network egress. Header checks and decoded-frame limits do not sandbox OpenCV or bound every allocation made by native codecs. Track security updates for Python, Starlette, multipart parsing, OpenCV and the inference stack.
- The app uses temporary files for multipart parsing and video processing. It closes or removes them on normal completion, failure and handled cancellation. A process crash or filesystem removal error can leave files behind. Use a host cleanup policy for orphaned files and assess proxy buffering, access logs, backups, and retention separately. Publish a privacy notice and disclose when a video is sent to the server.
- Keep model paths and secrets outside public web roots. Supply secrets through deployment configuration and never through `VITE_*` variables, which are available to clients. Limit proxy logs to necessary metadata. Avoid logging request bodies, filenames, authorization headers, and model responses.
- Authentication, database and dashboard remain mandatory. Future authenticated deployments should verify identity before upload admission and apply user quotas alongside network-level limits. Decide access, retention, deletion, and audit policies before saving any analysis history.

## Checkpoint and licensing boundaries

- V3 and V4 classifiers use restricted checkpoint loading. V4 verifies all four configured artifacts with SHA-256 before loading. Ultralytics detector and segmentation deserialization can execute Python code. Keep those exact artifacts operator-provisioned and read-only and exclude model directories from upload destinations.
- The [CricShot10k repository](https://github.com/Dihan69/CricShot10k/blob/main/README.md) restricts the dataset to non-commercial research and notes that broadcast copyrights remain with the original holders. Do not bundle clips or extracted frames. Confirm separately whether serving or distributing the trained classifiers and the specific published detector and segmentation weights is allowed. The dataset note and download listing do not grant a verified deployment license for those artifacts.
- [Ultralytics licensing](https://www.ultralytics.com/license) describes AGPL-3.0 and Enterprise options. Confirm the obligations for this application, its model artifacts, and network delivery, and resolve any conflicts with dataset or checkpoint permissions before public release.
- [Website image credits](image_credits.md) record CC BY, CC BY-SA, and public-domain assets. Keep creator, license, source, and modification notices. Review ShareAlike for adapted photographs, territorial public-domain status, and personality rights. YouTube lessons use the creator’s player and fallback link. Review current embedding terms, third-party privacy disclosures, and availability on the intended host.

Public release remains pending licensing clearance, hosting isolation and budgets, a privacy and retention policy, and the mandatory account work.
