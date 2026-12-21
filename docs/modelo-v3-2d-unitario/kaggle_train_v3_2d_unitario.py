"""
OncoScan Modelo v3-2D Unitario — ConvNeXt-Tiny 2D Puro + PeriKAN-2D (3 Semillas)
================================================================================
Diseñado para inferencia unitaria en producción (1 imagen PNG o 1 corte DICOM 2D,
128x128, sin cortes vecinos z-1/z+1, sin atajo de borde, 0 variables del radiólogo,
0% fuga de pacientes).

Protocolo en Kaggle GPU (Tesla T4 / P100):
  1. Cohorte limpia LIDC-IDRI (mismos 653 val / 708 test que v2 limpia y v3 2.5D;
     train = resto de pacientes LIDC sin intersección alguna con val/test).
  2. Backbones ConvNeXt-Tiny 2D puro (3 canales replicados [z, z, z], 128x128,
     ImageNet norm, AMP + CosineAnnealingLR + BCEWithLogitsLoss balanceada) en
     semillas [42, 123, 2024].
  3. Cabeza interpretable PeriKAN-2D por semilla (logit visual 2D + proyección Ridge
     de las 13 variables radiómicas perinodulares 2D calculadas en tiempo de inferencia).
  4. Calibración Platt y umbrales (Youden, Spec85, Sens90) ajustados en val.
  5. Auditoría por semilla, Media ± DE, Ensamble de 3 semillas, auditoría
     Interior vs Borde en test (708), Predicción Conformal (80/85/90/95%) y
     validación externa Zero-Shot en IQ-OTH/NCCD (si está disponible en /kaggle/input).
  6. Empaquetado en dos ZIPs:
       - /kaggle/working/entrega_v3_2d_csvs_y_manifiesto.zip
       - /kaggle/working/entrega_v3_2d_pesos_pth.zip
"""

from __future__ import annotations

import hashlib
import json
import os
import random
import re
import time
import warnings
import zipfile
from concurrent.futures import ThreadPoolExecutor
from typing import Any, Dict, List, Optional, Tuple

import cv2
import numpy as np
import pandas as pd
import torch
import torch.nn as nn
import torch.optim as optim
import torchvision.models as models
from PIL import Image
from sklearn.linear_model import LogisticRegression, Ridge
from sklearn.metrics import (
    average_precision_score,
    brier_score_loss,
    confusion_matrix,
    log_loss,
    roc_auc_score,
)
from torch.utils.data import DataLoader, Dataset

warnings.filterwarnings("ignore")

SEEDS = [42, 123, 2024]
BOOT_SEED = 42
IMSIZE = 128
EPS = 1e-6

IMAGENET_MEAN = np.array([0.485, 0.456, 0.406], dtype=np.float32)
IMAGENET_STD = np.array([0.229, 0.224, 0.225], dtype=np.float32)

PERI_FEATURE_NAMES = [
    "core_mean",
    "core_std",
    "core_p90",
    "core_p10",
    "ring_mean",
    "ring_std",
    "ring_p90",
    "contrast_core_ring",
    "ratio_core_ring",
    "sobel_core_mean",
    "sobel_core_p90",
    "sobel_ring_mean",
    "sobel_ring_p90",
]


def set_all_seeds(seed: int) -> None:
    random.seed(seed)
    np.random.seed(seed)
    torch.manual_seed(seed)
    if torch.cuda.is_available():
        torch.cuda.manual_seed_all(seed)


def file_sha256(path: str) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def discover_kaggle_inputs_v3_2d(base_dir: str = "/kaggle/input") -> Dict[str, Optional[str]]:
    found: Dict[str, Optional[str]] = {
        "lidc_slices_dir": None,
        "split_csv": None,
        "iq_dir": None,
    }
    for root, dirs, files in os.walk(base_dir):
        rel = os.path.relpath(root, base_dir)
        depth = 0 if rel == "." else len(rel.split(os.sep))
        low_dirs = [d.lower() for d in dirs]
        if any("normal" in ld for ld in low_dirs) and any("malignant" in ld for ld in low_dirs):
            if found["iq_dir"] is None:
                found["iq_dir"] = root
            dirs.clear()
            continue
        if "LIDC-IDRI-slices" in dirs:
            if found["lidc_slices_dir"] is None:
                found["lidc_slices_dir"] = os.path.join(root, "LIDC-IDRI-slices")
            dirs.remove("LIDC-IDRI-slices")
        if os.path.basename(root) == "LIDC-IDRI-slices":
            if found["lidc_slices_dir"] is None:
                found["lidc_slices_dir"] = root
            dirs.clear()
            continue
        if depth >= 5:
            dirs.clear()
        else:
            dirs[:] = [d for d in dirs if not re.match(r"^LIDC-IDRI-\d+", d)]

        for fname in files:
            if fname.lower() == "split_assignment.csv":
                found["split_csv"] = os.path.join(root, fname)

    missing = [k for k in ("lidc_slices_dir", "split_csv") if found[k] is None]
    if missing:
        raise FileNotFoundError(f"Faltan artefactos obligatorios en {base_dir}: {missing}")
    return found


def _slice_num_key(fname: str) -> Tuple[int, str]:
    nums = re.findall(r"\d+", fname)
    return (int(nums[-1]) if nums else 0, fname)


def _scan_one_patient_2d(args: Tuple[str, str]) -> List[Dict[str, Any]]:
    lidc_dir, pid = args
    pac_dir = os.path.join(lidc_dir, pid)
    if not os.path.isdir(pac_dir):
        return []
    rows: List[Dict[str, Any]] = []
    for nod_dir in sorted(os.listdir(pac_dir)):
        nod_path = os.path.join(pac_dir, nod_dir)
        img_dir = os.path.join(nod_path, "images")
        if not os.path.isdir(img_dir):
            continue
        raw_files = [f for f in os.listdir(img_dir) if f.lower().endswith((".png", ".jpg", ".jpeg"))]
        if not raw_files:
            continue
        slices_num = sorted(raw_files, key=_slice_num_key)
        L = len(slices_num)
        mask_dirs = [os.path.join(nod_path, f"mask-{m}") for m in range(4)]

        for s_idx, fname in enumerate(slices_num):
            m_vals = []
            valid_masks = 0
            for md in mask_dirs:
                mp = os.path.join(md, fname)
                if os.path.exists(mp):
                    valid_masks += 1
                    st = os.stat(mp).st_size
                    if st > 120:
                        m_vals.append(1)
                    else:
                        with Image.open(mp) as m_img:
                            arr = np.array(m_img.convert("L"))
                        m_vals.append(1 if np.any(arr > 0) else 0)
                else:
                    m_vals.append(-1)
            votos_pos = sum(1 for v in m_vals if v == 1)
            votos_neg = sum(1 for v in m_vals if v == 0)
            rows.append({
                "patient_id": pid,
                "nodule_id": nod_dir,
                "corte": fname,
                "slice_id": f"{pid}_{nod_dir}_{os.path.splitext(fname)[0]}",
                "img_path": os.path.join(img_dir, fname),
                "n_slices_nodulo": L,
                "slice_idx_num": s_idx,
                "valid_masks": valid_masks,
                "votos_pos": votos_pos,
                "votos_neg": votos_neg,
            })
    return rows


