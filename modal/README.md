# NC41 Lab Modal.com Object Removal Service

Serverless GPU microservice dedicated to generative object removal (**FLUX.1 Fill + OneReward Object Removal LoRA** on `L40S`).

> Note: Subject masking (Chủ thể / Nền) is performed 100% client-side with manual polygon & brush drawing and adjustable feathering. The former `modal/vision_app.py` (BiRefNet + SAM 2.1 + LaMa) service has been removed.

## 1. Prerequisites

1. Accept the license on Hugging Face for [`black-forest-labs/FLUX.1-Fill-dev`](https://huggingface.co/black-forest-labs/FLUX.1-Fill-dev) (note: non-commercial license).
2. Install and authenticate Modal:

```bash
pip install modal
modal setup
```

## 2. Create Internal Secret

```bash
modal secret create nc41-modal-secret --force \
  MODAL_INTERNAL_SECRET="<your-long-random-secret>" \
  HF_TOKEN="hf_..."
```

Optional env overrides (via Modal secret):
- `FLUX_FILL_USE_ONEREWARD=0`: fall back to base `FLUX.1-Fill-dev` (`guidance_scale=30.0`, `true_cfg=1.0`)
- `FLUX_FILL_STEPS=30`: inference steps (`12..60`)
- `FLUX_FILL_GUIDANCE` / `FLUX_FILL_TRUE_CFG`: override guidance / CFG scales

## 3. Deploy

From `nc41-lab-api/`:

```bash
modal deploy modal/flux_fill_app.py
```

Model weights are cached automatically in the persistent Modal Volume `nc41-hf-cache` on the first cold start (subsequent cold starts skip downloading).

## 4. Connect `nc41-lab-api`

Set these environment variables in `nc41-lab-api/.env` (and Render dashboard for production):

```env
MODAL_INTERNAL_SECRET=<same-secret-as-above>
MODAL_FLUX_FILL_BASE_URL=https://<workspace>--nc41-lab-flux-fill-fluxfillservice-web-app.modal.run
MODAL_FLUX_FILL_TIMEOUT_MS=180000
```

> **Cost tip**: The app uses `gpu="L40S"` with `scaledown_window=60` and is only warmed up when the user opens the **Xóa vật thể** tool. Set a Spending Limit in Modal Dashboard if you want to stay strictly inside the $30/month free Starter credit.
