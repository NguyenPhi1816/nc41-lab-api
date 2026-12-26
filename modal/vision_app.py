"""Modal.com GPU Vision Service for NC41 Lab.

Provides:
- Salient auto-subject segmentation via BiRefNet (default, ungated MIT)
  or RMBG-2.0 when NC41_SALIENT_MODEL=briaai/RMBG-2.0 with HF_TOKEN.
- Interactive point refinement via SAM 2.1 (facebook/sam2.1-hiera-large)
  with cached image embeddings in container RAM and modal.Dict.
- Object removal & region regeneration via LaMa (big-lama.pt TorchScript)
  with context-patched RGBA PNG output for lossless frontend retouch layering.
"""

import base64
import hmac
import io
import json
import os
import time
import uuid
from collections import OrderedDict
from typing import Any, Optional

import modal

SALIENT_MODEL_ID = os.environ.get("NC41_SALIENT_MODEL", "ZhengPeng7/BiRefNet")
SAM2_MODEL_ID = os.environ.get("NC41_SAM2_MODEL", "facebook/sam2.1-hiera-large")
LAMA_MODEL_URL = (
    "https://github.com/enesmsahin/simple-lama-inpainting/releases/download/"
    "v0.1.0/big-lama.pt"
)
LAMA_MODEL_PATH = "/models/big-lama.pt"
EMBEDDING_TTL_SECONDS = 30 * 60
LOCAL_CACHE_MAX_ITEMS = 32
MAX_IMAGE_EDGE = 1536
LAMA_MAX_PATCH_EDGE = 1536
SALIENT_INPUT_SIZE = 1024

app = modal.App("nc41-lab-vision")
embedding_store = modal.Dict.from_name(
    "nc41-sam2-embeddings", create_if_missing=True
)


def _download_models() -> None:
    """Bake model weights into the container image at build time."""
    import urllib.request
    from huggingface_hub import snapshot_download
    from transformers import AutoModelForImageSegmentation

    salient_id = os.environ.get("NC41_SALIENT_MODEL", "ZhengPeng7/BiRefNet")
    sam2_id = os.environ.get("NC41_SAM2_MODEL", "facebook/sam2.1-hiera-large")
    hf_token = os.environ.get("HF_TOKEN") or None

    AutoModelForImageSegmentation.from_pretrained(
        salient_id,
        trust_remote_code=True,
        token=hf_token,
    )
    snapshot_download(repo_id=sam2_id, token=hf_token)

    os.makedirs(os.path.dirname(LAMA_MODEL_PATH), exist_ok=True)
    if not os.path.exists(LAMA_MODEL_PATH):
        urllib.request.urlretrieve(LAMA_MODEL_URL, LAMA_MODEL_PATH)


image = (
    modal.Image.debian_slim(python_version="3.11")
    .apt_install("git", "libgl1", "libglib2.0-0")
    .pip_install(
        "torch==2.6.0",
        "torchvision==0.21.0",
        "timm",
        "einops",
        "kornia",
        "transformers>=4.46.0",
        "huggingface_hub",
        "sam2",
        "pillow",
        "numpy",
        "fastapi[standard]",
        "python-multipart",
    )
    .env(
        {
            "NC41_SALIENT_MODEL": SALIENT_MODEL_ID,
            "NC41_SAM2_MODEL": SAM2_MODEL_ID,
        }
    )
    .run_function(_download_models)
)


def _compute_bbox_from_alpha(mask_u8: Any) -> Optional[dict[str, float]]:
    import numpy as np

    ys, xs = np.where(mask_u8 >= 128)
    if xs.size == 0 or ys.size == 0:
        return None
    h, w = mask_u8.shape
    min_x = int(xs.min())
    max_x = int(xs.max())
    min_y = int(ys.min())
    max_y = int(ys.max())
    return {
        "x": min_x / w,
        "y": min_y / h,
        "w": (max_x - min_x + 1) / w,
        "h": (max_y - min_y + 1) / h,
    }


def _encode_mask_png_base64(mask_u8: Any) -> str:
    from PIL import Image

    buf = io.BytesIO()
    Image.fromarray(mask_u8, mode="L").save(
        buf, format="PNG", optimize=False, compress_level=6
    )
    return base64.b64encode(buf.getvalue()).decode("ascii")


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


