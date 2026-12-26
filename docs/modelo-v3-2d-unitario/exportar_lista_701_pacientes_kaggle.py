"""Exporta en Kaggle CPU (~60 s, sin entrenar) la lista exacta de los 701 pacientes
de entrenamiento de OncoScan v3 / v3-2D y los 63 pacientes excluidos (764 - 701),
documentando cuántos cortes tenía cada excluido por número de máscaras válidas y votos.

Uso en Kaggle (sin GPU):
  1. Adjuntar datasets:
     - zhangweiled/lidcidri (LIDC-IDRI-slices)
     - luisxry/model-densenet (split_assignment.csv)
  2. Ejecutar este script.
  3. Descargar de /kaggle/working/:
     - pacientes_train_v3_701.csv
     - pacientes_excluidos_v3_63.csv
"""

from __future__ import annotations

import os
import re
from concurrent.futures import ThreadPoolExecutor
from typing import Any, Dict, List, Tuple

import numpy as np
import pandas as pd
from PIL import Image


def discover_inputs(base_dir: str = "/kaggle/input") -> Tuple[str, str]:
    lidc_dir, split_csv = None, None
    for root, dirs, files in os.walk(base_dir):
        if "LIDC-IDRI-slices" in dirs:
            lidc_dir = os.path.join(root, "LIDC-IDRI-slices")
            dirs.remove("LIDC-IDRI-slices")
        elif os.path.basename(root) == "LIDC-IDRI-slices":
            lidc_dir = root
            dirs.clear()
        else:
            dirs[:] = [d for d in dirs if not re.match(r"^LIDC-IDRI-\d+", d)]
        for f in files:
            if f.lower() == "split_assignment.csv":
                split_csv = os.path.join(root, f)
    if not lidc_dir or not split_csv:
        raise FileNotFoundError(f"Faltan entradas: lidc_dir={lidc_dir}, split_csv={split_csv}")
    return lidc_dir, split_csv


def scan_patient(args: Tuple[str, str]) -> List[Dict[str, Any]]:
    lidc_dir, pid = args
    pac_dir = os.path.join(lidc_dir, pid)
    if not os.path.isdir(pac_dir):
        return []
    rows: List[Dict[str, Any]] = []
    for nod_dir in sorted(os.listdir(pac_dir)):
        img_dir = os.path.join(pac_dir, nod_dir, "images")
        if not os.path.isdir(img_dir):
            continue
        mask_dirs = [os.path.join(pac_dir, nod_dir, f"mask-{m}") for m in range(4)]
        for fname in sorted(os.listdir(img_dir)):
            if not fname.lower().endswith((".png", ".jpg", ".jpeg")):
                continue
            valid_masks, votos_pos = 0, 0
            for md in mask_dirs:
                mp = os.path.join(md, fname)
                if os.path.exists(mp):
                    valid_masks += 1
                    if os.stat(mp).st_size > 120:
                        votos_pos += 1
                    else:
                        with Image.open(mp) as m_img:
                            if np.any(np.array(m_img.convert("L")) > 0):
                                votos_pos += 1
            rows.append({"patient_id": pid, "valid_masks": valid_masks, "votos_pos": votos_pos})
    return rows


def main() -> None:
    lidc_dir, split_csv = discover_inputs()
    split_df = pd.read_csv(split_csv)
    split_df["split"] = split_df["split"].str.strip().str.lower()
    holdout = set(split_df[split_df["split"].isin(["val", "test"])]["patient_id"].str.strip())

    all_pids = sorted([d for d in os.listdir(lidc_dir) if os.path.isdir(os.path.join(lidc_dir, d))])
    rows: List[Dict[str, Any]] = []
    with ThreadPoolExecutor(max_workers=32) as pool:
        for res in pool.map(scan_patient, [(lidc_dir, pid) for pid in all_pids]):
            rows.extend(res)
    df = pd.DataFrame(rows)

    df_train_pool = df[~df["patient_id"].isin(holdout)].copy()
    pool_pids = sorted(df_train_pool["patient_id"].unique())

    df_clean = df_train_pool[
        (df_train_pool["valid_masks"] == 4)
        & ((df_train_pool["votos_pos"] == 4) | (df_train_pool["votos_pos"] <= 1))
    ].copy()
    train_701 = sorted(df_clean["patient_id"].unique())
    excluded = sorted(set(pool_pids) - set(train_701))

    assert len(train_701) == 701, f"Esperados 701 pacientes train, obtenidos {len(train_701)}"
    assert len(df_clean) == 8348, f"Esperados 8348 cortes train, obtenidos {len(df_clean)}"

    # Resumen de los 701 incluidos
    in_rows = []
    for pid, g in df_clean.groupby("patient_id"):
        in_rows.append({
            "patient_id": pid,
            "n_cortes_train": int(len(g)),
            "n_pos_4_de_4": int((g["votos_pos"] == 4).sum()),
            "n_neg_le_1_de_4": int((g["votos_pos"] <= 1).sum()),
        })
    pd.DataFrame(in_rows).sort_values("patient_id").to_csv("/kaggle/working/pacientes_train_v3_701.csv", index=False)

    # Resumen de los 63 excluidos (motivo exacto por paciente)
    ex_rows = []
    for pid, g in df_train_pool[df_train_pool["patient_id"].isin(excluded)].groupby("patient_id"):
        vm4 = g[g["valid_masks"] == 4]
        ex_rows.append({
            "patient_id": pid,
            "n_cortes_totales": int(len(g)),
            "n_mascaras_lt4": int((g["valid_masks"] < 4).sum()),
            "n_vm4_votos_2": int((vm4["votos_pos"] == 2).sum()),
            "n_vm4_votos_3": int((vm4["votos_pos"] == 3).sum()),
            "n_vm4_votos_0_1_4": int(((vm4["votos_pos"] == 4) | (vm4["votos_pos"] <= 1)).sum()),
        })
    pd.DataFrame(ex_rows).sort_values("patient_id").to_csv("/kaggle/working/pacientes_excluidos_v3_63.csv", index=False)
    print(f"OK: pool={len(pool_pids)} | train_701={len(train_701)} ({len(df_clean)} cortes) | excluidos={len(excluded)}")


if __name__ == "__main__":
    main()
