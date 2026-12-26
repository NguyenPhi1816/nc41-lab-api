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
