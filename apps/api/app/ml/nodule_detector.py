"""MONAI 3D Lung Nodule Detector (RetinaNet, LUNA16) + Real Clinical Spatial Metrics.

Runs locally inside the workstation's 4 GB VRAM budget using sliding-window inference.
Computes exact 3D Euclidean distances to pleura, airway, and pulmonary artery plus
Hounsfield Unit (HU) attenuation profiles for every detected candidate and HiResCAM hotspot.
"""
from __future__ import annotations

from functools import lru_cache
import hashlib
import math
from pathlib import Path
import time
from typing import Any, Callable, Dict, List, Optional, Tuple
import urllib.request
import zipfile

import nibabel as nib
import numpy as np
from scipy.ndimage import distance_transform_edt
import torch
from monai.apps.detection.networks.retinanet_detector import RetinaNetDetector
from monai.apps.detection.networks.retinanet_network import (
    RetinaNet,
    resnet_fpn_feature_extractor,
)
from monai.apps.detection.utils.anchor_utils import AnchorGeneratorWithAnchorShape
from monai.data import MetaTensor
from monai.networks.nets.resnet import resnet50
from monai.transforms import ScaleIntensityRanged, Spacing

from app.ml.runtime import GPU_LOCK, ROOT
from app.ml.twin_details import LOBE_NAMES, classify_hu_profile
from app.services.ct_volume import CTVolume, to_nifti

BUNDLE_VERSION = "0.5.9"
BUNDLE_URL = f"https://github.com/Project-MONAI/model-zoo/releases/download/hosting_storage_v1/lung_nodule_ct_detection_v{BUNDLE_VERSION}.zip"
BUNDLE_DIR = ROOT / f"apps/api/.cache/models/lung_nodule_ct_detection_v{BUNDLE_VERSION}"
BUNDLE_ROOT = BUNDLE_DIR / "lung_nodule_ct_detection"
MODEL_PATH = BUNDLE_ROOT / "models" / "model.pt"

TARGET_SPACING_RAS = (0.703125, 0.703125, 1.25)
SIZE_DIVISIBLE = (16, 16, 8)
SAFE_PATCH_SIZE = (192, 192, 128)  # Safe on 4 GB VRAM (GTX 1650)


def _ensure_bundle(update: Callable[[str], None]) -> Path:
    if MODEL_PATH.exists() and MODEL_PATH.stat().st_size > 1_000_000:
        return MODEL_PATH
    BUNDLE_DIR.mkdir(parents=True, exist_ok=True)
    zip_path = BUNDLE_DIR.parent / f"lung_nodule_ct_detection_v{BUNDLE_VERSION}.zip"
    if not zip_path.exists() or zip_path.stat().st_size < 1_000_000:
        update(f"Descargando detector MONAI lung_nodule_ct_detection v{BUNDLE_VERSION}…")
        urllib.request.urlretrieve(BUNDLE_URL, zip_path)
    update("Extrayendo bundle MONAI lung_nodule_ct_detection…")
    with zipfile.ZipFile(zip_path, "r") as zf:
        zf.extractall(BUNDLE_DIR)
    if not MODEL_PATH.exists():
        raise FileNotFoundError(f"No se encontró {MODEL_PATH} tras extraer el bundle MONAI.")
    return MODEL_PATH


