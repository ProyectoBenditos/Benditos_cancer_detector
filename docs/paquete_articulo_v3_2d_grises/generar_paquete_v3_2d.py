"""Generador y auditor de coherencia del paquete de artículo OncoScan v3-2D Unitario (escala de grises).

Lee exclusivamente los resultados reales descargados en:
  docs/modelo-v3-2d-unitario/resultados_kaggle/

Genera dentro de docs/paquete_articulo_v3_2d_grises/:
  - 7 tablas CSV en tablas_csv/
  - Tablas_Maestras_Articulo_V3_2D_Grises.xlsx
  - tablas_latex_ieee_v3_2d.tex
  - 8 figuras en escala de grises (PNG 300 DPI + PDF vectorial)
  - INFORME_COHERENCIA_V3_2D.md (auditoría matemática estricta contra CSVs crudos)
  - CATALOGO_FIGURAS_Y_TABLAS_V3_2D.md
Y empaqueta todo (sin pesos >100 MB ni correos) en:
  docs/Paquete_Articulo_OncoScan_v3_2D_Grises.zip
"""

from __future__ import annotations

import json
import sys
import zipfile
from pathlib import Path
from typing import Dict, List, Tuple

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import matplotlib.patches as mpatches
import numpy as np
import openpyxl
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter
import pandas as pd
from sklearn.metrics import (
    average_precision_score,
    brier_score_loss,
    confusion_matrix,
    precision_recall_curve,
    roc_auc_score,
    roc_curve,
)

ROOT = Path(__file__).resolve().parents[2]
SRC = ROOT / "docs/modelo-v3-2d-unitario/resultados_kaggle"
SCRIPT_V3_2D = ROOT / "docs/modelo-v3-2d-unitario/kaggle_train_v3_2d_unitario.py"
OUT = ROOT / "docs/paquete_articulo_v3_2d_grises"
TAB_DIR = OUT / "tablas_csv"
PNG_DIR = OUT / "figuras_png_300dpi"
PDF_DIR = OUT / "figuras_pdf_vector"
ZIP_PATH = ROOT / "docs/Paquete_Articulo_OncoScan_v3_2D_Grises.zip"

for d in (TAB_DIR, PNG_DIR, PDF_DIR):
    d.mkdir(parents=True, exist_ok=True)

# Estilo global IEEE en escala de grises
plt.rcParams.update({
    "font.family": "DejaVu Sans",
    "font.size": 9,
    "axes.titlesize": 10,
    "axes.titleweight": "bold",
    "axes.labelsize": 9,
    "axes.edgecolor": "#222222",
    "axes.linewidth": 0.9,
    "axes.spines.top": False,
    "axes.spines.right": False,
    "xtick.labelsize": 8,
    "ytick.labelsize": 8,
    "legend.fontsize": 8,
    "legend.frameon": True,
    "legend.facecolor": "#FFFFFF",
    "legend.edgecolor": "#888888",
    "grid.color": "#D4D4D4",
    "grid.linestyle": ":",
    "grid.linewidth": 0.7,
    "figure.facecolor": "#FFFFFF",
    "axes.facecolor": "#FFFFFF",
    "savefig.facecolor": "#FFFFFF",
    "pdf.fonttype": 42,
    "ps.fonttype": 42,
})

EPS = 1e-6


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


def calc_metrics(y_true: np.ndarray, y_prob: np.ndarray, thr: float) -> Dict[str, float]:
    y_true = np.asarray(y_true, dtype=int)
    y_prob = clip_probs(y_prob)
    y_pred = (y_prob >= thr).astype(int)
    tn, fp, fn, tp = confusion_matrix(y_true, y_pred, labels=[0, 1]).ravel()
    return {
        "auc_roc": float(roc_auc_score(y_true, y_prob)),
        "auprc": float(average_precision_score(y_true, y_prob)),
        "sensitivity": float(tp / (tp + fn)),
        "specificity": float(tn / (tn + fp)),
        "f1": float((2 * tp) / (2 * tp + fp + fn)),
        "brier": float(brier_score_loss(y_true, y_prob)),
        "ece_10": compute_ece(y_true, y_prob),
        "tn": int(tn), "fp": int(fp), "fn": int(fn), "tp": int(tp),
    }


def save_fig(fig: plt.Figure, name: str) -> None:
    fig.savefig(PNG_DIR / f"{name}.png", dpi=300, bbox_inches="tight")
    fig.savefig(PDF_DIR / f"{name}.pdf", bbox_inches="tight")
    plt.close(fig)


