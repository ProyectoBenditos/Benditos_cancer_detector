# Catálogo de Figuras y Tablas — OncoScan v3-2D Unitario (Grises)

Paquete listo para redacción del artículo (figuras en `figuras_png_300dpi/` y `figuras_pdf_vector/`, tablas en `tablas_csv/`, `Tablas_Maestras_Articulo_V3_2D_Grises.xlsx` y `tablas_latex_ieee_v3_2d.tex`).

## Tablas
| Archivo | Contenido |
|---|---|
| `Tabla01_Cohorte_y_Particion_Por_Paciente_v3_2d.csv` | Conteos de train/val/test y externa IQ-OTH/NCCD, 0 pacientes compartidos |
| `Tabla02_Desempeno_Global_y_Estabilidad_3Semillas_v3_2d.csv` | 3 semillas, Media ± DE y ensambles (`ConvNeXt` y `PeriKAN`) con IC 95 % por paciente |
| `Tabla03_Puntos_Operacion_Clinica_v3_2d.csv` | Puntos `youden`, `spec85` y `sens90` con matrices `TN/FP/FN/TP` |
| `Tabla04_Auditoria_Interior_vs_Borde_v3_2d.csv` | Desempeño separado en cortes interiores (485) vs. borde (223) |
| `Tabla05_Prediccion_Conformal_y_Derivacion_v3_2d.csv` | Cobertura empírica, tasa de derivación y conjuntos vacíos (80/85/90/95 %) |
| `Tabla06_Validacion_Externa_ZeroShot_IQOTHNCCD_v3_2d.csv` | Resultados Zero-Shot Normal vs. Anormal (1,097) y Normal vs. Maligno (977) |
| `Tabla07_Calibracion_Platt_y_Trazabilidad_SHA256_v3_2d.csv` | Parámetros Platt, umbrales de validación y SHA-256 de checkpoints |

## Figuras (escala de grises, 300 DPI + PDF vectorial)
1. `Fig01_Particion_Por_Paciente_y_Cohorte_v3_2d` — Tamaños por subconjunto y balance consenso/posición.
2. `Fig02_Curvas_ROC_y_PR_v3_2d` — Curvas ROC y Precision-Recall en prueba interna (708).
3. `Fig03_Matrices_Confusion_y_Puntos_Operacion_v3_2d` — Matrices en Youden, Spec85 y Sens90 (`PeriKAN Ensamble-3`).
4. `Fig04_Distribucion_Probabilidades_y_Consenso_v3_2d` — Separación de clases y boxplots por votos de radiólogos.
5. `Fig05_Calibracion_Platt_y_Fiabilidad_v3_2d` — Diagrama de fiabilidad crudo vs. Platt y comparativa ECE.
6. `Fig06_Auditoria_Interior_vs_Borde_y_Estabilidad_3Semillas_v3_2d` — Interior vs. borde y forest plot IC 95 %.
7. `Fig07_Prediccion_Conformal_Cobertura_y_Derivacion_v3_2d` — Cobertura empírica, derivación y conjuntos vacíos.
8. `Fig08_Interpretabilidad_PeriKAN_y_Validacion_Externa_IQOTH_v3_2d` — Curvas aditivas PeriKAN-2D y ROC externa IQ-OTH/NCCD.

## Nota sobre criterio de consenso y pesos de gran tamaño
- Etiquetado LIDC-IDRI exacto: `valid_masks == 4`; **Positivo = 4/4 lectores (`votos_pos == 4`)**, **Negativo = ≤1/4 lectores (`votos_pos <= 1`)**; los cortes con 2 o 3 votos positivos (y los que tienen <4 máscaras válidas) se descartan.
- Los 3 checkpoints `v3_2d_convnext_seed*.pth` (~106 MB c/u, `entrega_v3_2d_pesos_pth.zip` = `295.5 MB`) superan el límite de 100 MB por archivo de GitHub y se publican como **GitHub Release (`v3-2d-weights`)**; sus SHA-256 exactos están registrados en `Tabla07` y `manifiesto_v3_2d_sha256.json`.