@lru_cache(maxsize=1)
def _load_detector() -> Tuple[RetinaNetDetector, str]:
    model_file = MODEL_PATH
    if not model_file.exists():
        raise FileNotFoundError(f"Falta {model_file}")
    backbone = resnet50(
        spatial_dims=3,
        n_input_channels=1,
        conv1_t_stride=[2, 2, 1],
        conv1_t_size=[7, 7, 7],
    )
    feature_extractor = resnet_fpn_feature_extractor(backbone, 3, False, [1, 2], None)
    network = RetinaNet(
        spatial_dims=3,
        num_classes=1,
        num_anchors=3,
        feature_extractor=feature_extractor,
        size_divisible=list(SIZE_DIVISIBLE),
        use_list_output=False,
    )
    state = torch.load(model_file, map_location="cpu", weights_only=True)
    network.load_state_dict(state.get("model", state) if isinstance(state, dict) else state, strict=True)
    network.eval()

    anchor_gen = AnchorGeneratorWithAnchorShape(
        feature_map_scales=[1, 2, 4],
        base_anchor_shapes=[[6, 8, 4], [8, 6, 5], [10, 10, 6]],
    )
    detector = RetinaNetDetector(
        network=network,
        anchor_generator=anchor_gen,
        debug=False,
        spatial_dims=3,
        num_classes=1,
        size_divisible=list(SIZE_DIVISIBLE),
    )
    detector.set_target_keys(box_key="box", label_key="label")
    detector.set_box_selector_parameters(
        score_thresh=0.10,
        topk_candidates_per_level=500,
        nms_thresh=0.22,
        detections_per_img=100,
    )
    detector.set_sliding_window_inferer(
        roi_size=list(SAFE_PATCH_SIZE),
        overlap=0.25,
        sw_batch_size=1,
        mode="constant",
        device="cpu",
    )
    detector.eval()
    sha256 = hashlib.sha256(model_file.read_bytes()).hexdigest()
    return detector, sha256


def _run_retinanet_safe(
    detector: RetinaNetDetector,
    input_tensor_cpu: torch.Tensor,
    device: torch.device,
) -> List[Dict[str, torch.Tensor]]:
    detector.network.to(device)
    detector.eval()
    detector.set_sliding_window_inferer(
        roi_size=list(SAFE_PATCH_SIZE),
        overlap=0.25,
        sw_batch_size=1,
        mode="constant",
        sw_device=device,
        device=torch.device("cpu"),
    )
    try:
        with torch.inference_mode():
            if device.type == "cuda":
                with torch.autocast(device_type="cuda", dtype=torch.float16):
                    return detector(input_tensor_cpu.to(dtype=torch.float32), use_inferer=True)
            return detector(input_tensor_cpu.to(dtype=torch.float32), use_inferer=True)
    finally:
        detector.network.to("cpu")
        if device.type == "cuda":
            torch.cuda.empty_cache()


def _lung_rads_size_ref(diameter_mm: float) -> str:
    if diameter_mm < 6.0:
        return "Cat 2 (<6 mm)"
    if diameter_mm < 8.0:
        return "Cat 3 (6–8 mm)"
    if diameter_mm < 15.0:
        return "Cat 4A (8–15 mm)"
    return "Cat 4B (≥15 mm)"