# ── PREPROCESAMIENTO 128x128 PURO 2D + RADIOMICA PERINODULAR 2D ────────────────
def _preprocess_slice_128(img_path: str) -> Tuple[str, np.ndarray]:
    with Image.open(img_path) as pil_im:
        img_np = np.array(pil_im.convert("L"), dtype=np.uint8)
    orig_h, orig_w = img_np.shape[:2]
    scale = min(IMSIZE / max(orig_w, 1), IMSIZE / max(orig_h, 1))
    new_w, new_h = max(1, int(round(orig_w * scale))), max(1, int(round(orig_h * scale)))
    resized = cv2.resize(img_np, (new_w, new_h), interpolation=cv2.INTER_CUBIC)
    canvas = np.zeros((IMSIZE, IMSIZE), dtype=np.uint8)
    pad_x, pad_y = (IMSIZE - new_w) // 2, (IMSIZE - new_h) // 2
    canvas[pad_y : pad_y + new_h, pad_x : pad_x + new_w] = resized
    denoised = cv2.GaussianBlur(canvas, (3, 3), 0)
    clahe_soft = cv2.createCLAHE(clipLimit=1.5, tileGridSize=(4, 4)).apply(denoised)
    blended = np.clip(0.88 * canvas.astype(np.float32) + 0.12 * clahe_soft.astype(np.float32), 0, 255).astype(np.uint8)
    return img_path, blended


def _make_perinodular_masks(size: int = IMSIZE) -> Tuple[np.ndarray, np.ndarray]:
    yy, xx = np.ogrid[:size, :size]
    cy, cx = (size - 1) / 2.0, (size - 1) / 2.0
    dist = np.sqrt((yy - cy) ** 2 + (xx - cx) ** 2)
    core_mask = dist <= (0.25 * size)
    ring_mask = (dist > (0.25 * size)) & (dist <= (0.50 * size))
    return core_mask, ring_mask


CORE_MASK, RING_MASK = _make_perinodular_masks(IMSIZE)


def _compute_2d_perinodular_radiomics(img_u8: np.ndarray) -> np.ndarray:
    curr_f = img_u8.astype(np.float32) / 255.0
    gx = cv2.Sobel(curr_f, cv2.CV_32F, 1, 0, ksize=3)
    gy = cv2.Sobel(curr_f, cv2.CV_32F, 0, 1, ksize=3)
    grad = np.sqrt(gx ** 2 + gy ** 2)

    core_vals = curr_f[CORE_MASK]
    ring_vals = curr_f[RING_MASK]
    grad_core = grad[CORE_MASK]
    grad_ring = grad[RING_MASK]

    core_mean = float(np.mean(core_vals))
    ring_mean = float(np.mean(ring_vals))
    return np.array([
        core_mean,
        float(np.std(core_vals)),
        float(np.percentile(core_vals, 90)),
        float(np.percentile(core_vals, 10)),
        ring_mean,
        float(np.std(ring_vals)),
        float(np.percentile(ring_vals, 90)),
        core_mean - ring_mean,
        core_mean / (ring_mean + 1e-3),
        float(np.mean(grad_core)),
        float(np.percentile(grad_core, 90)),
        float(np.mean(grad_ring)),
        float(np.percentile(grad_ring, 90)),
    ], dtype=np.float32)


class Dataset2D(Dataset):
    def __init__(
        self,
        records: List[Dict[str, Any]],
        cache_128: Dict[str, np.ndarray],
        augment: bool = False,
    ):
        self.records = records
        self.cache_128 = cache_128
        self.augment = augment

    def __len__(self) -> int:
        return len(self.records)

    def __getitem__(self, idx: int):
        r = self.records[idx]
        z = self.cache_128[r["img_path"]].astype(np.float32) / 255.0

        if self.augment:
            if random.random() < 0.5:
                z = z[:, ::-1].copy()
            if random.random() < 0.5:
                z = z[::-1, :].copy()
            if random.random() < 0.7:
                angle = random.uniform(-15.0, 15.0)
                M = cv2.getRotationMatrix2D((IMSIZE / 2.0, IMSIZE / 2.0), angle, 1.0)
                z = cv2.warpAffine(
                    z, M, (IMSIZE, IMSIZE),
                    flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT, borderValue=0.0,
                )
            if random.random() < 0.7:
                alpha = random.uniform(0.90, 1.10)
                beta = random.uniform(-0.05, 0.05)
                z = np.clip(z * alpha + beta, 0.0, 1.0)

        arr = np.stack([z, z, z], axis=0)
        arr = (arr - IMAGENET_MEAN[:, None, None]) / IMAGENET_STD[:, None, None]
        lbl = float(r.get("etiqueta", 0))
        return torch.from_numpy(arr.astype(np.float32)), torch.tensor(lbl, dtype=torch.float32)


# ── MODELOS CONVNEXT-TINY 2D Y PERIKAN-2D ────────────────────────────────────
class OncoScanConvNeXt2D(nn.Module):
    def __init__(self, pretrained: bool = True, dropout: float = 0.30):
        super().__init__()
        weights = models.ConvNeXt_Tiny_Weights.IMAGENET1K_V1 if pretrained else None
        backbone = models.convnext_tiny(weights=weights)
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
        emb = self.extract_embedding(x)
        return self.head(self.drop(emb))


class AdditiveRBFKANHead2D(nn.Module):
    """Cabeza aditiva interpretable PeriKAN-2D de 2 ramas:
    f(x_vis, x_peri) = b + g1(x_vis) + g2(x_peri)
    """

    def __init__(self, n_branches: int = 2, n_centers: int = 9, grid_range: Tuple[float, float] = (-3.0, 3.0)):
        super().__init__()
        centers = torch.linspace(grid_range[0], grid_range[1], n_centers)
        sigma = float((grid_range[1] - grid_range[0]) / max(n_centers - 1, 1))
        self.register_buffer("centers", centers)
        self.sigma = sigma
        self.n_branches = n_branches
        self.linear_w = nn.Parameter(torch.tensor([1.0, 0.25][:n_branches], dtype=torch.float32))
        self.rbf_w = nn.Parameter(torch.zeros(n_branches, n_centers, dtype=torch.float32))
        self.bias = nn.Parameter(torch.zeros(1, dtype=torch.float32))

    def branch_eval(self, j: int, x_j: torch.Tensor) -> torch.Tensor:
        diff = (x_j.unsqueeze(-1) - self.centers.view(1, -1)) / self.sigma
        basis = torch.exp(-(diff ** 2))
        return self.linear_w[j] * x_j + torch.sum(basis * self.rbf_w[j].view(1, -1), dim=-1)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        out = self.bias.expand(x.shape[0])
        for j in range(self.n_branches):
            out = out + self.branch_eval(j, x[:, j])
        return out.unsqueeze(-1)


# ── METRICAS, CALIBRACION, UMBRALES, CONFORMAL Y BOOTSTRAP ───────────────────
def clip_probs(p: np.ndarray) -> np.ndarray:
    return np.clip(np.asarray(p, dtype=np.float64), EPS, 1.0 - EPS)


def compute_ece(y_true: np.ndarray, y_prob: np.ndarray, n_bins: int = 10) -> float:
    y_true = np.asarray(y_true, dtype=np.float64)
    y_prob = clip_probs(y_prob)
    edges = np.linspace(0.0, 1.0, n_bins + 1)
    ece = 0.0
    for i in range(n_bins):
        lo, hi = edges[i], edges[i + 1]
        mask = (y_prob >= lo) & (y_prob <= hi if i == n_bins - 1 else y_prob < hi)
        if np.any(mask):
            ece += (np.sum(mask) / len(y_true)) * abs(float(np.mean(y_true[mask])) - float(np.mean(y_prob[mask])))
    return float(ece)