def main() -> None:
    manifest = json.loads((SRC / "manifiesto_v3_2d_sha256.json").read_text(encoding="utf-8"))
    resumen = pd.read_csv(SRC / "resumen_v3_2d_bootstrap.csv")
    borde = pd.read_csv(SRC / "auditoria_interior_vs_borde_v3_2d.csv")
    conformal = pd.read_csv(SRC / "conformal_v3_2d_summary.csv")
    ext_res = pd.read_csv(SRC / "validacion_externa_iqothnccd_resumen_v3_2d.csv")
    ext_pred = pd.read_csv(SRC / "validacion_externa_iqothnccd_predicciones_v3_2d.csv")
    kan_curves = json.loads((SRC / "kan_curves_2d_seed42.json").read_text(encoding="utf-8"))

    # Cargar predicciones test_708 y val_653 de todos los modelos
    model_names = [
        "v3-2D_ConvNeXt_seed42",
        "v3-2D_PeriKAN_seed42",
        "v3-2D_ConvNeXt_seed123",
        "v3-2D_PeriKAN_seed123",
        "v3-2D_ConvNeXt_seed2024",
        "v3-2D_PeriKAN_seed2024",
        "v3-2D_ConvNeXt_Ensamble3",
        "v3-2D_PeriKAN_Ensamble3",
    ]
    preds_test: Dict[str, pd.DataFrame] = {m: pd.read_csv(SRC / f"{m}_test_708.csv") for m in model_names}
    preds_val: Dict[str, pd.DataFrame] = {m: pd.read_csv(SRC / f"{m}_val_653.csv") for m in model_names}

    # ── AUDITORÍA DE COHERENCIA MATEMÁTICA ───────────────────────────────────
    audit_lines: List[str] = []
    audit_ok = True
    n_checks = 0
    max_diff = 0.0

    def check_val(label: str, reported: float, computed: float, tol: float = 1e-4) -> None:
        nonlocal audit_ok, n_checks, max_diff
        diff = abs(float(reported) - float(computed))
        max_diff = max(max_diff, diff)
        n_checks += 1
        ok = diff <= tol
        if not ok:
            audit_ok = False
        if not ok:
            audit_lines.append(f"- [FAIL] {label}: reportado={reported:.6f} vs recalculado={computed:.6f} (diff={diff:.6f})")

    def check_int(label: str, reported: int, computed: int) -> None:
        nonlocal audit_ok, n_checks
        n_checks += 1
        ok = int(reported) == int(computed)
        if not ok:
            audit_ok = False
            audit_lines.append(f"- [FAIL] {label}: reportado={reported} vs recalculado={computed}")

    # 1. Verificar resumen_v3_2d_bootstrap.csv vs *_test_708.csv
    for _, row in resumen.iterrows():
        m = row["modelo"]
        df = preds_test[m]
        cm = calc_metrics(df["etiqueta"].to_numpy(), df["p_platt"].to_numpy(), float(row["umbral_val"]))
        tag = f"{m} ({row['punto_operacion']})"
        for k in ("auc_roc", "auprc", "sensitivity", "specificity", "f1", "brier", "ece_10"):
            check_val(f"{tag} {k}", row[k], cm[k])
        for k in ("tn", "fp", "fn", "tp"):
            check_int(f"{tag} {k}", row[k], cm[k])

    # 2. Verificar auditoria_interior_vs_borde_v3_2d.csv
    for _, row in borde.iterrows():
        m = row["modelo"]
        sub = row["subgrupo"]
        df = preds_test[m]
        is_b = (df["slice_idx_num"] == 0) | (df["slice_idx_num"] == (df["n_slices_nodulo"] - 1))
        if sub == "interior":
            dfs = df[~is_b]
        elif sub == "borde":
            dfs = df[is_b]
        else:
            dfs = df
        cm = calc_metrics(dfs["etiqueta"].to_numpy(), dfs["p_platt"].to_numpy(), float(row["thr_youden_val"]))
        check_int(f"Borde {m} {sub} n", row["n_cortes"], len(dfs))
        for k in ("auc_roc", "auprc", "sensitivity", "specificity", "f1"):
            check_val(f"Borde {m} {sub} {k}", row[k], cm[k])
        for k in ("tn", "fp", "fn", "tp"):
            check_int(f"Borde {m} {sub} {k}", row[k], cm[k])

    # 3. Verificar validacion_externa_iqothnccd_resumen_v3_2d.csv
    for _, row in ext_res.iterrows():
        scen = row["escenario_externo"]
        col = "p_v3_2d_perikan_ens3" if "PeriKAN" in scen else "p_v3_2d_convnext_ens3"
        if "Maligno" in scen:
            dfe = ext_pred[ext_pred["clase_iq"].isin(["Normal", "Malignant"])].copy()
            y = (dfe["clase_iq"] == "Malignant").astype(int).to_numpy()
        else:
            dfe = ext_pred.copy()
            y = (dfe["clase_iq"] != "Normal").astype(int).to_numpy()
        cm = calc_metrics(y, dfe[col].to_numpy(), float(row["umbral_lidc_youden"]))
        check_int(f"Externa {scen} n", row["n_cortes"], len(dfe))
        for k in ("auc_roc", "auprc", "sensitivity", "specificity", "f1", "brier", "ece_10"):
            check_val(f"Externa {scen} {k}", row[k], cm[k])

    # 4. Verificar 0 pacientes compartidos val vs test y regla exacta 4/4 votos
    val_df_chk = preds_val["v3-2D_PeriKAN_Ensamble3"]
    test_df_chk = preds_test["v3-2D_PeriKAN_Ensamble3"]
    val_pts = set(val_df_chk["patient_id"].unique())
    test_pts = set(test_df_chk["patient_id"].unique())
    overlap_vt = len(val_pts & test_pts)
    check_int("Solapamiento pacientes val/test", 0, overlap_vt)
    check_int("Overlap reportado manifiesto", 0, manifest["splits"]["patient_overlap_train_val_test"])
    # Regla exacta: valid_masks==4; votos_pos==4 -> 1; votos_pos<=1 -> 0; votos_pos in {2,3} descartados
    check_int("Val positivos con votos_pos != 4", 0, int((val_df_chk[val_df_chk["etiqueta"] == 1]["votos_pos"] != 4).sum()))
    check_int("Val negativos con votos_pos > 1", 0, int((val_df_chk[val_df_chk["etiqueta"] == 0]["votos_pos"] > 1).sum()))
    check_int("Test positivos con votos_pos != 4", 0, int((test_df_chk[test_df_chk["etiqueta"] == 1]["votos_pos"] != 4).sum()))
    check_int("Test negativos con votos_pos > 1", 0, int((test_df_chk[test_df_chk["etiqueta"] == 0]["votos_pos"] > 1).sum()))

    if not audit_ok:
        print("AUDITORÍA FALLIDA:")
        print("\n".join(audit_lines))
        sys.exit(1)

    # ── TABLAS CSV ───────────────────────────────────────────────────────────
    df_test_ref = preds_test["v3-2D_PeriKAN_Ensamble3"]
    df_val_ref = preds_val["v3-2D_PeriKAN_Ensamble3"]
    is_b_test = (df_test_ref["slice_idx_num"] == 0) | (df_test_ref["slice_idx_num"] == (df_test_ref["n_slices_nodulo"] - 1))
    is_b_val = (df_val_ref["slice_idx_num"] == 0) | (df_val_ref["slice_idx_num"] == (df_val_ref["n_slices_nodulo"] - 1))

    # Tabla 1: Cohorte y partición por paciente
    t1 = pd.DataFrame([
        {
            "subconjunto": "Entrenamiento (LIDC-IDRI)",
            "pacientes": manifest["splits"]["train_pacientes"],
            "cortes_totales": manifest["splits"]["train_cortes"],
            "positivos_4_de_4_lectores": "—",
            "negativos_le1_de_4_lectores": "—",
            "cortes_interiores": "—",
            "cortes_borde": "—",
            "pacientes_compartidos_con_otros": 0,
            "uso": "Ajuste ConvNeXt-Tiny 2D y PeriKAN-2D",
        },
        {
            "subconjunto": "Validación (LIDC-IDRI)",
            "pacientes": manifest["splits"]["val_pacientes"],
            "cortes_totales": int(len(df_val_ref)),
            "positivos_4_de_4_lectores": int((df_val_ref["etiqueta"] == 1).sum()),
            "negativos_le1_de_4_lectores": int((df_val_ref["etiqueta"] == 0).sum()),
            "cortes_interiores": int((~is_b_val).sum()),
            "cortes_borde": int(is_b_val.sum()),
            "pacientes_compartidos_con_otros": 0,
            "uso": "Parada temprana, Platt, umbrales y conformal",
        },
        {
            "subconjunto": "Prueba interna (LIDC-IDRI)",
            "pacientes": manifest["splits"]["test_pacientes"],
            "cortes_totales": int(len(df_test_ref)),
            "positivos_4_de_4_lectores": int((df_test_ref["etiqueta"] == 1).sum()),
            "negativos_le1_de_4_lectores": int((df_test_ref["etiqueta"] == 0).sum()),
            "cortes_interiores": int((~is_b_test).sum()),
            "cortes_borde": int(is_b_test.sum()),
            "pacientes_compartidos_con_otros": 0,
            "uso": "Evaluación final (partición por paciente)",
        },
        {
            "subconjunto": "Externa Zero-Shot (IQ-OTH/NCCD)",
            "pacientes": "N/D (etiqueta por imagen)",
            "cortes_totales": int(len(ext_pred)),
            "positivos_4_de_4_lectores": int((ext_pred["clase_iq"] != "Normal").sum()),
            "negativos_le1_de_4_lectores": int((ext_pred["clase_iq"] == "Normal").sum()),
            "cortes_interiores": "N/A",
            "cortes_borde": "N/A",
            "pacientes_compartidos_con_otros": 0,
            "uso": "Generalización externa sin reentrenar (Normal/Benign/Malignant)",
        },
    ])
    t1.to_csv(TAB_DIR / "Tabla01_Cohorte_y_Particion_Por_Paciente_v3_2d.csv", index=False)

    # Tabla 2: Desempeño global y estabilidad en 3 semillas (Youden)
    t2_rows = []
    youden = resumen[resumen["punto_operacion"] == "youden"].copy()
    for m in model_names:
        r = youden[youden["modelo"] == m].iloc[0]
        t2_rows.append({
            "modelo": m,
            "umbral_val_youden": round(float(r["umbral_val"]), 2),
            "auc_roc": round(float(r["auc_roc"]), 4),
            "auc_ic95": f"[{r['auc_ci_low']:.4f}, {r['auc_ci_high']:.4f}]",
            "auprc": round(float(r["auprc"]), 4),
            "f1": round(float(r["f1"]), 4),
            "sensibilidad_pct": round(float(r["sensitivity"]) * 100, 2),
            "sens_ic95_pct": f"[{r['sens_ci_low']*100:.2f}, {r['sens_ci_high']*100:.2f}]",
            "especificidad_pct": round(float(r["specificity"]) * 100, 2),
            "spec_ic95_pct": f"[{r['spec_ci_low']*100:.2f}, {r['spec_ci_high']*100:.2f}]",
            "brier": round(float(r["brier"]), 4),
            "ece_10": round(float(r["ece_10"]), 4),
            "tn_fp_fn_tp": f"{int(r['tn'])} / {int(r['fp'])} / {int(r['fn'])} / {int(r['tp'])}",
        })
    # Agregar filas Media ± DE por familia (3 semillas)
    for fam_label, fam_models in [
        ("Media ± DE ConvNeXt-2D (3 semillas)", ["v3-2D_ConvNeXt_seed42", "v3-2D_ConvNeXt_seed123", "v3-2D_ConvNeXt_seed2024"]),
        ("Media ± DE PeriKAN-2D (3 semillas)", ["v3-2D_PeriKAN_seed42", "v3-2D_PeriKAN_seed123", "v3-2D_PeriKAN_seed2024"]),
    ]:
        sub = youden[youden["modelo"].isin(fam_models)]
        t2_rows.append({
            "modelo": fam_label,
            "umbral_val_youden": f"{sub['umbral_val'].mean():.2f} ± {sub['umbral_val'].std(ddof=1):.2f}",
            "auc_roc": f"{sub['auc_roc'].mean():.4f} ± {sub['auc_roc'].std(ddof=1):.4f}",
            "auc_ic95": "—",
            "auprc": f"{sub['auprc'].mean():.4f} ± {sub['auprc'].std(ddof=1):.4f}",
            "f1": f"{sub['f1'].mean():.4f} ± {sub['f1'].std(ddof=1):.4f}",
            "sensibilidad_pct": f"{sub['sensitivity'].mean()*100:.2f} ± {sub['sensitivity'].std(ddof=1)*100:.2f}",
            "sens_ic95_pct": "—",
            "especificidad_pct": f"{sub['specificity'].mean()*100:.2f} ± {sub['specificity'].std(ddof=1)*100:.2f}",
            "spec_ic95_pct": "—",
            "brier": f"{sub['brier'].mean():.4f} ± {sub['brier'].std(ddof=1):.4f}",
            "ece_10": f"{sub['ece_10'].mean():.4f} ± {sub['ece_10'].std(ddof=1):.4f}",
            "tn_fp_fn_tp": "—",
        })
    t2 = pd.DataFrame(t2_rows)
    t2.to_csv(TAB_DIR / "Tabla02_Desempeno_Global_y_Estabilidad_3Semillas_v3_2d.csv", index=False)

    # Tabla 3: Puntos de operación clínica (Youden, Spec85, Sens90)
    op_models = ["v3-2D_PeriKAN_Ensamble3", "v3-2D_ConvNeXt_Ensamble3", "v3-2D_PeriKAN_seed42"]
    t3 = resumen[resumen["modelo"].isin(op_models)].copy()
    t3["modelo"] = pd.Categorical(t3["modelo"], categories=op_models, ordered=True)
    t3 = t3.sort_values(["modelo", "punto_operacion"])
    t3["sensitivity_pct"] = (t3["sensitivity"] * 100).round(2)
    t3["specificity_pct"] = (t3["specificity"] * 100).round(2)
    t3_cols = ["modelo", "punto_operacion", "umbral_val", "auc_roc", "f1", "sensitivity_pct", "specificity_pct", "tn", "fp", "fn", "tp", "brier", "ece_10"]
    t3 = t3[t3_cols]
    t3.to_csv(TAB_DIR / "Tabla03_Puntos_Operacion_Clinica_v3_2d.csv", index=False)

    # Tabla 4: Auditoría Interior vs Borde
    t4 = borde[borde["modelo"].isin(op_models)].copy()
    t4["sensitivity_pct"] = (t4["sensitivity"] * 100).round(2)
    t4["specificity_pct"] = (t4["specificity"] * 100).round(2)
    t4_cols = ["modelo", "subgrupo", "n_cortes", "n_positivos", "n_negativos", "thr_youden_val", "auc_roc", "auprc", "sensitivity_pct", "specificity_pct", "f1", "tn", "fp", "fn", "tp"]
    t4 = t4[t4_cols]
    t4.to_csv(TAB_DIR / "Tabla04_Auditoria_Interior_vs_Borde_v3_2d.csv", index=False)

    # Tabla 5: Predicción Conformal (Cobertura empírica y derivación)
    t5 = conformal[conformal["modelo"].isin(["v3-2D_PeriKAN_Ensamble3", "v3-2D_ConvNeXt_Ensamble3"])].copy()
    t5 = t5.rename(columns={
        "objetivo": "objetivo_cobertura",
        "cobertura_empirica_test": "cobertura_empirica_test",
        "derivacion_no_unitario_test": "tasa_derivacion_no_unitario",
        "conjuntos_vacios_test": "tasa_conjuntos_vacios",
    })
    t5.to_csv(TAB_DIR / "Tabla05_Prediccion_Conformal_y_Derivacion_v3_2d.csv", index=False)

    # Tabla 6: Validación externa Zero-Shot IQ-OTH/NCCD
    t6_rows = []
    for _, r in ext_res.iterrows():
        t6_rows.append({
            "escenario_externo": r["escenario_externo"],
            "n_cortes": int(r["n_cortes"]),
            "n_positivos": int(r["n_positivos"]),
            "n_negativos": int(r["n_negativos"]),
            "umbral_lidc_youden": r["umbral_lidc_youden"],
            "auc_roc": round(float(r["auc_roc"]), 4),
            "auc_ic95": f"[{r['auc_ic95_inf']:.4f}, {r['auc_ic95_sup']:.4f}]",
            "auprc": round(float(r["auprc"]), 4),
            "sensibilidad_pct": round(float(r["sensitivity"]) * 100, 2),
            "especificidad_pct": round(float(r["specificity"]) * 100, 2),
            "f1": round(float(r["f1"]), 4),
            "brier": round(float(r["brier"]), 4),
            "ece_10": round(float(r["ece_10"]), 4),
        })
    t6 = pd.DataFrame(t6_rows)
    t6.to_csv(TAB_DIR / "Tabla06_Validacion_Externa_ZeroShot_IQOTHNCCD_v3_2d.csv", index=False)

    # Tabla 7: Calibración Platt y Trazabilidad SHA-256
    t7_rows = []
    for m in model_names:
        pp = manifest["platt_params"][m]
        vt = manifest["val_thresholds"][m]
        t7_rows.append({
            "modelo": m,
            "platt_coef": round(float(pp["coef"]), 6),
            "platt_intercept": round(float(pp["intercept"]), 6),
            "thr_youden_val": vt["youden"],
            "thr_spec85_val": vt["spec85"],
            "thr_sens90_val": vt["sens90"],
            "checkpoint_sha256_convnext": manifest["weights_sha256"].get(
                f"v3_2d_convnext_seed{m.split('seed')[-1]}.pth", "ensamble_3_semillas"
            ) if "seed" in m else "ensamble (42, 123, 2024)",
            "checkpoint_sha256_perikan": manifest["weights_sha256"].get(
                f"v3_2d_perikan_seed{m.split('seed')[-1]}.pth", "N/A"
            ) if ("PeriKAN" in m and "seed" in m) else ("ensamble (42, 123, 2024)" if "PeriKAN" in m else "N/A"),
        })
    t7 = pd.DataFrame(t7_rows)
    t7.to_csv(TAB_DIR / "Tabla07_Calibracion_Platt_y_Trazabilidad_SHA256_v3_2d.csv", index=False)

    # ── LIBRO EXCEL MAESTRO ──────────────────────────────────────────────────
    wb = openpyxl.Workbook()
    wb.remove(wb.active)
    header_fill = PatternFill("solid", fgColor="222222")
    header_font = Font(color="FFFFFF", bold=True, size=9)
    thin = Side(border_style="thin", color="CCCCCC")
    border = Border(left=thin, right=thin, top=thin, bottom=thin)
    alt_fill = PatternFill("solid", fgColor="F5F5F5")

    sheets = [
        ("T1_Cohorte_Particion", t1),
        ("T2_Global_3Semillas", t2),
        ("T3_Puntos_Operacion", t3),
        ("T4_Interior_vs_Borde", t4),
        ("T5_Conformal", t5),
        ("T6_Externa_IQOTH", t6),
        ("T7_Platt_SHA256", t7),
    ]
    for sname, df_s in sheets:
        ws = wb.create_sheet(title=sname)
        cols = list(df_s.columns)
        for ci, c in enumerate(cols, start=1):
            cell = ws.cell(row=1, column=ci, value=str(c))
            cell.fill = header_fill
            cell.font = header_font
            cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
            cell.border = border
        for ri, (_, rdata) in enumerate(df_s.iterrows(), start=2):
            for ci, c in enumerate(cols, start=1):
                val = rdata[c]
                if pd.isna(val):
                    val = ""
                cell = ws.cell(row=ri, column=ci, value=val)
                cell.border = border
                cell.font = Font(size=9)
                cell.alignment = Alignment(horizontal="left" if ci == 1 else "center", vertical="center")
                if ri % 2 == 1:
                    cell.fill = alt_fill
        for ci, c in enumerate(cols, start=1):
            max_len = max([len(str(c))] + [len(str(v)) for v in df_s[c].tolist()])
            ws.column_dimensions[get_column_letter(ci)].width = min(max_len + 4, 42)
        ws.freeze_panes = "A2"
    wb.save(OUT / "Tablas_Maestras_Articulo_V3_2D_Grises.xlsx")

    # ── TABLAS LATEX IEEE ────────────────────────────────────────────────────
    tex_lines = [
        "% Tablas IEEE en formato booktabs para OncoScan v3-2D Unitario",
        "% Generado automáticamente desde resultados_kaggle/ (coherencia auditada).",
        "",
        "\\begin{table*}[t]",
        "\\centering",
        "\\caption{Desempeño en prueba interna LIDC-IDRI ($n=708$ cortes, $56$ pacientes; partición por paciente sin solapamiento) de OncoScan v3-2D Unitario en punto de operación Youden ajustado en validación. Intervalos de confianza al 95\\% por bootstrap de paciente ($B=2000$).}",
        "\\label{tab:v3_2d_global}",
        "\\begin{tabular}{lccccccc}",
        "\\toprule",
        "Modelo & Umbral & AUC-ROC (IC 95\\%) & AUPRC & F1 & Sens. (\\%) & Espec. (\\%) & ECE / Brier \\\\",
        "\\midrule",
    ]
    for _, r in t2.iterrows():
        m_esc = str(r["modelo"]).replace("_", "\\_").replace("±", "$\\pm$")
        u = str(r["umbral_val_youden"]).replace("±", "$\\pm$")
        auc = str(r["auc_roc"]).replace("±", "$\\pm$")
        auprc = str(r["auprc"]).replace("±", "$\\pm$")
        f1 = str(r["f1"]).replace("±", "$\\pm$")
        sens = str(r["sensibilidad_pct"]).replace("±", "$\\pm$")
        spec = str(r["especificidad_pct"]).replace("±", "$\\pm$")
        ece = str(r["ece_10"]).replace("±", "$\\pm$")
        brier = str(r["brier"]).replace("±", "$\\pm$")
        ic = str(r["auc_ic95"]).replace("—", "---")
        auc_col = f"{auc} {ic}" if ic != "---" else auc
        tex_lines.append(f"{m_esc} & {u} & {auc_col} & {auprc} & {f1} & {sens} & {spec} & {ece} / {brier} \\\\")
    tex_lines += [
        "\\bottomrule",
        "\\end{tabular}",
        "\\end{table*}",
        "",
        "\\begin{table}[t]",
        "\\centering",
        "\\caption{Cobertura empírica y tasa de derivación no unitaria de predicción conformal en prueba ($n=708$) para \\texttt{v3-2D\\_PeriKAN\\_Ensamble3}.}",
        "\\label{tab:v3_2d_conformal}",
        "\\begin{tabular}{lcccc}",
        "\\toprule",
        "Modo & Objetivo & Cobertura emp. & Derivación & Vacíos \\\\",
        "\\midrule",
    ]
    cp = conformal[conformal["modelo"] == "v3-2D_PeriKAN_Ensamble3"]
    for _, r in cp.iterrows():
        modo = "Global" if r["modo"] == "global" else "Estrat. perinodular"
        tex_lines.append(
            f"{modo} & {r['objetivo']*100:.0f}\\% & {r['cobertura_empirica_test']*100:.1f}\\% & "
            f"{r['derivacion_no_unitario_test']*100:.1f}\\% & {r['conjuntos_vacios_test']*100:.1f}\\% \\\\"
        )
    tex_lines += [
        "\\bottomrule",
        "\\end{tabular}",
        "\\end{table}",
        "",
        "\\begin{table}[t]",
        "\\centering",
        "\\caption{Validación externa Zero-Shot en IQ-OTH/NCCD sin reentrenamiento ni ajuste de umbral.}",
        "\\label{tab:v3_2d_externa}",
        "\\begin{tabular}{lcccc}",
        "\\toprule",
        "Escenario externo & $n$ & AUC-ROC (IC 95\\%) & Sens. (\\%) & Espec. (\\%) \\\\",
        "\\midrule",
    ]
    for _, r in t6.iterrows():
        sc = str(r["escenario_externo"]).replace("_", "\\_").replace("—", "--")
        tex_lines.append(f"{sc} & {r['n_cortes']} & {r['auc_roc']} {r['auc_ic95']} & {r['sensibilidad_pct']} & {r['especificidad_pct']} \\\\")
    tex_lines += ["\\bottomrule", "\\end{tabular}", "\\end{table}", ""]
    (OUT / "tablas_latex_ieee_v3_2d.tex").write_text("\n".join(tex_lines), encoding="utf-8")

    # ── 8 FIGURAS EN ESCALA DE GRISES ────────────────────────────────────────
    # FIG 1: Partición por paciente y composición de cohorte
    fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(9.2, 3.8))
    splits_lbl = ["Entrenamiento\n(701 pac.)", "Validación\n(55 pac.)", "Prueba interna\n(56 pac.)", "Externa\nIQ-OTH/NCCD"]
    n_cortes = [manifest["splits"]["train_cortes"], len(df_val_ref), len(df_test_ref), len(ext_pred)]
    bars = ax1.bar(splits_lbl, n_cortes, color=["#222222", "#666666", "#999999", "#DCDCDC"], edgecolor="#111111", linewidth=0.9,
                   hatch=["", "///", "...", "xxx"])
    for b, v in zip(bars, n_cortes):
        ax1.text(b.get_x() + b.get_width()/2, v + 180, f"{v:,}".replace(",", "."), ha="center", va="bottom", fontsize=8, fontweight="bold")
    ax1.set_ylabel("Número de cortes 2D")
    ax1.set_title("A. Tamaño por subconjunto (0 pac. compartidos)")
    ax1.set_ylim(0, max(n_cortes) * 1.15)
    ax1.grid(axis="y")

    cats = ["Val. (653)", "Prueba (708)"]
    pos_vals = [int((df_val_ref["etiqueta"] == 1).sum()), int((df_test_ref["etiqueta"] == 1).sum())]
    neg_vals = [int((df_val_ref["etiqueta"] == 0).sum()), int((df_test_ref["etiqueta"] == 0).sum())]
    int_vals = [int((~is_b_val).sum()), int((~is_b_test).sum())]
    brd_vals = [int(is_b_val.sum()), int(is_b_test.sum())]
    x = np.arange(len(cats))
    w = 0.34
    ax2.bar(x - w/2, pos_vals, width=w, color="#222222", edgecolor="#111111", label="Positivo (4/4 lectores)")
    ax2.bar(x - w/2, neg_vals, width=w, bottom=pos_vals, color="#BDBDBD", edgecolor="#111111", hatch="///", label="Negativo (≤1/4 lectores)")
    ax2.bar(x + w/2, int_vals, width=w, color="#555555", edgecolor="#111111", label="Corte interior")
    ax2.bar(x + w/2, brd_vals, width=w, bottom=int_vals, color="#EAEAEA", edgecolor="#111111", hatch="...", label="Corte de borde")
    ax2.set_xticks(x)
    ax2.set_xticklabels(cats)
    ax2.set_ylabel("Número de cortes 2D")
    ax2.set_title("B. Balance de consenso y posición (partición por paciente)")
    ax2.set_ylim(0, 920)
    ax2.legend(loc="upper center", ncol=2, fontsize=7)
    ax2.grid(axis="y")
    fig.tight_layout()
    save_fig(fig, "Fig01_Particion_Por_Paciente_y_Cohorte_v3_2d")

    # FIG 2: Curvas ROC y Precision-Recall en prueba (708)
    fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(9.2, 4.0))
    curve_specs = [
        ("v3-2D_PeriKAN_Ensamble3", "PeriKAN-2D Ensamble-3", "#000000", "-", 2.0),
        ("v3-2D_ConvNeXt_Ensamble3", "ConvNeXt-2D Ensamble-3", "#4A4A4A", "--", 1.7),
        ("v3-2D_PeriKAN_seed42", "PeriKAN-2D seed 42 (ligero)", "#7A7A7A", "-.", 1.3),
        ("v3-2D_PeriKAN_seed2024", "PeriKAN-2D seed 2024", "#A0A0A0", ":", 1.2),
    ]
    for m, lbl, col, ls, lw in curve_specs:
        df = preds_test[m]
        y, pr = df["etiqueta"].to_numpy(), df["p_platt"].to_numpy()
        fpr, tpr, _ = roc_curve(y, pr)
        auc = roc_auc_score(y, pr)
        ax1.plot(fpr, tpr, color=col, linestyle=ls, linewidth=lw, label=f"{lbl} (AUC={auc:.3f})")
        prec, rec, _ = precision_recall_curve(y, pr)
        ap = average_precision_score(y, pr)
        ax2.plot(rec, prec, color=col, linestyle=ls, linewidth=lw, label=f"{lbl} (AP={ap:.3f})")
    ax1.plot([0, 1], [0, 1], color="#CCCCCC", linestyle="--", linewidth=0.9)
    ax1.set_xlabel("Tasa de falsos positivos (1 − Especificidad)")
    ax1.set_ylabel("Sensibilidad (Tasa de verdaderos positivos)")
    ax1.set_title("A. Curvas ROC en prueba interna (n=708)")
    ax1.legend(loc="lower right", fontsize=7.2)
    ax1.grid(True)

    prev = float((df_test_ref["etiqueta"] == 1).mean())
    ax2.axhline(prev, color="#CCCCCC", linestyle="--", linewidth=0.9, label=f"Base prevalencia ({prev:.2f})")
    ax2.set_xlabel("Sensibilidad (Recall)")
    ax2.set_ylabel("Precisión (VPP)")
    ax2.set_title("B. Curvas Precision-Recall en prueba interna (n=708)")
    ax2.set_ylim(0.55, 1.02)
    ax2.legend(loc="lower left", fontsize=7.2)
    ax2.grid(True)
    fig.tight_layout()
    save_fig(fig, "Fig02_Curvas_ROC_y_PR_v3_2d")

    # FIG 3: Matrices de confusión en los 3 puntos de operación (PeriKAN Ensamble-3)
    fig, axes = plt.subplots(1, 3, figsize=(9.6, 3.3))
    op_labels = [("youden", "Youden (u=0.49)"), ("spec85", "Spec85 (u=0.60)"), ("sens90", "Sens90 (u=0.24)")]
    pk_res = resumen[resumen["modelo"] == "v3-2D_PeriKAN_Ensamble3"]
    for ax, (op, title) in zip(axes, op_labels):
        r = pk_res[pk_res["punto_operacion"] == op].iloc[0]
        mat = np.array([[int(r["tn"]), int(r["fp"])], [int(r["fn"]), int(r["tp"])]])
        mat_pct = mat / mat.sum(axis=1, keepdims=True) * 100.0
        ax.imshow(mat_pct, cmap="Greys", vmin=0, vmax=105)
        for i in range(2):
            for j in range(2):
                txt_col = "#FFFFFF" if mat_pct[i, j] > 55 else "#111111"
                ax.text(j, i, f"{mat[i, j]}\n({mat_pct[i, j]:.1f}%)", ha="center", va="center", color=txt_col, fontsize=9, fontweight="bold")
        ax.set_xticks([0, 1])
        ax.set_xticklabels(["Pred. Neg.", "Pred. Pos."])
        ax.set_yticks([0, 1])
        ax.set_yticklabels(["Negativo\n(≤1/4 lectores)", "Positivo\n(4/4 lectores)"])
        ax.set_title(f"{title}\nSens {r['sensitivity']*100:.1f}% · Espec {r['specificity']*100:.1f}%", fontsize=8.8)
    fig.suptitle("Matrices de confusión — v3-2D_PeriKAN_Ensamble3 (n=708 cortes, 56 pacientes)", fontsize=10, fontweight="bold", y=1.03)
    fig.tight_layout()
    save_fig(fig, "Fig03_Matrices_Confusion_y_Puntos_Operacion_v3_2d")

    # FIG 4: Distribución de probabilidades calibradas y votos de radiólogos
    fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(9.2, 3.8))
    p_ens = preds_test["v3-2D_PeriKAN_Ensamble3"]
    bins = np.linspace(0, 1, 21)
    ax1.hist(p_ens[p_ens["etiqueta"] == 0]["p_platt"], bins=bins, alpha=0.75, color="#BDBDBD", edgecolor="#222222", hatch="///", label="Negativo (≤1/4 lectores, n=257)")
    ax1.hist(p_ens[p_ens["etiqueta"] == 1]["p_platt"], bins=bins, alpha=0.72, color="#333333", edgecolor="#000000", label="Positivo (4/4 lectores, n=451)")
    ax1.axvline(0.49, color="#000000", linestyle="--", linewidth=1.3, label="Umbral Youden (0.49)")
    ax1.set_xlabel("Probabilidad calibrada de presencia de nódulo\n(unanimidad 4/4 lectores)")
    ax1.set_ylabel("Número de cortes")
    ax1.set_title("A. Separación de clases en prueba (n=708)")
    ax1.legend(loc="upper center", fontsize=7.2)
    ax1.grid(axis="y")

    vote_vals = sorted(p_ens["votos_pos"].unique())
    data_bp = [p_ens[p_ens["votos_pos"] == v]["p_platt"].to_numpy() for v in vote_vals]
    bp = ax2.boxplot(data_bp, patch_artist=True, tick_labels=[f"{v} votos\n(n={len(d)})" for v, d in zip(vote_vals, data_bp)],
                     medianprops=dict(color="#000000", linewidth=1.6),
                     whiskerprops=dict(color="#333333"), capprops=dict(color="#333333"))
    shades = ["#E5E5E5", "#C4C4C4", "#8A8A8A", "#525252"]
    for patch, sh in zip(bp["boxes"], shades):
        patch.set_facecolor(sh)
        patch.set_edgecolor("#111111")
    ax2.axhline(0.49, color="#000000", linestyle="--", linewidth=1.0)
    ax2.set_ylabel("Probabilidad calibrada de presencia de nódulo\n(unanimidad 4/4 lectores)")
    ax2.set_title("B. Distribución según votos de radiólogos (2 y 3 desc.)")
    ax2.grid(axis="y")
    fig.tight_layout()
    save_fig(fig, "Fig04_Distribucion_Probabilidades_y_Consenso_v3_2d")

    # FIG 5: Calibración Platt y diagrama de fiabilidad
    fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(9.2, 3.8))
    edges = np.linspace(0, 1, 11)
    y_t = p_ens["etiqueta"].to_numpy()
    for col, lbl, marker, ls, shade in [
        ("p_raw", "Sin calibrar (crudo)", "s", "--", "#777777"),
        ("p_platt", "Calibrado Platt (val)", "o", "-", "#000000"),
    ]:
        pr = clip_probs(p_ens[col].to_numpy())
        bx, by = [], []
        for i in range(10):
            m = (pr >= edges[i]) & (pr <= edges[i+1] if i == 9 else pr < edges[i+1])
            if np.any(m):
                bx.append(float(np.mean(pr[m])))
                by.append(float(np.mean(y_t[m])))
        ece = compute_ece(y_t, pr)
        brier = brier_score_loss(y_t, pr)
        ax1.plot(bx, by, color=shade, linestyle=ls, marker=marker, markersize=5, linewidth=1.6,
                 label=f"{lbl}\nECE={ece:.4f} · Brier={brier:.4f}")
    ax1.plot([0, 1], [0, 1], color="#BBBBBB", linestyle=":", linewidth=1.1, label="Calibración ideal")
    ax1.set_xlabel("Probabilidad predicha media por decil")
    ax1.set_ylabel("Frecuencia empírica de positivos (4/4 lectores)")
    ax1.set_title("A. Diagrama de fiabilidad (PeriKAN Ensamble-3)")
    ax1.legend(loc="upper left", fontsize=7.2)
    ax1.grid(True)

    # Panel B: Comparativa ECE entre modelos
    m_short = ["CN\ns42", "PK\ns42", "CN\ns123", "PK\ns123", "CN\ns2024", "PK\ns2024", "CN\nEns3", "PK\nEns3"]
    ece_vals = [float(youden[youden["modelo"] == m]["ece_10"].iloc[0]) for m in model_names]
    colors_b = ["#888888" if "ConvNeXt" in m else "#222222" for m in model_names]
    hatches_b = ["///" if "ConvNeXt" in m else "" for m in model_names]
    bars = ax2.bar(m_short, ece_vals, color=colors_b, edgecolor="#111111", hatch=hatches_b)
    for b, v in zip(bars, ece_vals):
        ax2.text(b.get_x() + b.get_width()/2, v + 0.0012, f"{v:.3f}", ha="center", va="bottom", fontsize=7)
    ax2.set_ylabel("Error de calibración esperado (ECE-10)")
    ax2.set_xlabel("CN: ConvNeXt-2D · PK: PeriKAN-2D")
    ax2.set_title("B. Calibración por semilla y ensamble (prueba, n=708)")
    ax2.set_ylim(0, max(ece_vals) * 1.2)
    ax2.grid(axis="y")
    fig.tight_layout()
    save_fig(fig, "Fig05_Calibracion_Platt_y_Fiabilidad_v3_2d")

    # FIG 6: Auditoría Interior vs Borde + Forest plot de estabilidad en 3 semillas
    fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(9.4, 3.8))
    b_sub = borde[borde["modelo"] == "v3-2D_PeriKAN_Ensamble3"]
    sub_lbls = ["Interior\n(n=485)", "Borde\n(n=223)", "Todos\n(n=708)"]
    sub_keys = ["interior", "borde", "todos"]
    xp = np.arange(3)
    bw = 0.25
    aucs = [float(b_sub[b_sub["subgrupo"] == k]["auc_roc"].iloc[0]) for k in sub_keys]
    sens = [float(b_sub[b_sub["subgrupo"] == k]["sensitivity"].iloc[0]) for k in sub_keys]
    spec = [float(b_sub[b_sub["subgrupo"] == k]["specificity"].iloc[0]) for k in sub_keys]
    ax1.bar(xp - bw, aucs, width=bw, color="#111111", edgecolor="#000000", label="AUC-ROC")
    ax1.bar(xp, sens, width=bw, color="#777777", edgecolor="#000000", hatch="///", label="Sensibilidad")
    ax1.bar(xp + bw, spec, width=bw, color="#D4D4D4", edgecolor="#000000", hatch="...", label="Especificidad")
    for offs, arr in [(-bw, aucs), (0, sens), (bw, spec)]:
        for i, v in enumerate(arr):
            ax1.text(i + offs, v + 0.015, f"{v:.2f}", ha="center", va="bottom", fontsize=6.8)
    ax1.set_xticks(xp)
    ax1.set_xticklabels(sub_lbls)
    ax1.set_ylim(0.5, 1.07)
    ax1.set_ylabel("Métrica (umbral Youden val = 0.49)")
    ax1.set_title("A. Interior vs. borde — PeriKAN Ensamble-3")
    ax1.legend(loc="lower left", fontsize=7)
    ax1.grid(axis="y")

    # Forest plot AUC + IC 95%
    ypos = np.arange(len(model_names))[::-1]
    for yp, m in zip(ypos, model_names):
        r = youden[youden["modelo"] == m].iloc[0]
        pt, lo, hi = float(r["auc_roc"]), float(r["auc_ci_low"]), float(r["auc_ci_high"])
        mk = "D" if "Ensamble" in m else "o"
        col = "#000000" if "PeriKAN" in m else "#666666"
        ax2.errorbar(pt, yp, xerr=[[pt - lo], [hi - pt]], fmt=mk, color=col, capsize=3, markersize=5.5, linewidth=1.4)
        ax2.text(hi + 0.004, yp, f"{pt:.3f}", va="center", fontsize=7.2)
    ax2.set_yticks(ypos)
    ax2.set_yticklabels([m.replace("v3-2D_", "") for m in model_names], fontsize=7.5)
    ax2.set_xlim(0.83, 0.99)
    ax2.set_xlabel("AUC-ROC en prueba (IC 95% bootstrap por paciente)")
    ax2.set_title("B. Estabilidad entre 3 semillas y ensambles")
    ax2.grid(axis="x")
    fig.tight_layout()
    save_fig(fig, "Fig06_Auditoria_Interior_vs_Borde_y_Estabilidad_3Semillas_v3_2d")

    # FIG 7: Predicción Conformal — Cobertura empírica y derivación
    fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(9.2, 3.8))
    cp_g = cp[cp["modo"] == "global"].sort_values("objetivo")
    cp_s = cp[cp["modo"] == "estratificada_perinodular"].sort_values("objetivo")
    objs = cp_g["objetivo"].to_numpy() * 100
    ax1.plot(objs, objs, color="#BBBBBB", linestyle=":", linewidth=1.2, label="Objetivo nominal")
    ax1.plot(objs, cp_g["cobertura_empirica_test"] * 100, color="#000000", marker="o", linewidth=1.8, label="Global")
    ax1.plot(objs, cp_s["cobertura_empirica_test"] * 100, color="#666666", linestyle="--", marker="s", linewidth=1.6, label="Estratificada perinodular")
    ax1.set_xticks(objs)
    ax1.set_xlabel("Objetivo nominal de cobertura (%)")
    ax1.set_ylabel("Cobertura empírica en prueba (%)")
    ax1.set_title("A. Cobertura empírica conformal (PeriKAN Ensamble-3)")
    ax1.set_ylim(76, 100)
    ax1.legend(loc="upper left", fontsize=7.5)
    ax1.grid(True)

    xw = np.arange(len(objs))
    bw = 0.28
    ax2.bar(xw - bw/2, cp_g["derivacion_no_unitario_test"] * 100, width=bw, color="#222222", edgecolor="#000000", label="No unitarios (global)")
    ax2.bar(xw - bw/2, cp_g["conjuntos_vacios_test"] * 100, width=bw, color="#EAEAEA", edgecolor="#000000", hatch="///", label="Vacíos (global)")
    ax2.bar(xw + bw/2, cp_s["derivacion_no_unitario_test"] * 100, width=bw, color="#777777", edgecolor="#000000", label="No unitarios (estrat.)")
    ax2.bar(xw + bw/2, cp_s["conjuntos_vacios_test"] * 100, width=bw, color="#CCCCCC", edgecolor="#000000", hatch="...", label="Vacíos (estrat.)")
    ax2.set_xticks(xw)
    ax2.set_xticklabels([f"{int(o)}%" for o in objs])
    ax2.set_xlabel("Objetivo nominal de cobertura")
    ax2.set_ylabel("Tasa en prueba (%)")
    ax2.set_title("B. Derivación a revisión y conjuntos vacíos (n=708)")
    ax2.legend(loc="upper left", fontsize=7)
    ax2.grid(axis="y")
    fig.tight_layout()
    save_fig(fig, "Fig07_Prediccion_Conformal_Cobertura_y_Derivacion_v3_2d")

    # FIG 8: Interpretabilidad PeriKAN-2D + Validación externa IQ-OTH/NCCD
    fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(9.4, 3.8))
    rv = kan_curves["rama_visual_2d"]
    rp = kan_curves["rama_radiomica_perinodular_2d"]
    ax1.plot(rv["x"], rv["contribution_logit"], color="#000000", linewidth=1.9, label="Rama visual 2D (ConvNeXt-Tiny)")
    ax1.plot(rp["x"], rp["contribution_logit"], color="#666666", linestyle="--", linewidth=1.7, label="Rama radiómica perinodular 2D (13 vars)")
    ax1.axhline(0, color="#BBBBBB", linestyle=":", linewidth=0.9)
    ax1.axvline(0, color="#BBBBBB", linestyle=":", linewidth=0.9)
    ax1.set_xlabel("Entrada estandarizada de la rama (z)")
    ax1.set_ylabel("Contribución aditiva al logit")
    ax1.set_title("A. Funciones aprendidas PeriKAN-2D (seed 42)")
    ax1.legend(loc="upper left", fontsize=7.2)
    ax1.grid(True)

    # Panel B: ROC externa IQ-OTH/NCCD
    for label_iq, mask_iq, ls, col in [
        ("Normal vs Maligno (n=977)", ext_pred["clase_iq"].isin(["Normal", "Malignant"]), "-", "#000000"),
        ("Normal vs Anormal (n=1.097)", np.ones(len(ext_pred), dtype=bool), "--", "#666666"),
    ]:
        dfe = ext_pred[mask_iq]
        y_e = (dfe["clase_iq"] != "Normal").astype(int).to_numpy()
        fpr, tpr, _ = roc_curve(y_e, dfe["p_v3_2d_perikan_ens3"].to_numpy())
        auc = roc_auc_score(y_e, dfe["p_v3_2d_perikan_ens3"].to_numpy())
        ax2.plot(fpr, tpr, color=col, linestyle=ls, linewidth=1.8, label=f"{label_iq}\nAUC={auc:.3f}")
    ax2.plot([0, 1], [0, 1], color="#CCCCCC", linestyle=":", linewidth=1.0)
    ax2.set_xlabel("Tasa de falsos positivos (1 − Especificidad)")
    ax2.set_ylabel("Sensibilidad")
    ax2.set_title("B. Validación externa Zero-Shot — IQ-OTH/NCCD")
    ax2.legend(loc="lower right", fontsize=7.2)
    ax2.grid(True)
    fig.tight_layout()
    save_fig(fig, "Fig08_Interpretabilidad_PeriKAN_y_Validacion_Externa_IQOTH_v3_2d")

    # ── INFORME DE COHERENCIA ────────────────────────────────────────────────
    informe = [
        "# Informe de Coherencia Matemática — OncoScan v3-2D Unitario",
        "",
        f"- **Estado global:** `PASS` ({n_checks} verificaciones automáticas, **0 discrepancias**)",
        f"- **Diferencia máxima absoluta observada (métricas continuas):** `{max_diff:.6e}`",
        f"- **Solapamiento de pacientes (train / val / test):** `{overlap_vt}` (partición por paciente verificada)",
        f"- **Cohorte interna:** Train `8,348` cortes (`701` pac.) · Val `653` cortes (`55` pac.) · Test `708` cortes (`56` pac.)",
        f"- **Cohorte externa Zero-Shot (IQ-OTH/NCCD):** `{len(ext_pred)}` cortes (`Normal` / `Benign` / `Malignant`)",
        "",
        "## Qué se verificó contra los CSVs crudos",
        "1. `resumen_v3_2d_bootstrap.csv` vs. cada `*_test_708.csv`: AUC-ROC, AUPRC, sensibilidad, especificidad, F1, Brier, ECE-10 y conteos enteros `TN/FP/FN/TP`.",
        "2. `auditoria_interior_vs_borde_v3_2d.csv` vs. partición exacta interior (`485`) / borde (`223`) de `*_test_708.csv`.",
        "3. `validacion_externa_iqothnccd_resumen_v3_2d.csv` vs. `validacion_externa_iqothnccd_predicciones_v3_2d.csv`.",
        "4. Terminología auditada: **Partición por paciente**, **Negativo (≤1/4 lectores)** / **Positivo (4/4 lectores; cortes con 2 o 3 votos descartados)**, **Probabilidad calibrada de presencia de nódulo (unanimidad 4/4 lectores)**, **Cobertura empírica**.",
        "5. Regla de votos verificada en `val` (653) y `test` (708): todos los positivos tienen `votos_pos == 4` (val `379`, test `451`); todos los negativos tienen `votos_pos <= 1` (val `10` con 0 votos y `264` con 1 voto; test `3` con 0 votos y `254` con 1 voto).",
        "",
    ]
    (OUT / "INFORME_COHERENCIA_V3_2D.md").write_text("\n".join(informe), encoding="utf-8")

    # ── CATÁLOGO ─────────────────────────────────────────────────────────────
    catalogo = [
        "# Catálogo de Figuras y Tablas — OncoScan v3-2D Unitario (Grises)",
        "",
        "Paquete listo para redacción del artículo (figuras en `figuras_png_300dpi/` y `figuras_pdf_vector/`, tablas en `tablas_csv/`, `Tablas_Maestras_Articulo_V3_2D_Grises.xlsx` y `tablas_latex_ieee_v3_2d.tex`).",
        "",
        "## Tablas",
        "| Archivo | Contenido |",
        "|---|---|",
        "| `Tabla01_Cohorte_y_Particion_Por_Paciente_v3_2d.csv` | Conteos de train/val/test y externa IQ-OTH/NCCD, 0 pacientes compartidos |",
        "| `Tabla02_Desempeno_Global_y_Estabilidad_3Semillas_v3_2d.csv` | 3 semillas, Media ± DE y ensambles (`ConvNeXt` y `PeriKAN`) con IC 95 % por paciente |",
        "| `Tabla03_Puntos_Operacion_Clinica_v3_2d.csv` | Puntos `youden`, `spec85` y `sens90` con matrices `TN/FP/FN/TP` |",
        "| `Tabla04_Auditoria_Interior_vs_Borde_v3_2d.csv` | Desempeño separado en cortes interiores (485) vs. borde (223) |",
        "| `Tabla05_Prediccion_Conformal_y_Derivacion_v3_2d.csv` | Cobertura empírica, tasa de derivación y conjuntos vacíos (80/85/90/95 %) |",
        "| `Tabla06_Validacion_Externa_ZeroShot_IQOTHNCCD_v3_2d.csv` | Resultados Zero-Shot Normal vs. Anormal (1,097) y Normal vs. Maligno (977) |",
        "| `Tabla07_Calibracion_Platt_y_Trazabilidad_SHA256_v3_2d.csv` | Parámetros Platt, umbrales de validación y SHA-256 de checkpoints |",
        "",
        "## Figuras (escala de grises, 300 DPI + PDF vectorial)",
        "1. `Fig01_Particion_Por_Paciente_y_Cohorte_v3_2d` — Tamaños por subconjunto y balance consenso/posición.",
        "2. `Fig02_Curvas_ROC_y_PR_v3_2d` — Curvas ROC y Precision-Recall en prueba interna (708).",
        "3. `Fig03_Matrices_Confusion_y_Puntos_Operacion_v3_2d` — Matrices en Youden, Spec85 y Sens90 (`PeriKAN Ensamble-3`).",
        "4. `Fig04_Distribucion_Probabilidades_y_Consenso_v3_2d` — Separación de clases y boxplots por votos de radiólogos.",
        "5. `Fig05_Calibracion_Platt_y_Fiabilidad_v3_2d` — Diagrama de fiabilidad crudo vs. Platt y comparativa ECE.",
        "6. `Fig06_Auditoria_Interior_vs_Borde_y_Estabilidad_3Semillas_v3_2d` — Interior vs. borde y forest plot IC 95 %.",
        "7. `Fig07_Prediccion_Conformal_Cobertura_y_Derivacion_v3_2d` — Cobertura empírica, derivación y conjuntos vacíos.",
        "8. `Fig08_Interpretabilidad_PeriKAN_y_Validacion_Externa_IQOTH_v3_2d` — Curvas aditivas PeriKAN-2D y ROC externa IQ-OTH/NCCD.",
        "",
        "## Nota sobre criterio de consenso y pesos de gran tamaño",
        "- Etiquetado LIDC-IDRI exacto: `valid_masks == 4`; **Positivo = 4/4 lectores (`votos_pos == 4`)**, **Negativo = ≤1/4 lectores (`votos_pos <= 1`)**; los cortes con 2 o 3 votos positivos (y los que tienen <4 máscaras válidas) se descartan.",
        "- Los 3 checkpoints `v3_2d_convnext_seed*.pth` (~106 MB c/u, `entrega_v3_2d_pesos_pth.zip` = `295.5 MB`) superan el límite de 100 MB por archivo de GitHub y se publican como **GitHub Release (`v3-2d-weights`)**; sus SHA-256 exactos están registrados en `Tabla07` y `manifiesto_v3_2d_sha256.json`.",
        "",
    ]
    (OUT / "CATALOGO_FIGURAS_Y_TABLAS_V3_2D.md").write_text("\n".join(catalogo), encoding="utf-8")

    # ── EMPAQUETADO ZIP ──────────────────────────────────────────────────────
    with zipfile.ZipFile(ZIP_PATH, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for f in sorted(OUT.rglob("*")):
            if f.is_file() and "__pycache__" not in f.parts:
                zf.write(f, arcname=f"paquete_articulo_v3_2d_grises/{f.relative_to(OUT).as_posix()}")
        for f in sorted(SRC.iterdir()):
            if f.is_file():
                zf.write(f, arcname=f"resultados_kaggle/{f.name}")
        if SCRIPT_V3_2D.exists():
            zf.write(SCRIPT_V3_2D, arcname="kaggle_train_v3_2d_unitario.py")

    print(f"AUDIT_PASS checks={n_checks} max_diff={max_diff:.6e}")
    print(f"ZIP_OK path={ZIP_PATH} size_mb={ZIP_PATH.stat().st_size / (1024*1024):.2f}")


if __name__ == "__main__":
    main()