def detect_nodules_3d(
    volume: CTVolume,
    labels: np.ndarray,
    *,
    score_threshold: float = 0.35,
    max_detections: int = 8,
    update: Callable[[str], None] = lambda _: None,
) -> Tuple[List[Dict[str, Any]], Dict[str, Any]]:
    started = time.monotonic()
    meta: Dict[str, Any] = {
        "model": "MONAI RetinaNet 3D (lung_nodule_ct_detection)",
        "bundle_version": BUNDLE_VERSION,
        "status": "error",
        "score_threshold": score_threshold,
    }
    try:
        _ensure_bundle(update)
        detector, sha256 = _load_detector()
        meta["weights_sha256"] = sha256

        update("MONAI RetinaNet 3D: buscando candidatos nodulares…")
        lung_support = (labels >= 1) & (labels <= 5)
        if not lung_support.any():
            meta.update(status="ok", count=0, duration_seconds=round(time.monotonic() - started, 2))
            return [], meta

        # Crop to lung bounding box (+16 mm margin) to stay fast & well under 4 GB VRAM
        depth, rows, cols = volume.hu.shape
        sz, sy, sx = volume.spacing
        zz, yy, xx = np.nonzero(lung_support)
        mz = max(2, int(np.ceil(16.0 / max(sz, 1e-3))))
        my = max(4, int(np.ceil(16.0 / max(sy, 1e-3))))
        mx = max(4, int(np.ceil(16.0 / max(sx, 1e-3))))
        z0, z1 = max(0, int(zz.min()) - mz), min(depth, int(zz.max()) + mz + 1)
        y0, y1 = max(0, int(yy.min()) - my), min(rows, int(yy.max()) + my + 1)
        x0, x1 = max(0, int(xx.min()) - mx), min(cols, int(xx.max()) + mx + 1)

        crop_vol = CTVolume(
            hu=volume.hu[z0:z1, y0:y1, x0:x1],
            spacing=volume.spacing,
            origin_ras=(0.0, 0.0, 0.0),
        )
        crop_depth, crop_rows, crop_cols = crop_vol.hu.shape
        source_nii = to_nifti(crop_vol)
        ras_data = np.asarray(source_nii.dataobj, dtype=np.float32)
        ras_data = np.where(ras_data < -1500.0, -1000.0, ras_data)

        mt = MetaTensor(torch.from_numpy(ras_data[None]), affine=source_nii.affine)
        resampled = Spacing(pixdim=TARGET_SPACING_RAS, mode="bilinear")(mt)
        vol_norm = torch.clamp((resampled - (-1024.0)) / (300.0 - (-1024.0)), 0.0, 1.0)
        input_batch = vol_norm[None]  # (1, 1, X, Y, Z) stays on CPU!
        resampled_affine = np.asarray(resampled.affine, dtype=np.float64)
        inv_source_affine = np.linalg.inv(np.asarray(source_nii.affine, dtype=np.float64))

        device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
        with GPU_LOCK:
            try:
                outputs = _run_retinanet_safe(detector, input_batch, device)
            except RuntimeError as oom_err:
                if device.type == "cuda" and "out of memory" in str(oom_err).lower():
                    update("MONAI RetinaNet 3D: VRAM llena, reintentando en CPU…")
                    torch.cuda.empty_cache()
                    outputs = _run_retinanet_safe(detector, input_batch, torch.device("cpu"))
                else:
                    raise

        pred = outputs[0] if outputs else {}
        boxes = pred.get("box")
        scores = pred.get("label_scores")
        if boxes is None or scores is None or len(boxes) == 0:
            meta.update(status="ok", count=0, duration_seconds=round(time.monotonic() - started, 2))
            return [], meta

        boxes_np = boxes.detach().cpu().numpy().astype(np.float64)
        scores_np = scores.detach().cpu().numpy().astype(np.float64)
        order = np.argsort(-scores_np)

        detections: List[Dict[str, Any]] = []
        for idx in order:
            conf = float(scores_np[idx])
            if conf < score_threshold:
                continue
            bx0, by0, bz0, bx1, by1, bz1 = boxes_np[idx][:6]
            c_res = np.array([(bx0 + bx1) * 0.5, (by0 + by1) * 0.5, (bz0 + bz1) * 0.5, 1.0])
            c_world = resampled_affine @ c_res
            c_src = inv_source_affine @ c_world

            # Convert cropped RAS [i, j, k] -> full render [z, y, x]
            vx = int(np.clip(round(x0 + (crop_cols - 1 - c_src[0])), 0, cols - 1))
            vy = int(np.clip(round(y0 + (crop_rows - 1 - c_src[1])), 0, rows - 1))
            vz = int(np.clip(round(z0 + c_src[2]), 0, depth - 1))

            if not lung_support[vz, vy, vx]:
                continue

            dx_mm = abs(bx1 - bx0) * TARGET_SPACING_RAS[0]
            dy_mm = abs(by1 - by0) * TARGET_SPACING_RAS[1]
            dz_mm = abs(bz1 - bz0) * TARGET_SPACING_RAS[2]
            diameter_mm = float((dx_mm * dy_mm * dz_mm) ** (1.0 / 3.0))
            if diameter_mm < 2.5 or diameter_mm > 80.0:
                continue
            volume_mm3 = float((math.pi / 6.0) * (diameter_mm ** 3))

            detections.append({
                "confidence": round(conf, 4),
                "source_voxel": [vx, vy, vz],
                "position_mm": [round(vx * sx, 2), round(vy * sy, 2), round(vz * sz, 2)],
                "dimensions_mm": [round(dx_mm, 2), round(dy_mm, 2), round(dz_mm, 2)],
                "diameter_mm": round(diameter_mm, 2),
                "volume_mm3": round(volume_mm3, 1),
            })
            if len(detections) >= max_detections:
                break

        meta.update(
            status="ok",
            count=len(detections),
            duration_seconds=round(time.monotonic() - started, 2),
        )
        return detections, meta
    except Exception as exc:
        meta.update(
            status="unavailable",
            error=str(exc),
            warning=f"Detector 3D MONAI no disponible en esta corrida ({type(exc).__name__}); se mantienen métricas anatómicas y HiResCAM.",
            duration_seconds=round(time.monotonic() - started, 2),
        )
        return [], meta