def calc_metrics(y_true: np.ndarray, y_prob: np.ndarray, threshold: float = 0.50) -> Dict[str, float]:
    y_true = np.asarray(y_true, dtype=int)
    y_prob = clip_probs(y_prob)
    y_pred = (y_prob >= threshold).astype(int)
    tn, fp, fn, tp = confusion_matrix(y_true, y_pred, labels=[0, 1]).ravel()
    has_both = len(np.unique(y_true)) == 2
    return {
        "auc_roc": float(roc_auc_score(y_true, y_prob)) if has_both else float("nan"),
        "auprc": float(average_precision_score(y_true, y_prob)) if has_both else float("nan"),
        "sensitivity": float(tp / (tp + fn)) if (tp + fn) > 0 else float("nan"),
        "specificity": float(tn / (tn + fp)) if (tn + fp) > 0 else float("nan"),
        "f1": float((2 * tp) / (2 * tp + fp + fn)) if (2 * tp + fp + fn) > 0 else 0.0,
        "brier": float(brier_score_loss(y_true, y_prob)),
        "nll": float(log_loss(y_true, y_prob, labels=[0, 1])),
        "ece_10": compute_ece(y_true, y_prob),
        "tn": int(tn),
        "fp": int(fp),
        "fn": int(fn),
        "tp": int(tp),
    }


def patient_bootstrap_ci(
    patient_ids: np.ndarray,
    y_true: np.ndarray,
    y_prob: np.ndarray,
    threshold: float,
    n_boot: int = 2000,
    seed: int = BOOT_SEED,
) -> Dict[str, Any]:
    rng = np.random.default_rng(seed)
    df_tmp = pd.DataFrame({"pid": patient_ids, "y": y_true, "p": clip_probs(y_prob)})
    pts = df_tmp["pid"].unique()
    y_map = {pid: g["y"].to_numpy() for pid, g in df_tmp.groupby("pid", sort=False)}
    p_map = {pid: g["p"].to_numpy() for pid, g in df_tmp.groupby("pid", sort=False)}
    pt_est = calc_metrics(y_true, y_prob, threshold=threshold)
    keys = ["auc_roc", "auprc", "sensitivity", "specificity", "f1", "brier", "ece_10"]
    boots = {k: [] for k in keys}
    for _ in range(n_boot):
        samp = rng.choice(pts, size=len(pts), replace=True)
        yb = np.concatenate([y_map[p] for p in samp])
        if len(np.unique(yb)) < 2:
            continue
        pb = np.concatenate([p_map[p] for p in samp])
        mb = calc_metrics(yb, pb, threshold=threshold)
        for k in keys:
            if np.isfinite(mb[k]):
                boots[k].append(mb[k])
    out: Dict[str, Any] = {}
    for k in keys:
        arr = np.asarray(boots[k])
        out[k] = {
            "point": round(pt_est[k], 6),
            "ci_low": round(float(np.percentile(arr, 2.5)), 6),
            "ci_high": round(float(np.percentile(arr, 97.5)), 6),
        }
    out["confusion"] = {"tn": pt_est["tn"], "fp": pt_est["fp"], "fn": pt_est["fn"], "tp": pt_est["tp"]}
    return out


def select_thresholds_on_val(y_val: np.ndarray, p_val: np.ndarray) -> Dict[str, float]:
    grid = np.round(np.arange(0.10, 0.91, 0.01), 2)
    best_youden, thr_youden = -1.0, 0.50
    best_spec85_f1, thr_spec85 = -1.0, 0.50
    best_sens90_f1, thr_sens90 = -1.0, 0.50

    for t in grid:
        m = calc_metrics(y_val, p_val, threshold=float(t))
        youden = m["sensitivity"] + m["specificity"] - 1.0
        if youden > best_youden:
            best_youden, thr_youden = youden, float(t)
        if m["specificity"] >= 0.85 and m["f1"] > best_spec85_f1:
            best_spec85_f1, thr_spec85 = m["f1"], float(t)
        if m["sensitivity"] >= 0.90 and m["f1"] > best_sens90_f1:
            best_sens90_f1, thr_sens90 = m["f1"], float(t)

    return {
        "youden": float(thr_youden),
        "spec85": float(thr_spec85 if best_spec85_f1 >= 0 else thr_youden),
        "sens90": float(thr_sens90 if best_sens90_f1 >= 0 else thr_youden),
    }


def fit_platt_logits(y_val: np.ndarray, logits_val: np.ndarray, logits_test: np.ndarray) -> Tuple[np.ndarray, np.ndarray, Dict[str, float]]:
    lr = LogisticRegression(C=1e6, solver="lbfgs", max_iter=1000).fit(logits_val.reshape(-1, 1), y_val)
    p_val = clip_probs(lr.predict_proba(logits_val.reshape(-1, 1))[:, 1])
    p_test = clip_probs(lr.predict_proba(logits_test.reshape(-1, 1))[:, 1])
    return p_val, p_test, {"coef": float(lr.coef_[0][0]), "intercept": float(lr.intercept_[0])}


def apply_platt_logits(logits: np.ndarray, pp: Dict[str, float]) -> np.ndarray:
    z = float(pp["coef"]) * np.asarray(logits, dtype=np.float64) + float(pp["intercept"])
    return clip_probs(1.0 / (1.0 + np.exp(-np.clip(z, -30.0, 30.0))))


def evaluate_conformal(
    y_val: np.ndarray,
    p_val: np.ndarray,
    group_val: np.ndarray,
    y_test: np.ndarray,
    p_test: np.ndarray,
    group_test: np.ndarray,
    targets: Tuple[float, ...] = (0.80, 0.85, 0.90, 0.95),
) -> pd.DataFrame:
    s_val = np.where(y_val == 1, 1.0 - p_val, p_val)
    edges = np.quantile(group_val, [0.0, 1 / 3, 2 / 3, 1.0])
    edges[0] -= 1e-6
    edges[-1] += 1e-6
    bin_val = np.digitize(group_val, edges[1:-1])
    bin_test = np.digitize(group_test, edges[1:-1])

    rows = []
    for target in targets:
        alpha = 1.0 - target
        q_level = min(1.0, np.ceil((len(s_val) + 1) * (1.0 - alpha)) / len(s_val))
        q_glob = float(np.quantile(s_val, q_level, method="higher"))

        q_strat = {}
        for b in range(3):
            sb = s_val[bin_val == b]
            if len(sb) >= 15:
                qb_lvl = min(1.0, np.ceil((len(sb) + 1) * (1.0 - alpha)) / len(sb))
                q_strat[b] = float(np.quantile(sb, qb_lvl, method="higher"))
            else:
                q_strat[b] = q_glob

        for mode_name in ("global", "estratificada_perinodular"):
            covered, ambiguous, empty = [], [], []
            for i in range(len(y_test)):
                q = q_glob if mode_name == "global" else q_strat[int(bin_test[i])]
                inc_1 = (1.0 - p_test[i]) <= q
                inc_0 = p_test[i] <= q
                sz = int(inc_0) + int(inc_1)
                cov = (inc_1 if y_test[i] == 1 else inc_0)
                covered.append(int(cov))
                empty.append(int(sz == 0))
                ambiguous.append(int(sz != 1))
            rows.append({
                "modo": mode_name,
                "objetivo": target,
                "cobertura_empirica_test": round(float(np.mean(covered)), 6),
                "derivacion_no_unitario_test": round(float(np.mean(ambiguous)), 6),
                "conjuntos_vacios_test": round(float(np.mean(empty)), 6),
                "q_global": round(q_glob, 6),
            })
    return pd.DataFrame(rows)


