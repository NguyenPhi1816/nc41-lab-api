"""Modal.com GPU FLUX.1 Fill Service for NC41 Lab.

Dedicated serverless GPU microservice strictly for high-quality generative
object removal using **FLUX.1 Fill + OneReward Object Removal LoRA**
(`black-forest-labs/FLUX.1-Fill-dev` + `bytedance-research/OneReward`).

Subject segmentation (BiRefNet + SAM 2.1) and fast object removal (LaMa) stay
isolated on the cheaper T4 service in `modal/vision_app.py`.

Model weights are cached in a persistent Modal Volume (`nc41-hf-cache`) so code
updates do not re-download ~20-30 GB weights into Docker image layers.
"""

import base64
import hmac
import io
import json
import os
import time
from pathlib import Path
from typing import Any, Optional

import modal

FLUX_FILL_MODEL_ID = os.environ.get(
    "NC41_FLUX_FILL_MODEL", "black-forest-labs/FLUX.1-Fill-dev"
)
ONEREWARD_REPO_ID = os.environ.get(
    "NC41_ONEREWARD_REPO", "bytedance-research/OneReward"
)
ONEREWARD_TRANSFORMER_SUBFOLDER = "flux.1-fill-dev-OneReward-transformer"
ONEREWARD_REMOVAL_LORA_SUBFOLDER = "flux.1-fill-dev-object-removal-lora"
ONEREWARD_REMOVAL_LORA_WEIGHT = "pytorch_lora_weights.safetensors"

USE_ONEREWARD = os.environ.get("FLUX_FILL_USE_ONEREWARD", "1").strip().lower() not in (
    "0",
    "false",
    "no",
)
FLUX_FILL_STEPS = int(os.environ.get("FLUX_FILL_STEPS", "30"))
FLUX_FILL_GUIDANCE = float(
    os.environ.get("FLUX_FILL_GUIDANCE", "1.0" if USE_ONEREWARD else "30.0")
)
FLUX_FILL_TRUE_CFG = float(
    os.environ.get("FLUX_FILL_TRUE_CFG", "4.0" if USE_ONEREWARD else "1.0")
)
FLUX_MAX_PATCH_EDGE = 1024
FLUX_MIN_EDGE = 256
# OneReward's object removal LoRA was trained specifically with the prompt "remove".
ONEREWARD_REMOVAL_PROMPT = "remove"
ONEREWARD_NEGATIVE_PROMPT = "nsfw"
# Base FLUX.1-Fill-dev fallback prompt: describe only the continuous background
# (avoid negative phrases like "no pole / no shadow" which activate those tokens).
DEFAULT_BASE_REMOVAL_PROMPT = (
    "seamless continuous empty background matching the surrounding lighting, "
    "colors, perspective, depth of field, and natural photographic texture"
)
HF_CACHE_DIR = "/cache/huggingface"

app = modal.App("nc41-lab-flux-fill")
hf_cache = modal.Volume.from_name("nc41-hf-cache", create_if_missing=True)

image = (
    modal.Image.debian_slim(python_version="3.11")
    .apt_install("libgl1", "libglib2.0-0")
    .pip_install(
        "torch==2.6.0",
        "torchvision==0.21.0",
        "diffusers>=0.35.0",
        "transformers>=4.51.0",
        "peft>=0.13.0",
        "accelerate>=1.1.0",
        "sentencepiece>=0.2.0",
        "protobuf>=4.25.0",
        "huggingface_hub>=0.26.0",
        "pillow",
        "numpy",
        "fastapi[standard]",
        "python-multipart",
    )
    .env(
        {
            "HF_HOME": HF_CACHE_DIR,
            "HF_HUB_CACHE": f"{HF_CACHE_DIR}/hub",
            "NC41_FLUX_FILL_MODEL": FLUX_FILL_MODEL_ID,
            "NC41_ONEREWARD_REPO": ONEREWARD_REPO_ID,
        }
    )
    .add_local_file(
        str(Path(__file__).with_name("pipeline_flux_fill_with_cfg.py")),
        remote_path="/root/pipeline_flux_fill_with_cfg.py",
    )
)


