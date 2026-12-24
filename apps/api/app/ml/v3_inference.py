"""Local volumetric 2.5D + Optical Flow (v3-B) inference engine for OncoScan 3D Twin.

Follows the exact preprocessing, 5-channel tensor contract, and ConvNeXt-Tiny 2.5D
architecture from docs/modelo-v3-convnext-perikan/kaggle_train_v3_3semillas.py.
Zero patient leakage and zero radiologist variables at inference time.
"""
from __future__ import annotations

from functools import lru_cache
import hashlib
from pathlib import Path
from typing import Callable

import cv2
import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F
import torchvision.models as models

from app.ml.runtime import GPU_LOCK, ROOT

WEIGHTS_V3_DIR = ROOT / "docs/modelo-v3-convnext-perikan/weights"
V3B_SEEDS = (
    ("seed42", "v3b_convnext25d_flow_seed42.pth"),
    ("seed123", "v3b_convnext25d_flow_seed123.pth"),
    ("seed2024", "v3b_convnext25d_flow_seed2024.pth"),
)

IMSIZE = 128
IMAGENET_MEAN = np.array([0.485, 0.456, 0.406], dtype=np.float32)
IMAGENET_STD = np.array([0.229, 0.224, 0.225], dtype=np.float32)


class OncoScanConvNeXt25D(nn.Module):
    def __init__(self, in_channels: int = 5, dropout: float = 0.30):
        super().__init__()
        backbone = models.convnext_tiny(weights=None)
        if in_channels != 3:
            old_conv: nn.Conv2d = backbone.features[0][0]
            backbone.features[0][0] = nn.Conv2d(
                in_channels,
                old_conv.out_channels,
                kernel_size=old_conv.kernel_size,
                stride=old_conv.stride,
                padding=old_conv.padding,
                bias=(old_conv.bias is not None),
            )
        self.features = backbone.features
        self.avgpool = backbone.avgpool
        self.norm = backbone.classifier[0]
        self.flatten = backbone.classifier[1]
        self.embed_dim = 768
        self.drop = nn.Dropout(dropout)
        self.head = nn.Linear(self.embed_dim, 1)

    def extract_embedding(self, x: torch.Tensor) -> torch.Tensor:
        x = self.features(x)
        x = self.avgpool(x)
        x = self.norm(x)
        return self.flatten(x)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        return self.head(self.drop(self.extract_embedding(x)))


def _hu_to_uint8(slice_hu: np.ndarray) -> np.ndarray:
    return ((np.clip(slice_hu, -1350.0, 150.0) + 1350.0) / 1500.0 * 255.0).astype(np.uint8)


def _preprocess_slice_128(gray_u8: np.ndarray) -> tuple[np.ndarray, tuple[int, int, int, int]]:
    orig_h, orig_w = gray_u8.shape[:2]
    scale = min(IMSIZE / max(orig_w, 1), IMSIZE / max(orig_h, 1))
    new_w, new_h = max(1, int(round(orig_w * scale))), max(1, int(round(orig_h * scale)))
    resized = cv2.resize(gray_u8, (new_w, new_h), interpolation=cv2.INTER_CUBIC)
    canvas = np.zeros((IMSIZE, IMSIZE), dtype=np.uint8)
    pad_x, pad_y = (IMSIZE - new_w) // 2, (IMSIZE - new_h) // 2
    canvas[pad_y : pad_y + new_h, pad_x : pad_x + new_w] = resized
    denoised = cv2.GaussianBlur(canvas, (3, 3), 0)
    clahe_soft = cv2.createCLAHE(clipLimit=1.5, tileGridSize=(4, 4)).apply(denoised)
    blended = np.clip(0.88 * canvas.astype(np.float32) + 0.12 * clahe_soft.astype(np.float32), 0, 255).astype(np.uint8)
    return blended, (pad_x, pad_y, new_w, new_h)