def _logits_to_smooth_alpha_u8(logits: Any) -> Any:
    import numpy as np

    low_edge = -1.1
    edge_span = 2.2
    t = np.clip((logits.astype(np.float32) - low_edge) / edge_span, 0.0, 1.0)
    smooth = t * t * (3.0 - 2.0 * t)
    return np.round(smooth * 255.0).astype(np.uint8)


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
    gpu="T4",
    scaledown_window=120,
    timeout=120,
    secrets=[modal.Secret.from_name("nc41-modal-secret")],
)
class VisionService:
    @modal.enter()
    def load_models(self) -> None:
        import torch
        from sam2.sam2_image_predictor import SAM2ImagePredictor
        from torchvision import transforms
        from transformers import AutoModelForImageSegmentation

        self.device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
        self.salient_model_id = os.environ.get(
            "NC41_SALIENT_MODEL", "ZhengPeng7/BiRefNet"
        )
        self.sam2_model_id = os.environ.get(
            "NC41_SAM2_MODEL", "facebook/sam2.1-hiera-large"
        )
        hf_token = os.environ.get("HF_TOKEN") or None

        self.salient_model = AutoModelForImageSegmentation.from_pretrained(
            self.salient_model_id,
            trust_remote_code=True,
            token=hf_token,
        ).to(self.device)
        self.salient_model.eval()
        if self.device.type == "cuda":
            self.salient_model.half()

        self.salient_transform = transforms.Compose(
            [
                transforms.Resize((SALIENT_INPUT_SIZE, SALIENT_INPUT_SIZE)),
                transforms.ToTensor(),
                transforms.Normalize(
                    [0.485, 0.456, 0.406], [0.229, 0.224, 0.225]
                ),
            ]
        )

        self.sam_predictor = SAM2ImagePredictor.from_pretrained(
            self.sam2_model_id, device=str(self.device)
        )
        self.lama_model = torch.jit.load(
            LAMA_MODEL_PATH, map_location=self.device
        )
        self.lama_model.eval()
        self._local_cache: OrderedDict[str, dict[str, Any]] = OrderedDict()

    def _put_cache(self, embedding_id: str, entry: dict[str, Any]) -> None:
        self._local_cache[embedding_id] = entry
        self._local_cache.move_to_end(embedding_id)
        while len(self._local_cache) > LOCAL_CACHE_MAX_ITEMS:
            self._local_cache.popitem(last=False)

    def _serialize_features(self, features: dict[str, Any]) -> dict[str, Any]:
        import torch

        image_embed = (
            features["image_embed"].detach().to("cpu", dtype=torch.float16).numpy()
        )
        high_res = [
            t.detach().to("cpu", dtype=torch.float16).numpy()
            for t in features["high_res_feats"]
        ]
        return {"image_embed": image_embed, "high_res_feats": high_res}

    def _restore_features(self, serialized: dict[str, Any]) -> dict[str, Any]:
        import torch

        dtype = torch.bfloat16 if self.device.type == "cuda" else torch.float32
        return {
            "image_embed": torch.from_numpy(serialized["image_embed"]).to(
                device=self.device, dtype=dtype
            ),
            "high_res_feats": [
                torch.from_numpy(arr).to(device=self.device, dtype=dtype)
                for arr in serialized["high_res_feats"]
            ],
        }

    def _get_embedding(self, embedding_id: str) -> Optional[dict[str, Any]]:
        now = time.time()
        entry = self._local_cache.get(embedding_id)
        if entry is not None:
            if now - entry["created_at"] > EMBEDDING_TTL_SECONDS:
                self._local_cache.pop(embedding_id, None)
                return None
            self._local_cache.move_to_end(embedding_id)
            return entry

        remote = embedding_store.get(embedding_id)
        if remote is None:
            return None
        if now - remote.get("created_at", 0) > EMBEDDING_TTL_SECONDS:
            return None
        self._put_cache(embedding_id, remote)
        return remote

    def _run_salient_auto_mask(self, pil_img: Any) -> tuple[Any, Any, Optional[dict[str, float]], float]:
        import numpy as np
        import torch
        from PIL import Image

        w, h = pil_img.size
        inp = self.salient_transform(pil_img).unsqueeze(0).to(self.device)
        if self.device.type == "cuda":
            inp = inp.half()

        with torch.inference_mode():
            preds = self.salient_model(inp)
            if isinstance(preds, (list, tuple)):
                logits = preds[-1]
            else:
                logits = preds
            prob = logits.float().sigmoid().squeeze().cpu().numpy()

        prob_img = Image.fromarray(
            np.clip(prob * 255.0, 0, 255).astype(np.uint8), mode="L"
        )
        prob_resized = (
            np.asarray(prob_img.resize((w, h), resample=Image.BILINEAR), dtype=np.float32)
            / 255.0
        )
        auto_mask_u8 = np.round(np.clip(prob_resized, 0.0, 1.0) * 255.0).astype(
            np.uint8
        )
        auto_bbox = _compute_bbox_from_alpha(auto_mask_u8)

        fg_vals = prob_resized[auto_mask_u8 >= 128]
        auto_score = float(np.mean(fg_vals)) if fg_vals.size > 0 else 0.0

        prob_256 = (
            np.asarray(
                prob_img.resize((256, 256), resample=Image.BILINEAR),
                dtype=np.float32,
            )
            / 255.0
        )
        p_clamped = np.clip(prob_256, 1e-4, 1.0 - 1e-4)
        low_res_logits = np.clip(
            np.log(p_clamped / (1.0 - p_clamped)), -10.0, 10.0
        )[None, :, :].astype(np.float32)

        return auto_mask_u8, low_res_logits, auto_bbox, auto_score

    def _run_sam_decode(
        self,
        entry: dict[str, Any],
        points: list[dict[str, Any]],
        prefer_whole_object: bool,
        use_auto_mask_base: bool,
    ) -> dict[str, Any]:
        import numpy as np
        import torch

        t0 = time.perf_counter()
        h, w = entry["orig_hw"]

        if len(points) == 0 and use_auto_mask_base:
            auto_mask_u8 = entry["auto_mask_u8"]
            decode_ms = round((time.perf_counter() - t0) * 1000)
            return {
                "width": w,
                "height": h,
                "maskPngBase64": _encode_mask_png_base64(auto_mask_u8),
                "score": float(entry.get("auto_score", 0.0)),
                "bbox": entry.get("auto_bbox"),
                "decodeMs": decode_ms,
                "usedAutoMask": True,
            }

        self.sam_predictor._features = self._restore_features(entry["features"])
        self.sam_predictor._orig_hw = [(h, w)]
        self.sam_predictor._is_image_set = True

        coords = np.array(
            [
                [
                    max(0.0, min(w - 1.0, float(p["x"]) * w)),
                    max(0.0, min(h - 1.0, float(p["y"]) * h)),
                ]
                for p in points
            ],
            dtype=np.float32,
        )
        labels = np.array([int(p["label"]) for p in points], dtype=np.int32)

        auto_low_res = entry.get("auto_low_res_logits")
        with torch.inference_mode():
            if self.device.type == "cuda":
                autocast_ctx = torch.autocast("cuda", dtype=torch.bfloat16)
            else:
                from contextlib import nullcontext

                autocast_ctx = nullcontext()

            with autocast_ctx:
                if use_auto_mask_base and auto_low_res is not None:
                    masks, scores, _ = self.sam_predictor.predict(
                        point_coords=coords,
                        point_labels=labels,
                        mask_input=auto_low_res,
                        multimask_output=False,
                        return_logits=True,
                    )
                else:
                    masks, scores, _ = self.sam_predictor.predict(
                        point_coords=coords,
                        point_labels=labels,
                        multimask_output=True,
                        return_logits=True,
                    )

        num_masks = masks.shape[0]
        best_idx = int(np.argmax(scores))
        best_score = float(scores[best_idx])

        if prefer_whole_object and num_masks > 1 and not use_auto_mask_base:
            min_score = best_score - 0.15
            max_area_ratio = 0.85
            chosen_idx = best_idx
            chosen_area = 0
            pixel_count = w * h
            for c in range(num_masks):
                cand_score = float(scores[c])
                if cand_score < min_score:
                    continue
                area = int(np.sum(masks[c] > 0.0))
                ratio = area / max(pixel_count, 1)
                if ratio <= max_area_ratio and area > chosen_area:
                    chosen_area = area
                    chosen_idx = c
            best_idx = chosen_idx
            best_score = float(scores[chosen_idx])

        mask_u8 = _logits_to_smooth_alpha_u8(masks[best_idx])
        bbox = _compute_bbox_from_alpha(mask_u8)
        decode_ms = round((time.perf_counter() - t0) * 1000)

        return {
            "width": w,
            "height": h,
            "maskPngBase64": _encode_mask_png_base64(mask_u8),
            "score": max(0.0, min(1.0, best_score)),
            "bbox": bbox,
            "decodeMs": decode_ms,
            "usedAutoMask": False,
        }

    def _run_lama_inpaint(
        self,
        pil_img: Any,
        mask_u8: Any,
        dilate_px: int,
        feather_px: int,
    ) -> dict[str, Any]:
        import numpy as np
        import torch
        import torch.nn.functional as F
        from fastapi import HTTPException
        from PIL import Image, ImageFilter

        t0 = time.perf_counter()
        img_w, img_h = pil_img.size

        if mask_u8.shape != (img_h, img_w):
            mask_u8 = np.asarray(
                Image.fromarray(mask_u8, mode="L").resize(
                    (img_w, img_h), resample=Image.NEAREST
                ),
                dtype=np.uint8,
            )

        raw_bool = mask_u8 >= 128
        if not np.any(raw_bool):
            raise HTTPException(status_code=400, detail="EMPTY_MASK")

        dilate_px = int(max(0, min(32, dilate_px)))
        feather_px = int(max(0, min(32, feather_px)))

        core_mask_u8 = _dilate_binary_mask(raw_bool, dilate_px)
        alpha_dilate_px = dilate_px + (max(1, feather_px // 2) if feather_px > 0 else 0)
        alpha_source_u8 = _dilate_binary_mask(raw_bool, alpha_dilate_px)

        ys, xs = np.where(alpha_source_u8 >= 128)
        if xs.size == 0 or ys.size == 0:
            raise HTTPException(status_code=400, detail="EMPTY_MASK")

        min_x = int(xs.min())
        max_x = int(xs.max())
        min_y = int(ys.min())
        max_y = int(ys.max())
        bw = max_x - min_x + 1
        bh = max_y - min_y + 1

        # Include generous surrounding context so LaMa matches background texture
        pad = max(128, int(max(bw, bh) * 0.75))
        if feather_px > 0:
            pad = max(pad, feather_px * 3)

        x0 = max(0, min_x - pad)
        y0 = max(0, min_y - pad)
        x1 = min(img_w, max_x + 1 + pad)
        y1 = min(img_h, max_y + 1 + pad)
        patch_w = x1 - x0
        patch_h = y1 - y0

        patch_img = pil_img.crop((x0, y0, x1, y1))
        patch_mask_u8 = core_mask_u8[y0:y1, x0:x1]
        patch_alpha_u8 = alpha_source_u8[y0:y1, x0:x1]

        # Resize oversized patches temporarily for LaMa VRAM/latency, then upscale back
        longest = max(patch_w, patch_h)
        if longest > LAMA_MAX_PATCH_EDGE:
            scale = LAMA_MAX_PATCH_EDGE / longest
            work_w = max(8, round(patch_w * scale))
            work_h = max(8, round(patch_h * scale))
            work_img = patch_img.resize((work_w, work_h), resample=Image.LANCZOS)
            work_mask_u8 = np.asarray(
                Image.fromarray(patch_mask_u8, mode="L").resize(
                    (work_w, work_h), resample=Image.NEAREST
                ),
                dtype=np.uint8,
            )
        else:
            work_w, work_h = patch_w, patch_h
            work_img = patch_img
            work_mask_u8 = patch_mask_u8

        pad_r = (8 - (work_w % 8)) % 8
        pad_b = (8 - (work_h % 8)) % 8

        img_np = np.asarray(work_img, dtype=np.float32) / 255.0
        img_t = torch.from_numpy(img_np).permute(2, 0, 1).unsqueeze(0).to(self.device)
        mask_t = (
            torch.from_numpy((work_mask_u8 >= 128).astype(np.float32))
            .unsqueeze(0)
            .unsqueeze(0)
            .to(self.device)
        )

        if pad_r > 0 or pad_b > 0:
            pad_mode = "reflect" if (work_w > pad_r and work_h > pad_b) else "replicate"
            img_t = F.pad(img_t, (0, pad_r, 0, pad_b), mode=pad_mode)
            mask_t = F.pad(mask_t, (0, pad_r, 0, pad_b), mode="constant", value=0.0)

        with torch.inference_mode():
            out_t = self.lama_model(img_t, mask_t)

        out_np = (
            out_t[0, :, :work_h, :work_w]
            .detach()
            .float()
            .clamp(0.0, 1.0)
            .permute(1, 2, 0)
            .cpu()
            .numpy()
        )
        out_rgb_u8 = np.round(out_np * 255.0).astype(np.uint8)

        if (work_w, work_h) != (patch_w, patch_h):
            out_rgb_u8 = np.asarray(
                Image.fromarray(out_rgb_u8, mode="RGB").resize(
                    (patch_w, patch_h), resample=Image.LANCZOS
                ),
                dtype=np.uint8,
            )

        if feather_px > 0:
            alpha_img = Image.fromarray(patch_alpha_u8, mode="L").filter(
                ImageFilter.GaussianBlur(radius=max(0.5, feather_px * 0.5))
            )
            soft_alpha_u8 = np.asarray(alpha_img, dtype=np.uint8)
        else:
            soft_alpha_u8 = patch_alpha_u8

        # Return only the tight region where soft alpha is non-zero to shrink payload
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
        import torch
        from fastapi import FastAPI, File, Form, Header, HTTPException, UploadFile
        from PIL import Image
        from pydantic import BaseModel, Field

        api = FastAPI(title="NC41 Lab Vision Service")

        class PromptPoint(BaseModel):
            x: float = Field(ge=0.0, le=1.0)
            y: float = Field(ge=0.0, le=1.0)
            label: int = Field(ge=0, le=1)

        class DecodeRequest(BaseModel):
            embeddingId: str = Field(min_length=1, max_length=128)
            points: list[PromptPoint] = Field(default_factory=list, max_length=32)
            preferWholeObject: bool = False
            useAutoMaskBase: bool = False

        @api.get("/health")
        def health() -> dict[str, Any]:
            return {
                "status": "ok",
                "device": str(self.device),
                "salientModel": self.salient_model_id,
                "samModel": self.sam2_model_id,
                "lamaModel": "big-lama.pt",
            }

        @api.post("/subject-mask/encode")
        async def encode_subject_mask(
            file: UploadFile = File(...),
            options: Optional[str] = Form(default=None),
            authorization: Optional[str] = Header(default=None),
        ) -> dict[str, Any]:
            _verify_bearer(authorization)

            raw_bytes = await file.read()
            if not raw_bytes:
                raise HTTPException(status_code=400, detail="EMPTY_IMAGE")

            parsed_opts: dict[str, Any] = {}
            if options:
                try:
                    loaded = json.loads(options)
                    if isinstance(loaded, dict):
                        parsed_opts = loaded
                except json.JSONDecodeError as exc:
                    raise HTTPException(
                        status_code=400, detail="INVALID_OPTIONS_JSON"
                    ) from exc

            restore_points = parsed_opts.get("restorePoints") or []
            use_auto_mask_base = parsed_opts.get("useAutoMaskBase", True) is not False
            prefer_whole_object = bool(parsed_opts.get("preferWholeObject", False))

            try:
                pil_img = Image.open(io.BytesIO(raw_bytes)).convert("RGB")
            except Exception as exc:
                raise HTTPException(
                    status_code=400, detail="INVALID_IMAGE"
                ) from exc

            w, h = pil_img.size
            longest = max(w, h)
            if longest > MAX_IMAGE_EDGE:
                scale = MAX_IMAGE_EDGE / longest
                pil_img = pil_img.resize(
                    (max(1, round(w * scale)), max(1, round(h * scale))),
                    resample=Image.LANCZOS,
                )
                w, h = pil_img.size

            t0 = time.perf_counter()
            auto_mask_u8, auto_low_res_logits, auto_bbox, auto_score = (
                self._run_salient_auto_mask(pil_img)
            )

            rgb_np = np.asarray(pil_img, dtype=np.uint8)
            with torch.inference_mode():
                if self.device.type == "cuda":
                    with torch.autocast("cuda", dtype=torch.bfloat16):
                        self.sam_predictor.set_image(rgb_np)
                else:
                    self.sam_predictor.set_image(rgb_np)

            serialized_features = self._serialize_features(
                self.sam_predictor._features
            )
            encode_ms = round((time.perf_counter() - t0) * 1000)

            embedding_id = uuid.uuid4().hex
            entry: dict[str, Any] = {
                "created_at": time.time(),
                "orig_hw": (h, w),
                "features": serialized_features,
                "auto_mask_u8": auto_mask_u8,
                "auto_low_res_logits": auto_low_res_logits,
                "auto_bbox": auto_bbox,
                "auto_score": auto_score,
            }
            self._put_cache(embedding_id, entry)
            embedding_store[embedding_id] = entry

            if isinstance(restore_points, list) and len(restore_points) > 0:
                valid_points = [
                    {
                        "x": float(p["x"]),
                        "y": float(p["y"]),
                        "label": int(p["label"]),
                    }
                    for p in restore_points[:32]
                    if isinstance(p, dict)
                    and "x" in p
                    and "y" in p
                    and "label" in p
                ]
                decoded = self._run_sam_decode(
                    entry,
                    valid_points,
                    prefer_whole_object=prefer_whole_object,
                    use_auto_mask_base=use_auto_mask_base,
                )
                return {
                    "embeddingId": embedding_id,
                    "encodeMs": encode_ms,
                    **decoded,
                }

            if not use_auto_mask_base:
                empty_mask = np.zeros((h, w), dtype=np.uint8)
                return {
                    "embeddingId": embedding_id,
                    "width": w,
                    "height": h,
                    "maskPngBase64": _encode_mask_png_base64(empty_mask),
                    "score": 0.0,
                    "bbox": None,
                    "encodeMs": encode_ms,
                    "decodeMs": 0,
                    "usedAutoMask": False,
                }

            return {
                "embeddingId": embedding_id,
                "width": w,
                "height": h,
                "maskPngBase64": _encode_mask_png_base64(auto_mask_u8),
                "score": max(0.0, min(1.0, auto_score)),
                "bbox": auto_bbox,
                "encodeMs": encode_ms,
                "decodeMs": 0,
                "usedAutoMask": True,
            }

        @api.post("/subject-mask/decode")
        def decode_subject_mask(
            payload: DecodeRequest,
            authorization: Optional[str] = Header(default=None),
        ) -> dict[str, Any]:
            _verify_bearer(authorization)

            entry = self._get_embedding(payload.embeddingId)
            if entry is None:
                raise HTTPException(status_code=404, detail="EMBEDDING_EXPIRED")

            points = [
                {"x": p.x, "y": p.y, "label": p.label} for p in payload.points
            ]
            decoded = self._run_sam_decode(
                entry,
                points,
                prefer_whole_object=payload.preferWholeObject,
                use_auto_mask_base=payload.useAutoMaskBase,
            )
            return {
                "embeddingId": payload.embeddingId,
                **decoded,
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

            dilate_px = 6
            feather_px = 8
            if options:
                try:
                    loaded = json.loads(options)
                    if isinstance(loaded, dict):
                        if "dilatePx" in loaded:
                            dilate_px = int(loaded["dilatePx"])
                        if "featherPx" in loaded:
                            feather_px = int(loaded["featherPx"])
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
            return self._run_lama_inpaint(
                pil_img,
                mask_u8,
                dilate_px=dilate_px,
                feather_px=feather_px,
            )

        return api