def _encode_rgba_png_base64(rgba_u8: Any) -> str:
    from PIL import Image

    buf = io.BytesIO()
    Image.fromarray(rgba_u8, mode="RGBA").save(
        buf, format="PNG", optimize=False, compress_level=6
    )
    return base64.b64encode(buf.getvalue()).decode("ascii")


def _dilate_binary_mask(mask_bool: Any, radius_px: int) -> Any:
    import numpy as np
    import torch
    import torch.nn.functional as F

    r = int(max(0, min(64, radius_px)))
    if r == 0:
        return mask_bool.astype(np.uint8) * 255
    t = torch.from_numpy(mask_bool.astype(np.float32))[None, None, :, :]
    dilated = F.max_pool2d(t, kernel_size=2 * r + 1, stride=1, padding=r)
    return (dilated.squeeze().numpy() > 0.5).astype(np.uint8) * 255


def _match_boundary_color(
    out_rgb_u8: Any,
    orig_rgb_u8: Any,
    core_mask_bool: Any,
    max_shift: float = 12.0,
) -> Any:
    """Apply a clamped per-channel median shift from a thin ring outside the mask."""
    import numpy as np

    outer = _dilate_binary_mask(core_mask_bool, 16) >= 128
    inner = _dilate_binary_mask(core_mask_bool, 2) >= 128
    ring = outer & ~inner
    if int(np.sum(ring)) < 64:
        return out_rgb_u8

    diff = (
        orig_rgb_u8[ring].astype(np.float32)
        - out_rgb_u8[ring].astype(np.float32)
    )
    shift = np.clip(np.median(diff, axis=0), -max_shift, max_shift)
    if float(np.max(np.abs(shift))) < 0.5:
        return out_rgb_u8

    shifted = out_rgb_u8.astype(np.float32) + shift.reshape(1, 1, 3)
    return np.clip(np.round(shifted), 0, 255).astype(np.uint8)


def _resize_binary_mask(mask_u8: Any, target_w: int, target_h: int) -> Any:
    """Resize binary mask while preserving thin strokes during downscaling."""
    import numpy as np
    from PIL import Image

    src_h, src_w = mask_u8.shape
    is_downscale = target_w < src_w or target_h < src_h
    resized = np.asarray(
        Image.fromarray(mask_u8, mode="L").resize(
            (target_w, target_h), resample=Image.BILINEAR
        ),
        dtype=np.uint8,
    )
    # Lower threshold when downscaling keeps thin objects (wires, poles) intact.
    threshold = 64 if is_downscale else 128
    return (resized >= threshold).astype(np.uint8) * 255


def _verify_bearer(auth_header: Optional[str]) -> None:
    from fastapi import HTTPException

    expected = os.environ.get("MODAL_INTERNAL_SECRET", "").strip()
    if not expected:
        return
    if not auth_header or not auth_header.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="UNAUTHORIZED")
    provided = auth_header[7:].strip()
    if not hmac.compare_digest(provided, expected):
        raise HTTPException(status_code=401, detail="UNAUTHORIZED")