def _infer_logits_and_embs(model: OncoScanConvNeXt2D, loader: DataLoader, device: torch.device) -> Tuple[np.ndarray, np.ndarray]:
    model.eval()
    ls, embs = [], []
    with torch.no_grad():
        for xb, _ in loader:
            xb = xb.to(device, non_blocking=True)
            emb = model.extract_embedding(xb)
            lg = model.head(emb).squeeze(1)
            emb_f = model.extract_embedding(torch.flip(xb, dims=[3]))
            lg_f = model.head(emb_f).squeeze(1)
            ls.extend((0.65 * lg + 0.35 * lg_f).float().cpu().numpy())
            embs.append(emb.float().cpu().numpy())
    return np.asarray(ls, dtype=np.float64), np.vstack(embs)


# ── ENTRENAMIENTO CONVNEXT 2D Y PERIKAN 2D ───────────────────────────────────
def train_convnext_2d(
    tag: str,
    train_records: List[Dict[str, Any]],
    val_records: List[Dict[str, Any]],
    test_records: List[Dict[str, Any]],
    cache_128: Dict[str, np.ndarray],
    save_path: str,
    device: torch.device,
    epochs: int = 20,
    patience: int = 6,
    batch_size: int = 64,
    lr: float = 1e-4,
    seed: int = 42,
) -> Dict[str, Any]:
    set_all_seeds(seed)
    ds_tr = Dataset2D(train_records, cache_128, augment=True)
    ds_vl = Dataset2D(val_records, cache_128, augment=False)
    ds_te = Dataset2D(test_records, cache_128, augment=False)

    g_dl = torch.Generator().manual_seed(seed)
    dl_tr = DataLoader(ds_tr, batch_size=batch_size, shuffle=True, num_workers=2, pin_memory=True, generator=g_dl)
    dl_vl = DataLoader(ds_vl, batch_size=batch_size * 2, shuffle=False, num_workers=2, pin_memory=True)
    dl_te = DataLoader(ds_te, batch_size=batch_size * 2, shuffle=False, num_workers=2, pin_memory=True)

    y_tr = np.array([r["etiqueta"] for r in train_records], dtype=int)
    n_pos = int((y_tr == 1).sum())
    n_neg = int((y_tr == 0).sum())
    pos_weight = torch.tensor([n_neg / max(n_pos, 1)], dtype=torch.float32, device=device)
    print(f"[{tag}] Train={len(train_records)} (pos={n_pos}, neg={n_neg}, pos_weight={float(pos_weight):.3f}) | 2D puro (3ch)", flush=True)

    model = OncoScanConvNeXt2D(pretrained=True, dropout=0.30).to(device)
    criterion = nn.BCEWithLogitsLoss(pos_weight=pos_weight)
    optimizer = optim.AdamW(model.parameters(), lr=lr, weight_decay=1e-2)
    scheduler = optim.lr_scheduler.CosineAnnealingLR(optimizer, T_max=epochs, eta_min=1e-6)
    scaler = torch.amp.GradScaler("cuda", enabled=(device.type == "cuda"))

    best_val_auc = -1.0
    best_epoch = 0
    wait = 0
    history = []

    for ep in range(1, epochs + 1):
        t0 = time.time()
        model.train()
        tr_loss = 0.0
        for xb, yb in dl_tr:
            xb = xb.to(device, non_blocking=True)
            yb = yb.to(device, non_blocking=True).unsqueeze(1)
            optimizer.zero_grad(set_to_none=True)
            with torch.amp.autocast("cuda", enabled=(device.type == "cuda")):
                logits = model(xb)
                loss = criterion(logits, yb)
            scaler.scale(loss).backward()
            scaler.unscale_(optimizer)
            torch.nn.utils.clip_grad_norm_(model.parameters(), max_norm=2.0)
            scaler.step(optimizer)
            scaler.update()
            tr_loss += float(loss.item())
        scheduler.step()

        model.eval()
        vl_loss = 0.0
        vl_probs, vl_y = [], []
        with torch.no_grad():
            for xb, yb in dl_vl:
                xb = xb.to(device, non_blocking=True)
                yb_d = yb.to(device, non_blocking=True).unsqueeze(1)
                with torch.amp.autocast("cuda", enabled=(device.type == "cuda")):
                    lg = model(xb)
                    vl_loss += float(criterion(lg, yb_d).item())
                vl_probs.extend(torch.sigmoid(lg).squeeze(1).float().cpu().numpy())
                vl_y.extend(yb.numpy())

        vl_y_arr = np.asarray(vl_y, dtype=int)
        vl_probs_raw = np.asarray(vl_probs, dtype=np.float64)
        val_auc = float(roc_auc_score(vl_y_arr, vl_probs_raw))
        val_pr = float(average_precision_score(vl_y_arr, vl_probs_raw))

        mark = ""
        if val_auc > best_val_auc:
            best_val_auc = val_auc
            best_epoch = ep
            wait = 0
            torch.save(model.state_dict(), save_path)
            mark = " *BEST"
        else:
            wait += 1

        history.append({
            "epoch": ep,
            "tr_loss": round(tr_loss / max(len(dl_tr), 1), 5),
            "vl_loss": round(vl_loss / max(len(dl_vl), 1), 5),
            "val_auc": round(val_auc, 6),
            "val_auprc": round(val_pr, 6),
        })
        print(
            f"[{tag}] Ep {ep:02d}/{epochs} ({time.time()-t0:.1f}s) | loss={tr_loss/len(dl_tr):.4f}/{vl_loss/len(dl_vl):.4f} "
            f"| val_auc={val_auc:.4f} | val_auprc={val_pr:.4f}{mark}",
            flush=True,
        )
        if wait >= patience:
            print(f"[{tag}] Early stop en ep={ep} (sin mejora en {patience} épocas).", flush=True)
            break

    print(f"[{tag}] Cargando mejor checkpoint ep={best_epoch} (val_auc={best_val_auc:.4f})...", flush=True)
    model.load_state_dict(torch.load(save_path, map_location=device, weights_only=True))
    model.eval()

    dl_tr_eval = DataLoader(
        Dataset2D(train_records, cache_128, augment=False),
        batch_size=batch_size * 2, shuffle=False, num_workers=2, pin_memory=True,
    )
    tr_logits, _ = _infer_logits_and_embs(model, dl_tr_eval, device)
    vl_logits, _ = _infer_logits_and_embs(model, dl_vl, device)
    te_logits, _ = _infer_logits_and_embs(model, dl_te, device)

    return {
        "tag": tag,
        "best_epoch": best_epoch,
        "best_val_auc_raw": best_val_auc,
        "history": history,
        "tr_logits": tr_logits,
        "vl_logits": vl_logits,
        "te_logits": te_logits,
        "save_path": save_path,
        "model": model,
    }


