# NC41 Lab Modal.com Vision Service

Serverless GPU microservice running **BiRefNet** (ungated MIT salient auto-subject segmentation) + **SAM 2.1 (`facebook/sam2.1-hiera-large`)** for interactive `+` / `-` point refinement + **LaMa (`big-lama.pt`)** for object removal and lossless RGBA patch inpainting.

## 1. Prerequisites

```bash
pip install modal
modal setup
```

## 2. Create Internal Secret

Generate a strong shared secret and store it as a Modal Secret named `nc41-modal-secret`:

```bash
modal secret create nc41-modal-secret \
  MODAL_INTERNAL_SECRET="<your-long-random-secret>"
```

### Optional: Switch Auto-Mask Model to `briaai/RMBG-2.0`

By default the service uses `ZhengPeng7/BiRefNet` (ungated MIT). If you have accepted the `briaai/RMBG-2.0` license on Hugging Face and want to use it instead, include `NC41_SALIENT_MODEL` and `HF_TOKEN` in the secret:

```bash
modal secret create nc41-modal-secret \
  MODAL_INTERNAL_SECRET="<your-long-random-secret>" \
  NC41_SALIENT_MODEL="briaai/RMBG-2.0" \
  HF_TOKEN="hf_..."
```

> Note: When switching the default model baked into the image at build time, also pass the env var in your shell before running `modal deploy`.

## 3. Deploy

From `nc41-lab-api/`:

```bash
modal deploy modal/vision_app.py
```

Modal will print a single ASGI endpoint URL like:

```text
https://<workspace>--nc41-lab-vision-visionservice-web-app.modal.run
```

## 4. Connect `nc41-lab-api`

Set these environment variables in `nc41-lab-api/.env` (and Render dashboard for production):

```env
MODAL_VISION_BASE_URL=https://<workspace>--nc41-lab-vision-visionservice-web-app.modal.run
MODAL_INTERNAL_SECRET=<same-secret-as-above>
MODAL_VISION_TIMEOUT_MS=60000
```

## 5. Local Development Test

```bash
modal serve modal/vision_app.py
```

---

## 6. Generative Object Removal (`modal/flux_fill_app.py` — FLUX.1 Fill + OneReward on L40S)

Separate serverless app dedicated **strictly** to generative object removal (`mode: "generative"`). By default it loads **`black-forest-labs/FLUX.1-Fill-dev`** paired with ByteDance's RL-trained **`bytedance-research/OneReward`** transformer and **`flux.1-fill-dev-object-removal-lora`** via `FluxFillCFGPipeline` (`modal/pipeline_flux_fill_with_cfg.py`, `true_cfg=4.0`, `guidance_scale=1.0`, fixed prompt `"remove"`). Subject masking (`BiRefNet + SAM 2.1`) and fast removal (`LaMa`) remain on the cheaper `T4` app above (`modal/vision_app.py`).

Optional env overrides (via Modal secret):
- `FLUX_FILL_USE_ONEREWARD=0`: fall back to base `FLUX.1-Fill-dev` (`guidance_scale=30.0`, `true_cfg=1.0`)
- `FLUX_FILL_STEPS=30`: inference steps (`12..60`)
- `FLUX_FILL_GUIDANCE` / `FLUX_FILL_TRUE_CFG`: override guidance / CFG scales

### Prerequisites

1. Accept the license on Hugging Face for [`black-forest-labs/FLUX.1-Fill-dev`](https://huggingface.co/black-forest-labs/FLUX.1-Fill-dev) (note: non-commercial license).
2. Add your `HF_TOKEN` to `nc41-modal-secret` alongside `MODAL_INTERNAL_SECRET`:

```bash
modal secret create nc41-modal-secret --force \
  MODAL_INTERNAL_SECRET="<your-long-random-secret>" \
  HF_TOKEN="hf_..."
```

### Deploy

```bash
modal deploy modal/flux_fill_app.py
```

Model weights are cached automatically in the persistent Modal Volume `nc41-hf-cache` on the first cold start (subsequent cold starts skip downloading).

Set the printed URL in `nc41-lab-api/.env` (and Render dashboard for production):

```env
MODAL_FLUX_FILL_BASE_URL=https://<workspace>--nc41-lab-flux-fill-fluxfillservice-web-app.modal.run
MODAL_FLUX_FILL_TIMEOUT_MS=180000
```

> **Cost tip**: The app uses `gpu="L40S"` with `scaledown_window=60` and is only warmed up when the user selects **Tái tạo AI** inside the **Xóa vật thể** tool. Set a Spending Limit in Modal Dashboard if you want to stay strictly inside the $30/month free Starter credit.