@app.cls(
    image=image,
    gpu="L40S",
    scaledown_window=60,
    timeout=180,
    volumes={HF_CACHE_DIR: hf_cache},
    secrets=[modal.Secret.from_name("nc41-modal-secret")],
)
class FluxFillService:
    @modal.enter()
    def load_model(self) -> None:
        import torch
        from diffusers import FluxFillPipeline, FluxTransformer2DModel

        self.model_id = os.environ.get(
            "NC41_FLUX_FILL_MODEL", FLUX_FILL_MODEL_ID
        )
        self.onereward_repo = os.environ.get(
            "NC41_ONEREWARD_REPO", ONEREWARD_REPO_ID
        )
        self.use_onereward = os.environ.get(
            "FLUX_FILL_USE_ONEREWARD", "1" if USE_ONEREWARD else "0"
        ).strip().lower() not in ("0", "false", "no")

        self.default_steps = max(
            12, min(60, int(os.environ.get("FLUX_FILL_STEPS", str(FLUX_FILL_STEPS))))
        )
        default_guidance_fallback = "1.0" if self.use_onereward else "30.0"
        default_cfg_fallback = "4.0" if self.use_onereward else "1.0"
        self.default_guidance = float(
            os.environ.get("FLUX_FILL_GUIDANCE", default_guidance_fallback)
        )
        self.default_true_cfg = float(
            os.environ.get("FLUX_FILL_TRUE_CFG", default_cfg_fallback)
        )
        hf_token = os.environ.get("HF_TOKEN") or None

        if self.use_onereward:
            from pipeline_flux_fill_with_cfg import FluxFillCFGPipeline

            transformer = FluxTransformer2DModel.from_pretrained(
                self.onereward_repo,
                subfolder=ONEREWARD_TRANSFORMER_SUBFOLDER,
                torch_dtype=torch.bfloat16,
                token=hf_token,
            )
            self.pipe = FluxFillCFGPipeline.from_pretrained(
                self.model_id,
                transformer=transformer,
                torch_dtype=torch.bfloat16,
                token=hf_token,
            )
            self.pipe.load_lora_weights(
                self.onereward_repo,
                subfolder=ONEREWARD_REMOVAL_LORA_SUBFOLDER,
                weight_name=ONEREWARD_REMOVAL_LORA_WEIGHT,
                adapter_name="object_removal_lora",
                token=hf_token,
            )
            self.pipe.set_adapters(["object_removal_lora"], adapter_weights=[1.0])
        else:
            self.pipe = FluxFillPipeline.from_pretrained(
                self.model_id,
                torch_dtype=torch.bfloat16,
                token=hf_token,
            )

        self.pipe.to("cuda")
        self.pipe.set_progress_bar_config(disable=True)
        # Persist newly downloaded weights to the Modal Volume across cold starts
        hf_cache.commit()

    def _run_flux_fill_inpaint(
        self,
        pil_img: Any,
        mask_u8: Any,
        dilate_px: int,
        feather_px: int,
        prompt: Optional[str] = None,
    ) -> dict[str, Any]:
        import numpy as np
        import torch
        import torch.nn.functional as F
        from fastapi import HTTPException
        from PIL import Image, ImageFilter

        t0 = time.perf_counter()
        img_w, img_h = pil_img.size

        if mask_u8.shape != (img_h, img_w):
            mask_u8 = _resize_binary_mask(mask_u8, img_w, img_h)

        raw_bool = mask_u8 >= 128
        if not np.any(raw_bool):
            raise HTTPException(status_code=400, detail="EMPTY_MASK")

        dilate_px = int(max(0, min(32, dilate_px)))
        feather_px = int(max(0, min(32, feather_px)))

        # Inpaint covers both user dilation and the full feather band so the
        # soft alpha ramp stays strictly inside actually-inpainted pixels
        # (never pasting untouched VAE-roundtripped pixels over the original).
        inpaint_dilate_px = min(48, dilate_px + feather_px)
        core_mask_u8 = _dilate_binary_mask(raw_bool, inpaint_dilate_px)
        alpha_seed_u8 = _dilate_binary_mask(raw_bool, dilate_px)

        ys, xs = np.where(core_mask_u8 >= 128)
        if xs.size == 0 or ys.size == 0:
            raise HTTPException(status_code=400, detail="EMPTY_MASK")

        min_x = int(xs.min())
        max_x = int(xs.max())
        min_y = int(ys.min())
        max_y = int(ys.max())
        bw = max_x - min_x + 1
        bh = max_y - min_y + 1

        # Balanced surrounding context: enough for coherent lighting/texture
        # without pulling the entire scene around tall thin poles/wires.
        ref_dim = max(
            min(bw, bh) * 2.5,
            (bw * bh) ** 0.5 * 1.4,
            max(bw, bh) * 0.35,
        )
        pad = int(max(128, min(448, ref_dim)))
        if feather_px > 0:
            pad = max(pad, feather_px * 3)

        x0 = max(0, min_x - pad)
        y0 = max(0, min_y - pad)
        x1 = min(img_w, max_x + 1 + pad)
        y1 = min(img_h, max_y + 1 + pad)
        patch_w = x1 - x0
        patch_h = y1 - y0

        patch_img = pil_img.crop((x0, y0, x1, y1))
        patch_orig_u8 = np.asarray(patch_img, dtype=np.uint8)
        patch_raw_bool = raw_bool[y0:y1, x0:x1]
        patch_mask_u8 = core_mask_u8[y0:y1, x0:x1]
        patch_alpha_seed_u8 = alpha_seed_u8[y0:y1, x0:x1]

        # Scale patch cleanly into FLUX's native range (<= 1024px longest edge)
        longest = max(patch_w, patch_h)
        if longest > FLUX_MAX_PATCH_EDGE:
            scale = FLUX_MAX_PATCH_EDGE / longest
        elif longest < FLUX_MIN_EDGE:
            scale = FLUX_MIN_EDGE / longest
        else:
            scale = 1.0

        work_w = max(16, round(patch_w * scale))
        work_h = max(16, round(patch_h * scale))

        if (work_w, work_h) != (patch_w, patch_h):
            work_img = patch_img.resize((work_w, work_h), resample=Image.LANCZOS)
            work_mask_u8 = _resize_binary_mask(patch_mask_u8, work_w, work_h)
        else:
            work_img = patch_img
            work_mask_u8 = patch_mask_u8

        # Pad to multiples of 16 for FLUX VAE without distorting aspect ratio
        pad_r = (16 - (work_w % 16)) % 16
        pad_b = (16 - (work_h % 16)) % 16
        gen_w = work_w + pad_r
        gen_h = work_h + pad_b

        if pad_r > 0 or pad_b > 0:
            img_np = np.asarray(work_img, dtype=np.float32)
            img_t = torch.from_numpy(img_np).permute(2, 0, 1).unsqueeze(0)
            pad_mode = (
                "reflect" if (work_w > pad_r and work_h > pad_b) else "replicate"
            )
            padded_img_np = (
                F.pad(img_t, (0, pad_r, 0, pad_b), mode=pad_mode)
                .squeeze(0)
                .permute(1, 2, 0)
                .clamp(0, 255)
                .byte()
                .numpy()
            )
            work_img = Image.fromarray(padded_img_np, mode="RGB")

            mask_t = torch.from_numpy(work_mask_u8)[None, None, :, :].float()
            padded_mask_u8 = (
                F.pad(mask_t, (0, pad_r, 0, pad_b), mode="constant", value=0.0)
                .squeeze()
                .clamp(0, 255)
                .byte()
                .numpy()
            )
            work_mask_img = Image.fromarray(padded_mask_u8, mode="L")
        else:
            work_mask_img = Image.fromarray(work_mask_u8, mode="L")

        seed = int.from_bytes(os.urandom(4), "big")
        generator = torch.Generator(device="cuda").manual_seed(seed)

        pipe_kwargs: dict[str, Any] = {
            "image": work_img,
            "mask_image": work_mask_img,
            "height": gen_h,
            "width": gen_w,
            "num_inference_steps": self.default_steps,
            "guidance_scale": self.default_guidance,
            "max_sequence_length": 512,
            "generator": generator,
        }

        if self.use_onereward:
            pipe_kwargs["prompt"] = ONEREWARD_REMOVAL_PROMPT
            if self.default_true_cfg > 1.0:
                pipe_kwargs["negative_prompt"] = ONEREWARD_NEGATIVE_PROMPT
                pipe_kwargs["true_cfg"] = self.default_true_cfg
        else:
            raw_prompt = (prompt or "").strip()[:300]
            if raw_prompt:
                if len(raw_prompt) <= 80:
                    pipe_kwargs["prompt"] = (
                        f"{raw_prompt}, seamless natural background matching "
                        "surrounding lighting, colors, perspective, and "
                        "photographic texture"
                    )
                else:
                    pipe_kwargs["prompt"] = raw_prompt
            else:
                pipe_kwargs["prompt"] = DEFAULT_BASE_REMOVAL_PROMPT

        with torch.inference_mode():
            result = self.pipe(**pipe_kwargs).images[0]

        if pad_r > 0 or pad_b > 0:
            result = result.crop((0, 0, work_w, work_h))

        if result.size != (patch_w, patch_h):
            result = result.resize((patch_w, patch_h), resample=Image.LANCZOS)

        out_rgb_u8 = np.asarray(result.convert("RGB"), dtype=np.uint8)
        patch_core_bool = patch_mask_u8 >= 128
        out_rgb_u8 = _match_boundary_color(
            out_rgb_u8, patch_orig_u8, patch_core_bool
        )

        if feather_px > 0:
            # 3*sigma ~= feather_px keeps blur energy inside the dilated core mask.
            alpha_img = Image.fromarray(patch_alpha_seed_u8, mode="L").filter(
                ImageFilter.GaussianBlur(radius=max(0.5, feather_px * 0.35))
            )
            soft_alpha_u8 = np.asarray(alpha_img, dtype=np.uint8).copy()
            soft_alpha_u8[~patch_core_bool] = 0
            soft_alpha_u8[patch_raw_bool] = 255
        else:
            soft_alpha_u8 = patch_mask_u8

        ays, axs = np.where(soft_alpha_u8 > 0)
        if axs.size == 0 or ays.size == 0:
            raise HTTPException(status_code=400, detail="EMPTY_MASK")

        tx0 = int(axs.min())
        ty0 = int(ays.min())
        tx1 = int(axs.max()) + 1
        ty1 = int(ays.max()) + 1

        tight_rgb = out_rgb_u8[ty0:ty1, tx0:tx1]
        tight_a = soft_alpha_u8[ty0:ty1, tx0:tx1, None]
        tight_rgba = np.concatenate([tight_rgb, tight_a], axis=2)

        inpaint_ms = round((time.perf_counter() - t0) * 1000)
        return {
            "x": x0 + tx0,
            "y": y0 + ty0,
            "width": tx1 - tx0,
            "height": ty1 - ty0,
            "imageWidth": img_w,
            "imageHeight": img_h,
            "patchPngBase64": _encode_rgba_png_base64(tight_rgba),
            "inpaintMs": inpaint_ms,
        }

    @modal.asgi_app()
    def web_app(self) -> Any:
        import numpy as np
        from fastapi import FastAPI, File, Form, Header, HTTPException, UploadFile
        from PIL import Image

        api = FastAPI(title="NC41 Lab FLUX.1 Fill Service")

        @api.get("/health")
        def health() -> dict[str, Any]:
            return {
                "status": "ok",
                "mode": "onereward" if self.use_onereward else "base",
                "model": self.model_id,
                "onerewardRepo": (
                    self.onereward_repo if self.use_onereward else None
                ),
                "steps": self.default_steps,
                "guidance": self.default_guidance,
                "trueCfgScale": self.default_true_cfg,
            }

        @api.post("/inpaint")
        async def inpaint_object_removal(
            image: UploadFile = File(...),
            mask: UploadFile = File(...),
            options: Optional[str] = Form(default=None),
            authorization: Optional[str] = Header(default=None),
        ) -> dict[str, Any]:
            _verify_bearer(authorization)

            img_bytes = await image.read()
            mask_bytes = await mask.read()
            if not img_bytes or not mask_bytes:
                raise HTTPException(
                    status_code=400, detail="EMPTY_IMAGE_OR_MASK"
                )

            dilate_px = 10
            feather_px = 8
            prompt: Optional[str] = None
            if options:
                try:
                    loaded = json.loads(options)
                    if isinstance(loaded, dict):
                        if "dilatePx" in loaded:
                            dilate_px = int(loaded["dilatePx"])
                        if "featherPx" in loaded:
                            feather_px = int(loaded["featherPx"])
                        if isinstance(loaded.get("prompt"), str):
                            prompt = loaded["prompt"]
                except (json.JSONDecodeError, TypeError, ValueError) as exc:
                    raise HTTPException(
                        status_code=400, detail="INVALID_OPTIONS_JSON"
                    ) from exc

            try:
                pil_img = Image.open(io.BytesIO(img_bytes)).convert("RGB")
                pil_mask = Image.open(io.BytesIO(mask_bytes)).convert("L")
            except Exception as exc:
                raise HTTPException(
                    status_code=400, detail="INVALID_IMAGE_OR_MASK"
                ) from exc

            mask_u8 = np.asarray(pil_mask, dtype=np.uint8)
            return self._run_flux_fill_inpaint(
                pil_img,
                mask_u8,
                dilate_px=dilate_px,
                feather_px=feather_px,
                prompt=prompt,
            )

        return api