def _farneback_mag_u8(a_u8: np.ndarray, b_u8: np.ndarray) -> np.ndarray:
    if np.array_equal(a_u8, b_u8):
        return np.zeros_like(a_u8, dtype=np.uint8)
    flow = cv2.calcOpticalFlowFarneback(
        a_u8,
        b_u8,
        None,
        pyr_scale=0.5,
        levels=2,
        winsize=9,
        iterations=2,
        poly_n=5,
        poly_sigma=1.1,
        flags=0,
    )
    mag = np.sqrt(flow[..., 0] ** 2 + flow[..., 1] ** 2)
    clipped = np.clip(mag / 4.0, 0.0, 1.0)
    return np.clip(clipped * 255.0, 0, 255).astype(np.uint8)


class V3VolumetricRuntime:
    def __init__(self):
        self.device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
        self.models: dict[str, OncoScanConvNeXt25D] = {}
        self.hashes: dict[str, str] = {}

    def _get_models(self, ensemble: bool) -> list[tuple[str, OncoScanConvNeXt25D]]:
        targets = V3B_SEEDS if ensemble else (V3B_SEEDS[0],)
        loaded: list[tuple[str, OncoScanConvNeXt25D]] = []
        for seed_name, filename in targets:
            if seed_name not in self.models:
                path = WEIGHTS_V3_DIR / filename
                if not path.exists():
                    raise RuntimeError(f"Faltan los pesos del Modelo v3-B: {path}")
                model = OncoScanConvNeXt25D(in_channels=5, dropout=0.30).eval()
                state = torch.load(path, map_location="cpu", weights_only=True)
                model.load_state_dict(state, strict=True)
                self.models[seed_name] = model
                self.hashes[filename] = hashlib.sha256(path.read_bytes()).hexdigest()
            loaded.append((seed_name, self.models[seed_name]))
        return loaded

    def _slice_tensor(self, prev_u8: np.ndarray, curr_u8: np.ndarray, next_u8: np.ndarray) -> torch.Tensor:
        flow_prev = _farneback_mag_u8(prev_u8, curr_u8).astype(np.float32) / 255.0
        flow_next = _farneback_mag_u8(curr_u8, next_u8).astype(np.float32) / 255.0
        slices_f = np.stack([prev_u8, curr_u8, next_u8], axis=0).astype(np.float32) / 255.0
        arr = np.concatenate([slices_f, np.stack([flow_prev, flow_next], axis=0)], axis=0)
        arr[:3] = (arr[:3] - IMAGENET_MEAN[:, None, None]) / IMAGENET_STD[:, None, None]
        arr[3:] = (arr[3:] - 0.5) / 0.25
        return torch.from_numpy(arr[None].astype(np.float32))

    def predict_volume_3d(
        self,
        hu_volume: np.ndarray,
        lung_mask: np.ndarray,
        *,
        ensemble: bool = False,
        update: Callable[[str], None] = lambda _msg: None,
    ) -> dict:
        depth, height, width = hu_volume.shape
        lung_slices = np.flatnonzero(np.any(lung_mask, axis=(1, 2)))
        if len(lung_slices) == 0:
            raise ValueError("No hay cortes con soporte pulmonar para inferencia v3.")

        update(f"Preprocesando {len(lung_slices)} cortes 2.5D y flujo óptico WISERLI")
        needed = sorted({max(0, min(depth - 1, int(z + dz))) for z in lung_slices for dz in (-1, 0, 1)})
        cache_128: dict[int, np.ndarray] = {}
        boxes_128: dict[int, tuple[int, int, int, int]] = {}
        for idx in needed:
            gray = _hu_to_uint8(hu_volume[idx])
            blended, box = _preprocess_slice_128(gray)
            cache_128[idx] = blended
            boxes_128[idx] = box

        active_models = self._get_models(ensemble=ensemble)
        native_heat = np.zeros((depth, height, width), dtype=np.float32)
        slice_scores: list[dict] = []
        native_shape: list[int] = [4, 4]

        with GPU_LOCK:
            try:
                for _, model in active_models:
                    model.to(self.device)
                for count, z in enumerate(lung_slices):
                    z_int = int(z)
                    if count % 10 == 0:
                        mode_txt = "Ensamble-3" if ensemble else "seed 42"
                        update(f"Modelo v3-B ({mode_txt}): corte {count + 1}/{len(lung_slices)}")

                    prev_idx = max(0, z_int - 1)
                    next_idx = min(depth - 1, z_int + 1)
                    x = self._slice_tensor(cache_128[prev_idx], cache_128[z_int], cache_128[next_idx]).to(self.device)

                    probs_seed: list[float] = []
                    cams_seed: list[np.ndarray] = []
                    for _, model in active_models:
                        captured = {}
                        hook = model.features[-1].register_forward_hook(
                            lambda _m, _i, output, holder=captured: holder.update(act=output)
                        )
                        try:
                            with torch.enable_grad():
                                x_grad = x.detach().requires_grad_(True)
                                logit = model(x_grad)
                                act = captured["act"]
                                native_shape = list(act.shape[-2:])
                                grad = torch.autograd.grad(logit.sum(), act)[0]
                                cam = torch.relu((act * grad).sum(dim=1, keepdim=True))
                                cam_up = F.interpolate(cam, size=(IMSIZE, IMSIZE), mode="bilinear", align_corners=False)
                                prob_val = float(torch.sigmoid(logit).detach().item())
                                cam_np = cam_up.squeeze().detach().cpu().numpy()
                                cam_max = float(cam_np.max())
                                if cam_max > 0:
                                    cam_np = cam_np / cam_max
                                probs_seed.append(prob_val)
                                cams_seed.append(cam_np)
                        finally:
                            hook.remove()

                    prob = float(np.mean(probs_seed))
                    cam_128 = np.mean(cams_seed, axis=0)
                    pad_x, pad_y, new_w, new_h = boxes_128[z_int]
                    cropped = cam_128[pad_y : pad_y + new_h, pad_x : pad_x + new_w]
                    full_cam = cv2.resize(cropped, (width, height), interpolation=cv2.INTER_LINEAR)
                    # Weight slice CAM by slice probability so suspicious slices stand out in 3D.
                    native_heat[z_int] = full_cam * prob * lung_mask[z_int].astype(np.float32)
                    slice_scores.append({"z": z_int, "prob": round(prob, 4)})
            finally:
                for _, model in active_models:
                    model.to("cpu")
                if self.device.type == "cuda":
                    torch.cuda.empty_cache()

        probs_arr = np.array([s["prob"] for s in slice_scores], dtype=np.float32)
        best_pos = int(np.argmax(probs_arr))
        peak_slice = int(slice_scores[best_pos]["z"])
        peak_score = float(probs_arr[best_pos])
        mean_score = float(np.mean(probs_arr))
        p95_score = float(np.percentile(probs_arr, 95))

        used_hashes = {
            fname: self.hashes[fname]
            for _, fname in (V3B_SEEDS if ensemble else (V3B_SEEDS[0],))
            if fname in self.hashes
        }

        if peak_score >= 0.55:
            risk_level = "ALTO"
        elif peak_score >= 0.35:
            risk_level = "MEDIO"
        else:
            risk_level = "BAJO"

        modelo_version = (
            "v3-B ConvNeXt-2.5D + Optical Flow (Ensamble-3)"
            if ensemble
            else "v3-B ConvNeXt-2.5D + Optical Flow (seed 42)"
        )

        return {
            "native_heat": native_heat,
            "prediction": {
                "score": round(peak_score, 4),
                "nivel_riesgo": risk_level,
                "modelo_version": modelo_version,
                "source_slice_index": peak_slice,
                "source_slice_count": depth,
                "clinical_features": "zero_radiologist_vars",
                "mean_lung_score": round(mean_score, 4),
                "p95_lung_score": round(p95_score, 4),
                "high_risk_slice_count": int(np.sum(probs_arr >= 0.55)),
                "evaluated_lung_slices": len(slice_scores),
                "slice_scores": slice_scores,
            },
            "attribution": {
                "method": "HiResCAM x prob_v3b",
                "scope": "ConvNeXt-Tiny 2.5D + Farneback flow across all lung-supported axial slices",
                "normalization": "global maximum inside lung support",
                "is_tumor_segmentation": False,
                "weights_sha256": used_hashes,
                "native_layer_shapes": [native_shape],
                "threshold": 0.6,
                "positive_activation": bool(native_heat.max() > 0),
            },
        }


@lru_cache(maxsize=1)
def v3_runtime() -> V3VolumetricRuntime:
    return V3VolumetricRuntime()
