# Vision API (`/api/v1/vision`)

Proxy endpoints forwarding subject-detection requests from NC41 Lab clients to the serverless Modal.com GPU service (**BiRefNet** auto-mask + **SAM 2.1** interactive point refinement).

## Configuration

| Environment Variable | Default | Description |
| --- | --- | --- |
| `MODAL_VISION_BASE_URL` | `""` | Deployed Modal ASGI base URL (without trailing slash) |
| `MODAL_INTERNAL_SECRET` | `""` | Shared Bearer secret sent to Modal (`Authorization: Bearer <secret>`) |
| `MODAL_VISION_TIMEOUT_MS` | `60000` | Upstream timeout in milliseconds |

## Auth & Rate Limits

Endpoints are public so both Guest and signed-in users can use subject detection. Requests are rate-limited per client IP using a 60-second sliding window:

- `POST /api/v1/vision/warmup`: 12 req/min
- `POST /api/v1/vision/subject-mask/encode`: 25 req/min
- `POST /api/v1/vision/subject-mask/decode`: 90 req/min

## Endpoints

### `POST /api/v1/vision/warmup`
- **Auth**: Public
- **Response (`200 OK`)**: `{ "ok": true, "status": "ok" }`
- **Errors**: `429 Too Many Requests`, `502 Bad Gateway`, `503 Service Unavailable`, `504 Gateway Timeout`.

### `POST /api/v1/vision/subject-mask/encode`
- **Auth**: Public
- **Body**: `multipart/form-data`
  - `file` (required): JPEG, PNG, or WebP preview image (validated via magic bytes, max 4 MB).
  - `options` (optional JSON string): `{ "restorePoints"?: [{ "x": number, "y": number, "label": 0 | 1 }], "useAutoMaskBase"?: boolean, "preferWholeObject"?: boolean }` (max 32 points).
- **Response (`200 OK`)**:
  ```json
  {
    "embeddingId": "8a3f92c1...",
    "width": 1024,
    "height": 683,
    "maskPngBase64": "<base64-8bit-grayscale-png>",
    "score": 0.94,
    "bbox": { "x": 0.2, "y": 0.1, "w": 0.5, "h": 0.7 },
    "encodeMs": 320,
    "decodeMs": 0,
    "usedAutoMask": true
  }
  ```
- **Errors**: `400 Bad Request` on missing/invalid file or options, `429`, `502`, `503`, `504`.

### `POST /api/v1/vision/subject-mask/decode`
- **Auth**: Public
- **Body**:
  ```json
  {
    "embeddingId": "8a3f92c1...",
    "points": [{ "x": 0.5, "y": 0.5, "label": 1 }],
    "preferWholeObject": false,
    "useAutoMaskBase": true
  }
  ```
- **Response (`200 OK`)**:
  ```json
  {
    "embeddingId": "8a3f92c1...",
    "width": 1024,
    "height": 683,
    "maskPngBase64": "<base64-8bit-grayscale-png>",
    "score": 0.96,
    "bbox": { "x": 0.2, "y": 0.1, "w": 0.5, "h": 0.7 },
    "decodeMs": 22,
    "usedAutoMask": false
  }
  ```
- **Errors**: `404 Not Found` (`EMBEDDING_EXPIRED`) when Modal embedding cache has expired (client should transparently re-encode), `400`, `429`, `502`, `503`, `504`.