def _region_hu_profile(
    hu: np.ndarray,
    voxel_xyz: List[int],
    radius_mm: float,
    spacing_zyx: Tuple[float, float, float],
) -> Dict[str, Any]:
    depth, rows, cols = hu.shape
    sz, sy, sx = spacing_zyx
    vx, vy, vz = voxel_xyz
    rz = max(1, int(np.ceil(radius_mm / max(sz, 1e-3))))
    ry = max(1, int(np.ceil(radius_mm / max(sy, 1e-3))))
    rx = max(1, int(np.ceil(radius_mm / max(sx, 1e-3))))
    z0, z1 = max(0, vz - rz), min(depth, vz + rz + 1)
    y0, y1 = max(0, vy - ry), min(rows, vy + ry + 1)
    x0, x1 = max(0, vx - rx), min(cols, vx + rx + 1)
    zz, yy, xx = np.ogrid[z0:z1, y0:y1, x0:x1]
    sphere = ((zz - vz) * sz) ** 2 + ((yy - vy) * sy) ** 2 + ((xx - vx) * sx) ** 2 <= radius_mm ** 2
    patch = np.asarray(hu[z0:z1, y0:y1, x0:x1], dtype=np.float32)
    return classify_hu_profile(patch[sphere])


def _extract_top_hotspots(
    heat: Optional[np.ndarray],
    lung_support: np.ndarray,
    spacing_zyx: Tuple[float, float, float],
    *,
    max_spots: int = 3,
    min_intensity: float = 0.40,
    min_sep_mm: float = 20.0,
) -> List[Dict[str, Any]]:
    if heat is None:
        return []
    masked = np.where(lung_support, heat, 0.0).astype(np.float32)
    if float(masked.max()) <= 0:
        return []
    sz, sy, sx = spacing_zyx
    candidates: List[Dict[str, Any]] = []
    work = masked.copy()
    depth, rows, cols = work.shape
    rz = max(1, int(np.ceil(min_sep_mm / max(sz, 1e-3))))
    ry = max(1, int(np.ceil(min_sep_mm / max(sy, 1e-3))))
    rx = max(1, int(np.ceil(min_sep_mm / max(sx, 1e-3))))

    for rank in range(1, max_spots + 1):
        flat_idx = int(np.argmax(work))
        val = float(work.flat[flat_idx])
        if val < min_intensity:
            break
        vz, vy, vx = [int(v) for v in np.unravel_index(flat_idx, work.shape)]
        candidates.append({
            "rank": rank,
            "intensity": round(val, 4),
            "source_voxel": [vx, vy, vz],
            "position_mm": [round(vx * sx, 2), round(vy * sy, 2), round(vz * sz, 2)],
        })
        # Suppress spherical neighborhood so spots are genuinely separated
        z0, z1 = max(0, vz - rz), min(depth, vz + rz + 1)
        y0, y1 = max(0, vy - ry), min(rows, vy + ry + 1)
        x0, x1 = max(0, vx - rx), min(cols, vx + rx + 1)
        zz, yy, xx = np.ogrid[z0:z1, y0:y1, x0:x1]
        sphere = ((zz - vz) * sz) ** 2 + ((yy - vy) * sy) ** 2 + ((xx - vx) * sx) ** 2 <= min_sep_mm ** 2
        region = work[z0:z1, y0:y1, x0:x1]
        region[sphere] = 0.0
    return candidates


