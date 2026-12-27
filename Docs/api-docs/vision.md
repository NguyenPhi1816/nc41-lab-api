# Vision API (`/api/v1/vision`)

Proxy endpoints forwarding generative object-removal requests from NC41 Lab clients to the serverless Modal.com GPU service (**FLUX.1 Fill + OneReward Object Removal LoRA** on `L40S`).

> Note: Subject masking (Chủ thể / Nền) is performed 100% locally on the client via manual polygon & brush drawing with adjustable edge feathering. The former BiRefNet / SAM 2.1 / LaMa service (`modal/vision_app.py`) has been removed.

## Configuration

| Environment Variable | Default | Description |
| --- | --- | --- |
| `MODAL_INTERNAL_SECRET` | `""` | Shared Bearer secret sent to Modal (`Authorization: Bearer <secret>`) |
| `MODAL_FLUX_FILL_BASE_URL` | `""` | Deployed Modal ASGI base URL for `modal/flux_fill_app.py` (without trailing slash) |
| `MODAL_FLUX_FILL_TIMEOUT_MS` | `180000` | Upstream timeout in milliseconds for `flux_fill_app.py` |

## Auth & Rate Limits

Endpoints are public so both Guest and signed-in users can use object removal. Requests are rate-limited per client IP using a 60-second sliding window:

- `POST /api/v1/vision/inpaint/warmup`: 12 req/min
- `POST /api/v1/vision/inpaint`: 15 req/min

## Endpoints

### `POST /api/v1/vision/inpaint/warmup`
- **Auth**: Public
- **Purpose**: Warms up the dedicated `FLUX.1 Fill` (`L40S`) container when the user opens the object removal tool.
- **Response (`200 OK`)**: `{ "ok": true, "status": "ok" }`
- **Errors**: `429 Too Many Requests`, `502 Bad Gateway`, `503 Service Unavailable` (if `MODAL_FLUX_FILL_BASE_URL` is unset), `504 Gateway Timeout`.

### `POST /api/v1/vision/inpaint`
- **Auth**: Public
- **Body**: `multipart/form-data`
  - `image` (required): Clean ungraded source image (JPEG, PNG, or WebP, max 4 MB).
  - `mask` (required): 8-bit grayscale PNG removal mask (white `>= 128` = remove, max 4 MB).
  - `options` (optional JSON string): `{ "mode"?: "generative", "dilatePx"?: number (0..32), "featherPx"?: number (0..32), "prompt"?: string (max 300 chars) }`. Always routes to `MODAL_FLUX_FILL_BASE_URL` (`FLUX.1 Fill` on `L40S`).
- **Response (`200 OK`)**:
  ```json
  {
    "x": 120,
    "y": 80,
    "width": 320,
    "height": 240,
    "imageWidth": 1536,
    "imageHeight": 1024,
    "patchPngBase64": "<base64-tight-rgba-png-patch>",
    "inpaintMs": 6500
  }
  ```
- **Errors**: `400 Bad Request` on missing/invalid image, non-PNG mask, empty mask, or invalid options, `429`, `502`, `503`, `504`.