def train_perikan_2d_head(
    y_tr: np.ndarray,
    tr_vis_logit: np.ndarray,
    rad_tr: np.ndarray,
    y_vl: np.ndarray,
    vl_vis_logit: np.ndarray,
    rad_vl: np.ndarray,
    te_vis_logit: np.ndarray,
    rad_te: np.ndarray,
    save_path: str,
    device: torch.device,
    seed: int = 42,
) -> Dict[str, Any]:
    set_all_seeds(seed)
    rad_mean = rad_tr.mean(axis=0)
    rad_std = np.where(rad_tr.std(axis=0) < 1e-6, 1.0, rad_tr.std(axis=0))
    r_tr_s = (rad_tr - rad_mean) / rad_std
    r_vl_s = (rad_vl - rad_mean) / rad_std
    r_te_s = (rad_te - rad_mean) / rad_std

    ridge_peri = Ridge(alpha=50.0).fit(r_tr_s, y_tr)

    s_tr = np.column_stack([tr_vis_logit, ridge_peri.predict(r_tr_s)])
    s_vl = np.column_stack([vl_vis_logit, ridge_peri.predict(r_vl_s)])
    s_te = np.column_stack([te_vis_logit, ridge_peri.predict(r_te_s)])

    s_mean = s_tr.mean(axis=0)
    s_std = np.where(s_tr.std(axis=0) < 1e-6, 1.0, s_tr.std(axis=0))
    x_tr = np.clip((s_tr - s_mean) / s_std, -3.5, 3.5).astype(np.float32)
    x_vl = np.clip((s_vl - s_mean) / s_std, -3.5, 3.5).astype(np.float32)
    x_te = np.clip((s_te - s_mean) / s_std, -3.5, 3.5).astype(np.float32)

    kan = AdditiveRBFKANHead2D(n_branches=2, n_centers=9, grid_range=(-3.0, 3.0)).to(device)
    pos_w = torch.tensor([(y_tr == 0).sum() / max((y_tr == 1).sum(), 1)], dtype=torch.float32, device=device)
    crit = nn.BCEWithLogitsLoss(pos_weight=pos_w)
    opt = optim.AdamW(kan.parameters(), lr=3e-2, weight_decay=1e-2)

    x_tr_t = torch.from_numpy(x_tr).to(device)
    y_tr_t = torch.from_numpy(y_tr.astype(np.float32)).unsqueeze(1).to(device)
    x_vl_t = torch.from_numpy(x_vl).to(device)

    best_auc, best_ep = -1.0, 0
    for ep in range(1, 251):
        kan.train()
        opt.zero_grad()
        lg = kan(x_tr_t)
        reg = 1e-3 * torch.sum(kan.rbf_w ** 2)
        loss = crit(lg, y_tr_t) + reg
        loss.backward()
        opt.step()

        kan.eval()
        with torch.no_grad():
            vl_lg = kan(x_vl_t).squeeze(1).cpu().numpy()
        auc_v = float(roc_auc_score(y_vl, vl_lg))
        if auc_v > best_auc:
            best_auc = auc_v
            best_ep = ep
            torch.save({
                "state_dict": kan.state_dict(),
                "rad_mean": rad_mean.tolist(),
                "rad_std": rad_std.tolist(),
                "ridge_peri_coef": ridge_peri.coef_.tolist(),
                "ridge_peri_intercept": float(ridge_peri.intercept_),
                "s_mean": s_mean.tolist(),
                "s_std": s_std.tolist(),
            }, save_path)

    ckpt = torch.load(save_path, map_location=device, weights_only=False)
    kan.load_state_dict(ckpt["state_dict"])
    kan.eval()
    with torch.no_grad():
        vl_logits = kan(torch.from_numpy(x_vl).to(device)).squeeze(1).cpu().numpy().astype(np.float64)
        te_logits = kan(torch.from_numpy(x_te).to(device)).squeeze(1).cpu().numpy().astype(np.float64)

        grid = torch.linspace(-3.0, 3.0, 121, device=device)
        curves = {}
        for j, name in enumerate(["rama_visual_2d", "rama_radiomica_perinodular_2d"]):
            vals = kan.branch_eval(j, grid).cpu().numpy().tolist()
            curves[name] = {"x": grid.cpu().numpy().tolist(), "contribution_logit": vals}

    print(f"[PeriKAN-2D seed={seed}] Mejor ep val={best_ep} | val_auc={best_auc:.4f}", flush=True)
    return {
        "best_epoch": best_ep,
        "best_val_auc": best_auc,
        "vl_logits": vl_logits,
        "te_logits": te_logits,
        "curves": curves,
        "ckpt": ckpt,
        "kan": kan,
        "save_path": save_path,
    }


def predict_perikan_2d_from_vis_and_rad(
    vis_logits: np.ndarray,
    rad_mat: np.ndarray,
    ckpt: Dict[str, Any],
    kan: AdditiveRBFKANHead2D,
    device: torch.device,
) -> np.ndarray:
    rad_mean = np.asarray(ckpt["rad_mean"], dtype=np.float32)
    rad_std = np.asarray(ckpt["rad_std"], dtype=np.float32)
    coef = np.asarray(ckpt["ridge_peri_coef"], dtype=np.float64)
    inter = float(ckpt["ridge_peri_intercept"])
    s_mean = np.asarray(ckpt["s_mean"], dtype=np.float64)
    s_std = np.asarray(ckpt["s_std"], dtype=np.float64)

    r_s = (rad_mat - rad_mean) / rad_std
    peri_score = r_s @ coef + inter
    s_mat = np.column_stack([vis_logits, peri_score])
    x_mat = np.clip((s_mat - s_mean) / s_std, -3.5, 3.5).astype(np.float32)
    kan.eval()
    with torch.no_grad():
        return kan(torch.from_numpy(x_mat).to(device)).squeeze(1).cpu().numpy().astype(np.float64)


# ── AUDITORIA INTERIOR VS BORDE Y VALIDACION EXTERNA IQ-OTH/NCCD ─────────────
def eval_interior_vs_border(
    test_df: pd.DataFrame,
    model_name: str,
    p_test: np.ndarray,
    thr_youden: float,
) -> List[Dict[str, Any]]:
    is_border = ((test_df["slice_idx_num"] == 0) | (test_df["slice_idx_num"] == (test_df["n_slices_nodulo"] - 1))).to_numpy()
    rows = []
    for seg_name, mask in [("interior", ~is_border), ("borde", is_border), ("todos", np.ones(len(test_df), dtype=bool))]:
        ys = test_df["etiqueta"].to_numpy()[mask]
        ps = p_test[mask]
        m = calc_metrics(ys, ps, threshold=thr_youden)
        rows.append({
            "modelo": model_name,
            "subgrupo": seg_name,
            "n_cortes": int(mask.sum()),
            "n_positivos": int((ys == 1).sum()),
            "n_negativos": int((ys == 0).sum()),
            "thr_youden_val": thr_youden,
            "auc_roc": round(m["auc_roc"], 6),
            "auprc": round(m["auprc"], 6),
            "sensitivity": round(m["sensitivity"], 6),
            "specificity": round(m["specificity"], 6),
            "f1": round(m["f1"], 6),
            "tn": m["tn"],
            "fp": m["fp"],
            "fn": m["fn"],
            "tp": m["tp"],
        })
    return rows


