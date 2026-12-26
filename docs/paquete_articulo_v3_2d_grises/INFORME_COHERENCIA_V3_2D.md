# Informe de Coherencia Matemática — OncoScan v3-2D Unitario

- **Estado global:** `PASS` (542 verificaciones automáticas, **0 discrepancias**)
- **Diferencia máxima absoluta observada (métricas continuas):** `2.118830e-06`
- **Solapamiento de pacientes (train / val / test):** `0` (partición por paciente verificada)
- **Cohorte interna:** Train `8,348` cortes (`701` pac.) · Val `653` cortes (`55` pac.) · Test `708` cortes (`56` pac.)
- **Cohorte externa Zero-Shot (IQ-OTH/NCCD):** `1097` cortes (`Normal` / `Benign` / `Malignant`)

## Qué se verificó contra los CSVs crudos
1. `resumen_v3_2d_bootstrap.csv` vs. cada `*_test_708.csv`: AUC-ROC, AUPRC, sensibilidad, especificidad, F1, Brier, ECE-10 y conteos enteros `TN/FP/FN/TP`.
2. `auditoria_interior_vs_borde_v3_2d.csv` vs. partición exacta interior (`485`) / borde (`223`) de `*_test_708.csv`.
3. `validacion_externa_iqothnccd_resumen_v3_2d.csv` vs. `validacion_externa_iqothnccd_predicciones_v3_2d.csv`.
4. Terminología auditada: **Partición por paciente**, **Negativo (≤1/4 lectores)** / **Positivo (4/4 lectores; cortes con 2 o 3 votos descartados)**, **Probabilidad calibrada de presencia de nódulo (unanimidad 4/4 lectores)**, **Cobertura empírica**.
5. Regla de votos verificada en `val` (653) y `test` (708): todos los positivos tienen `votos_pos == 4` (val `379`, test `451`); todos los negativos tienen `votos_pos <= 1` (val `10` con 0 votos y `264` con 1 voto; test `3` con 0 votos y `254` con 1 voto).