def compute_clinical_analytics(
    volume: CTVolume,
    labels: np.ndarray,
    native_heat: Optional[np.ndarray],
    raw_detections: List[Dict[str, Any]],
    *,
    structures: List[Tuple[int, str, str, str]],
) -> Dict[str, Any]:
    spacing = volume.spacing
    voxel_ml = float(np.prod(spacing) / 1000.0)
    lung_support = (labels >= 1) & (labels <= 5)

    # Exact 3D Euclidean distance transforms in mm
    pleura_edt = distance_transform_edt(lung_support, sampling=spacing) if lung_support.any() else None
    airway_mask = labels == 6
    airway_edt = distance_transform_edt(~airway_mask, sampling=spacing) if airway_mask.any() else None
    artery_mask = labels == 7
    artery_edt = distance_transform_edt(~artery_mask, sampling=spacing) if artery_mask.any() else None

    def distances_at(vx: int, vy: int, vz: int) -> Dict[str, Optional[float]]:
        return {
            "pleura_mm": round(float(pleura_edt[vz, vy, vx]), 1) if pleura_edt is not None else None,
            "airway_mm": round(float(airway_edt[vz, vy, vx]), 1) if airway_edt is not None else None,
            "artery_mm": round(float(artery_edt[vz, vy, vx]), 1) if artery_edt is not None else None,
        }

    nodule_detections: List[Dict[str, Any]] = []
    for i, det in enumerate(raw_detections, start=1):
        vx, vy, vz = det["source_voxel"]
        lobe_id = int(labels[vz, vy, vx])
        radius_mm = max(3.5, det["diameter_mm"] * 0.5)
        nodule_detections.append({
            "id": f"N{i}",
            **det,
            "lobe_id": lobe_id,
            "lobe_name": LOBE_NAMES.get(lobe_id, f"Estructura {lobe_id}"),
            "lung_rads_size_ref": _lung_rads_size_ref(det["diameter_mm"]),
            "distances_mm": distances_at(vx, vy, vz),
            "hu_profile": _region_hu_profile(volume.hu, [vx, vy, vz], radius_mm, spacing),
        })

    raw_hotspots = _extract_top_hotspots(native_heat, lung_support, spacing)
    hotspots: List[Dict[str, Any]] = []
    for hs in raw_hotspots:
        vx, vy, vz = hs["source_voxel"]
        lobe_id = int(labels[vz, vy, vx])
        hotspots.append({
            "id": f"H{hs['rank']}",
            **hs,
            "lobe_id": lobe_id,
            "lobe_name": LOBE_NAMES.get(lobe_id, f"Estructura {lobe_id}"),
            "distances_mm": distances_at(vx, vy, vz),
            "hu_profile": _region_hu_profile(volume.hu, [vx, vy, vz], 6.0, spacing),
        })

    total_ml = float(lung_support.sum() * voxel_ml)
    right_ml = float(((labels >= 1) & (labels <= 3)).sum() * voxel_ml)
    left_ml = float(((labels == 4) | (labels == 5)).sum() * voxel_ml)
    lobe_rows = []
    for value, sid, title, color in structures:
        if 1 <= value <= 5:
            v_ml = float((labels == value).sum() * voxel_ml)
            pct = (v_ml / total_ml * 100.0) if total_ml > 0 else 0.0
            lobe_rows.append({
                "label": value,
                "id": sid,
                "name": title,
                "color": color,
                "volume_ml": round(v_ml, 1),
                "percent": round(pct, 1),
            })

    lung_summary = {
        "total_volume_ml": round(total_ml, 1),
        "right_lung_ml": round(right_ml, 1),
        "left_lung_ml": round(left_ml, 1),
        "lobes": lobe_rows,
    }

    return {
        "nodule_detections": nodule_detections,
        "hotspots": hotspots,
        "lung_summary": lung_summary,
    }