def bootstrap_external_eval(y_true: np.ndarray, y_prob: np.ndarray, label: str, thr: float, n_boot: int = 1000) -> Dict[str, Any]:
    rng = np.random.default_rng(BOOT_SEED)
    y_prob = clip_probs(y_prob)
    aucs = []
    for _ in range(n_boot):
        idx = rng.integers(0, len(y_true), size=len(y_true))
        yb = y_true[idx]
        if len(np.unique(yb)) < 2:
            continue
        aucs.append(float(roc_auc_score(yb, y_prob[idx])))
    m = calc_metrics(y_true, y_prob, threshold=thr)
    return {
        "escenario_externo": label,
        "n_cortes": int(len(y_true)),
        "n_positivos": int((y_true == 1).sum()),
        "n_negativos": int((y_true == 0).sum()),
        "umbral_lidc_youden": thr,
        "auc_roc": round(m["auc_roc"], 6),
        "auc_ic95_inf": round(float(np.percentile(aucs, 2.5)), 6),
        "auc_ic95_sup": round(float(np.percentile(aucs, 97.5)), 6),
        "auprc": round(m["auprc"], 6),
        "sensitivity": round(m["sensitivity"], 6),
        "specificity": round(m["specificity"], 6),
        "f1": round(m["f1"], 6),
        "brier": round(m["brier"], 6),
        "ece_10": round(m["ece_10"], 6),
    }


def main() -> None:
    t0_all = time.time()
    out_dir = "/kaggle/working/oncoscan_v3_2d_unitario"
    os.makedirs(out_dir, exist_ok=True)
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    print(f"=== OncoScan v3-2D Unitario (3 semillas: {SEEDS}) | Device: {device} ===", flush=True)

    paths = discover_kaggle_inputs_v3_2d("/kaggle/input")
    print("Inputs:", json.dumps(paths, indent=2), flush=True)

    split_df = pd.read_csv(paths["split_csv"])
    split_df["split"] = split_df["split"].str.strip().str.lower()
    val_pts = set(split_df[split_df["split"] == "val"]["patient_id"].str.strip())
    test_pts = set(split_df[split_df["split"] == "test"]["patient_id"].str.strip())
    holdout_pts = val_pts | test_pts

    scan_pkl = "/kaggle/working/df_all_v3_25d.pkl"
    if os.path.exists(scan_pkl):
        df_all = pd.read_pickle(scan_pkl)
        print(f"Escaneo cargado desde caché {scan_pkl}: {len(df_all):,} cortes", flush=True)
    else:
        all_pids = sorted([d for d in os.listdir(paths["lidc_slices_dir"]) if os.path.isdir(os.path.join(paths["lidc_slices_dir"], d))])
        t_scan = time.time()
        rows_all: List[Dict[str, Any]] = []
        with ThreadPoolExecutor(max_workers=32) as pool:
            for res in pool.map(_scan_one_patient_2d, [(paths["lidc_slices_dir"], pid) for pid in all_pids]):
                rows_all.extend(res)
        df_all = pd.DataFrame(rows_all)
        df_all.to_pickle(scan_pkl)
        print(f"Escaneo LIDC completo en {time.time()-t_scan:.1f}s: {len(df_all):,} cortes", flush=True)

    df_clean = df_all[df_all["valid_masks"] == 4].copy()
    df_clean["etiqueta"] = np.where(df_clean["votos_pos"] == 4, 1, np.where(df_clean["votos_pos"] <= 1, 0, -1))
    df_clean = df_clean[df_clean["etiqueta"] != -1].copy()
    df_clean["split_v3"] = np.where(
        df_clean["patient_id"].isin(val_pts), "val",
        np.where(df_clean["patient_id"].isin(test_pts), "test", "train"),
    )
    df_clean = df_clean.sort_values(["split_v3", "patient_id", "slice_id"]).reset_index(drop=True)

    train_df = df_clean[df_clean["split_v3"] == "train"].reset_index(drop=True)
    val_df = df_clean[df_clean["split_v3"] == "val"].reset_index(drop=True)
    test_df = df_clean[df_clean["split_v3"] == "test"].reset_index(drop=True)

    tr_pts = set(train_df["patient_id"].unique())
    vl_pts = set(val_df["patient_id"].unique())
    te_pts = set(test_df["patient_id"].unique())

    assert len(tr_pts & holdout_pts) == 0, "FUGA DETECTADA en train!"
    assert len(vl_pts & te_pts) == 0, "FUGA DETECTADA entre val y test!"
    assert len(val_df) == 653, f"Se esperaban 653 cortes en val, obtuve {len(val_df)}"
    assert len(test_df) == 708, f"Se esperaban 708 cortes en test, obtuve {len(test_df)}"
    print(
        f"Partición verificada (0% fuga): "
        f"train={len(train_df)} cortes ({len(tr_pts)} pacs, pos={(train_df['etiqueta']==1).sum()}) | "
        f"val={len(val_df)} cortes ({len(vl_pts)} pacs, pos={(val_df['etiqueta']==1).sum()}) | "
        f"test={len(test_df)} cortes ({len(te_pts)} pacs, pos={(test_df['etiqueta']==1).sum()})",
        flush=True,
    )

    needed_paths = sorted(set(df_clean["img_path"]))
    print(f"Pre-procesando {len(needed_paths):,} cortes 2D 128x128 en paralelo...", flush=True)
    t_img = time.time()
    cache_128: Dict[str, np.ndarray] = {}
    with ThreadPoolExecutor(max_workers=32) as pool:
        for p, arr in pool.map(_preprocess_slice_128, needed_paths):
            cache_128[p] = arr
    print(f"Caché 128x128 lista en {time.time()-t_img:.1f}s.", flush=True)

    print("Calculando radiómica perinodular 2D pura (13 features por corte)...", flush=True)
    t_rad = time.time()
    with ThreadPoolExecutor(max_workers=16) as pool:
        rad_rows = list(pool.map(lambda p: _compute_2d_perinodular_radiomics(cache_128[p]), df_clean["img_path"].tolist()))
    rad_all = np.vstack(rad_rows)
    df_clean["__row_idx"] = np.arange(len(df_clean))
    rad_tr = rad_all[df_clean[df_clean["split_v3"] == "train"]["__row_idx"].to_numpy()]
    rad_vl = rad_all[df_clean[df_clean["split_v3"] == "val"]["__row_idx"].to_numpy()]
    rad_te = rad_all[df_clean[df_clean["split_v3"] == "test"]["__row_idx"].to_numpy()]
    print(f"Radiómica 2D lista en {time.time()-t_rad:.1f}s.", flush=True)

    train_records = train_df.to_dict("records")
    val_records = val_df.to_dict("records")
    test_records = test_df.to_dict("records")
    y_tr = train_df["etiqueta"].to_numpy()
    y_vl = val_df["etiqueta"].to_numpy()
    y_te = test_df["etiqueta"].to_numpy()

    trained_seeds: Dict[int, Dict[str, Any]] = {}
    variants: List[Tuple[str, np.ndarray, np.ndarray]] = []
    weights_sha256: Dict[str, str] = {}

    for s in SEEDS:
        p_cnn = os.path.join(out_dir, f"v3_2d_convnext_seed{s}.pth")
        res_cnn = train_convnext_2d(
            f"v3-2D_ConvNeXt_seed{s}",
            train_records, val_records, test_records, cache_128,
            p_cnn, device, epochs=20, patience=6, batch_size=64, lr=1e-4, seed=s,
        )
        weights_sha256[os.path.basename(p_cnn)] = file_sha256(p_cnn)

        p_kan = os.path.join(out_dir, f"v3_2d_perikan_seed{s}.pth")
        res_kan = train_perikan_2d_head(
            y_tr, res_cnn["tr_logits"], rad_tr,
            y_vl, res_cnn["vl_logits"], rad_vl,
            res_cnn["te_logits"], rad_te,
            p_kan, device, seed=s,
        )
        weights_sha256[os.path.basename(p_kan)] = file_sha256(p_kan)
        if s == 42:
            with open(os.path.join(out_dir, "kan_curves_2d_seed42.json"), "w", encoding="utf-8") as f:
                json.dump(res_kan["curves"], f, indent=2)

        trained_seeds[s] = {"cnn": res_cnn, "kan": res_kan}
        variants.append((f"v3-2D_ConvNeXt_seed{s}", res_cnn["vl_logits"], res_cnn["te_logits"]))
        variants.append((f"v3-2D_PeriKAN_seed{s}", res_kan["vl_logits"], res_kan["te_logits"]))

    # Ensamble de 3 semillas (promedio de logits)
    ens_cnn_vl = np.mean([trained_seeds[s]["cnn"]["vl_logits"] for s in SEEDS], axis=0)
    ens_cnn_te = np.mean([trained_seeds[s]["cnn"]["te_logits"] for s in SEEDS], axis=0)
    ens_kan_vl = np.mean([trained_seeds[s]["kan"]["vl_logits"] for s in SEEDS], axis=0)
    ens_kan_te = np.mean([trained_seeds[s]["kan"]["te_logits"] for s in SEEDS], axis=0)
    variants.append(("v3-2D_ConvNeXt_Ensamble3", ens_cnn_vl, ens_cnn_te))
    variants.append(("v3-2D_PeriKAN_Ensamble3", ens_kan_vl, ens_kan_te))

    summary_rows = []
    conformal_dfs = []
    border_rows = []
    platt_params: Dict[str, Dict[str, float]] = {}
    val_thrs_map: Dict[str, Dict[str, float]] = {}
    contrast_idx = PERI_FEATURE_NAMES.index("contrast_core_ring")

    for name, vl_lg, te_lg in variants:
        p_vl_cal, p_te_cal, pp = fit_platt_logits(y_vl, vl_lg, te_lg)
        platt_params[name] = pp
        thrs = select_thresholds_on_val(y_vl, p_vl_cal)
        val_thrs_map[name] = thrs

        for split_name, df_s, lg_s, p_s in [("val_653", val_df, vl_lg, p_vl_cal), ("test_708", test_df, te_lg, p_te_cal)]:
            df_out = df_s[["patient_id", "nodule_id", "corte", "slice_id", "etiqueta", "votos_pos", "slice_idx_num", "n_slices_nodulo"]].copy()
            df_out["logit_raw"] = np.round(lg_s, 6)
            df_out["p_raw"] = np.round(1.0 / (1.0 + np.exp(-np.clip(lg_s, -30, 30))), 6)
            df_out["p_platt"] = np.round(p_s, 6)
            df_out["thr_youden"] = thrs["youden"]
            df_out.to_csv(os.path.join(out_dir, f"{name}_{split_name}.csv"), index=False)

        for op_name, thr in thrs.items():
            boot = patient_bootstrap_ci(test_df["patient_id"].to_numpy(), y_te, p_te_cal, threshold=thr, n_boot=2000, seed=BOOT_SEED)
            summary_rows.append({
                "modelo": name,
                "punto_operacion": op_name,
                "umbral_val": thr,
                "auc_roc": boot["auc_roc"]["point"],
                "auc_ci_low": boot["auc_roc"]["ci_low"],
                "auc_ci_high": boot["auc_roc"]["ci_high"],
                "auprc": boot["auprc"]["point"],
                "f1": boot["f1"]["point"],
                "sensitivity": boot["sensitivity"]["point"],
                "sens_ci_low": boot["sensitivity"]["ci_low"],
                "sens_ci_high": boot["sensitivity"]["ci_high"],
                "specificity": boot["specificity"]["point"],
                "spec_ci_low": boot["specificity"]["ci_low"],
                "spec_ci_high": boot["specificity"]["ci_high"],
                "brier": boot["brier"]["point"],
                "ece_10": boot["ece_10"]["point"],
                "tn": boot["confusion"]["tn"],
                "fp": boot["confusion"]["fp"],
                "fn": boot["confusion"]["fn"],
                "tp": boot["confusion"]["tp"],
            })

        border_rows.extend(eval_interior_vs_border(test_df, name, p_te_cal, thrs["youden"]))
        cf_df = evaluate_conformal(y_vl, p_vl_cal, rad_vl[:, contrast_idx], y_te, p_te_cal, rad_te[:, contrast_idx])
        cf_df.insert(0, "modelo", name)
        conformal_dfs.append(cf_df)

    df_summary = pd.DataFrame(summary_rows)
    df_conformal = pd.concat(conformal_dfs, ignore_index=True)
    df_border = pd.DataFrame(border_rows)
    df_summary.to_csv(os.path.join(out_dir, "resumen_v3_2d_bootstrap.csv"), index=False)
    df_conformal.to_csv(os.path.join(out_dir, "conformal_v3_2d_summary.csv"), index=False)
    df_border.to_csv(os.path.join(out_dir, "auditoria_interior_vs_borde_v3_2d.csv"), index=False)

    print("\n================ RESUMEN v3-2D UNITARIO (TEST 708, YOUDEN) ================", flush=True)
    youden_df = df_summary[df_summary["punto_operacion"] == "youden"]
    print(youden_df[["modelo", "umbral_val", "auc_roc", "auc_ci_low", "auc_ci_high", "sensitivity", "specificity", "f1", "ece_10"]].to_string(index=False), flush=True)

    print("\n================ MEDIA ± DE (3 SEMILLAS, YOUDEN) ================", flush=True)
    for fam in ("v3-2D_ConvNeXt", "v3-2D_PeriKAN"):
        sub = youden_df[youden_df["modelo"].str.startswith(f"{fam}_seed")]
        print(
            f"{fam:16s} | AUC={sub['auc_roc'].mean():.4f}±{sub['auc_roc'].std(ddof=1):.4f} "
            f"| Sens={sub['sensitivity'].mean()*100:.2f}±{sub['sensitivity'].std(ddof=1)*100:.2f}% "
            f"| Esp={sub['specificity'].mean()*100:.2f}±{sub['specificity'].std(ddof=1)*100:.2f}% "
            f"| F1={sub['f1'].mean():.4f}±{sub['f1'].std(ddof=1):.4f}",
            flush=True,
        )

    print("\n================ AUDITORÍA INTERIOR VS BORDE (TEST 708) ================", flush=True)
    print(df_border[df_border["modelo"].str.contains("Ensamble3")].to_string(index=False), flush=True)

    # Validación Externa Zero-Shot en IQ-OTH/NCCD (si existe en /kaggle/input)
    ext_summary_rows: List[Dict[str, Any]] = []
    if paths["iq_dir"] is not None:
        print(f"\n=== VALIDACIÓN EXTERNA ZERO-SHOT EN IQ-OTH/NCCD ({paths['iq_dir']}) ===", flush=True)
        iq_records = []
        for sub in sorted(os.listdir(paths["iq_dir"])):
            sub_path = os.path.join(paths["iq_dir"], sub)
            if not os.path.isdir(sub_path):
                continue
            low = sub.lower()
            if "normal" in low:
                cls = "Normal"
            elif "benign" in low or "bengin" in low:
                cls = "Benign"
            elif "malignant" in low:
                cls = "Malignant"
            else:
                continue
            for fname in sorted(os.listdir(sub_path)):
                if fname.lower().endswith((".png", ".jpg", ".jpeg")):
                    iq_records.append({"img_path": os.path.join(sub_path, fname), "clase": cls, "etiqueta": 0})
        print(f"Cortes externos IQ-OTH/NCCD: {len(iq_records)}", flush=True)
        if iq_records:
            iq_paths = [r["img_path"] for r in iq_records]
            iq_cache_128: Dict[str, np.ndarray] = {}
            with ThreadPoolExecutor(max_workers=32) as pool:
                for p, arr in pool.map(_preprocess_slice_128, iq_paths):
                    iq_cache_128[p] = arr
            iq_rad = np.vstack([_compute_2d_perinodular_radiomics(iq_cache_128[p]) for p in iq_paths])
            dl_iq = DataLoader(Dataset2D(iq_records, iq_cache_128, augment=False), batch_size=128, shuffle=False, num_workers=2, pin_memory=True)

            iq_cnn_logits_list, iq_kan_logits_list = [], []
            for s in SEEDS:
                m_s = trained_seeds[s]["cnn"]["model"]
                lg_vis, _ = _infer_logits_and_embs(m_s, dl_iq, device)
                lg_kan = predict_perikan_2d_from_vis_and_rad(lg_vis, iq_rad, trained_seeds[s]["kan"]["ckpt"], trained_seeds[s]["kan"]["kan"], device)
                iq_cnn_logits_list.append(lg_vis)
                iq_kan_logits_list.append(lg_kan)

            iq_cnn_ens_lg = np.mean(iq_cnn_logits_list, axis=0)
            iq_kan_ens_lg = np.mean(iq_kan_logits_list, axis=0)
            p_iq_cnn = apply_platt_logits(iq_cnn_ens_lg, platt_params["v3-2D_ConvNeXt_Ensamble3"])
            p_iq_kan = apply_platt_logits(iq_kan_ens_lg, platt_params["v3-2D_PeriKAN_Ensamble3"])

            df_iq = pd.DataFrame({
                "clase_iq": [r["clase"] for r in iq_records],
                "img_path": iq_paths,
                "p_v3_2d_convnext_ens3": np.round(p_iq_cnn, 6),
                "p_v3_2d_perikan_ens3": np.round(p_iq_kan, 6),
            })
            df_iq.to_csv(os.path.join(out_dir, "validacion_externa_iqothnccd_predicciones_v3_2d.csv"), index=False)

            thr_cnn = val_thrs_map["v3-2D_ConvNeXt_Ensamble3"]["youden"]
            thr_kan = val_thrs_map["v3-2D_PeriKAN_Ensamble3"]["youden"]
            y_anom = (df_iq["clase_iq"] != "Normal").astype(int).to_numpy()
            ext_summary_rows.append(bootstrap_external_eval(y_anom, p_iq_cnn, "IQ-OTH Normal vs Anormal — v3-2D_ConvNeXt_Ens3", thr_cnn))
            ext_summary_rows.append(bootstrap_external_eval(y_anom, p_iq_kan, "IQ-OTH Normal vs Anormal — v3-2D_PeriKAN_Ens3", thr_kan))

            sub_nm = df_iq[df_iq["clase_iq"].isin(["Normal", "Malignant"])].reset_index(drop=True)
            y_nm = (sub_nm["clase_iq"] == "Malignant").astype(int).to_numpy()
            ext_summary_rows.append(bootstrap_external_eval(y_nm, sub_nm["p_v3_2d_convnext_ens3"].to_numpy(), "IQ-OTH Normal vs Maligno — v3-2D_ConvNeXt_Ens3", thr_cnn))
            ext_summary_rows.append(bootstrap_external_eval(y_nm, sub_nm["p_v3_2d_perikan_ens3"].to_numpy(), "IQ-OTH Normal vs Maligno — v3-2D_PeriKAN_Ens3", thr_kan))

            df_ext_res = pd.DataFrame(ext_summary_rows)
            df_ext_res.to_csv(os.path.join(out_dir, "validacion_externa_iqothnccd_resumen_v3_2d.csv"), index=False)
            print(df_ext_res.to_string(index=False), flush=True)

    manifest = {
        "fecha": time.strftime("%Y-%m-%d %H:%M:%S"),
        "modelo": "OncoScan v3-2D Unitario (ConvNeXt-Tiny 2D puro + PeriKAN-2D)",
        "seeds": SEEDS,
        "torch": torch.__version__,
        "cuda": torch.version.cuda,
        "device": torch.cuda.get_device_name(0) if torch.cuda.is_available() else "cpu",
        "splits": {
            "train_cortes": int(len(train_df)),
            "train_pacientes": int(len(tr_pts)),
            "val_cortes": int(len(val_df)),
            "val_pacientes": int(len(vl_pts)),
            "test_cortes": int(len(test_df)),
            "test_pacientes": int(len(te_pts)),
            "patient_overlap_train_val_test": 0,
        },
        "platt_params": platt_params,
        "val_thresholds": val_thrs_map,
        "weights_sha256": weights_sha256,
        "contrato_produccion_2d_unitario": {
            "input_size": [128, 128],
            "channels": 3,
            "preprocess": "grayscale -> resize aspect-preserving INTER_CUBIC pad 128x128 -> GaussianBlur(3,3) -> CLAHE(1.5, 4x4) blend (0.88*raw + 0.12*clahe) / 255.0 -> replicate 3ch -> ImageNet norm",
            "tta": "0.65 * orig + 0.35 * hflip",
            "radiomics_auto_2d_13": PERI_FEATURE_NAMES,
            "human_annotations_required_at_inference": 0,
            "gradcam_layer": "OncoScanConvNeXt2D.features[-1]",
        },
        "elapsed_seconds": round(time.time() - t0_all, 1),
    }
    with open(os.path.join(out_dir, "manifiesto_v3_2d_sha256.json"), "w", encoding="utf-8") as f:
        json.dump(manifest, f, indent=2, ensure_ascii=False)

    zip_csvs = "/kaggle/working/entrega_v3_2d_csvs_y_manifiesto.zip"
    with zipfile.ZipFile(zip_csvs, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for fn in sorted(os.listdir(out_dir)):
            if not fn.endswith(".pth"):
                zf.write(os.path.join(out_dir, fn), arcname=fn)
        if os.path.exists("/kaggle/working/log_v3_2d_kaggle_gpu.txt"):
            zf.write("/kaggle/working/log_v3_2d_kaggle_gpu.txt", arcname="log_v3_2d_kaggle_gpu.txt")

    zip_pth = "/kaggle/working/entrega_v3_2d_pesos_pth.zip"
    with zipfile.ZipFile(zip_pth, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for fn in sorted(os.listdir(out_dir)):
            if fn.endswith(".pth"):
                zf.write(os.path.join(out_dir, fn), arcname=fn)

    print(f"\nZIP CSVs/Log: {zip_csvs} ({os.path.getsize(zip_csvs):,} bytes)", flush=True)
    print(f"ZIP Pesos PTH: {zip_pth} ({os.path.getsize(zip_pth):,} bytes)", flush=True)
    print("V3_2D_UNITARIO_COMPLETADO_SIN_ERRORES", flush=True)


if __name__ == "__main__":
    main()
