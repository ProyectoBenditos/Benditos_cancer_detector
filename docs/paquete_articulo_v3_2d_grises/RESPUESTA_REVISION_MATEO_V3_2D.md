# Respuesta a la Revisión de Mateo — OncoScan v3-2D Unitario y v1.2

Fecha: 26 de diciembre de 2026.

---

## 1. Pacientes de la v3 (`701` vs. `764` / `875`) — **CONFIRMADO**

- Sí, exactamente como dedujiste por el código: en `kaggle_train_v3_2d_unitario.py` (líneas 869–872) y en `kaggle_train_v3_3semillas.py`, se aplica el filtro:
  - `valid_masks == 4` (solo cortes donde existen los 4 archivos de máscara de los radiólogos)
  - `votos_pos == 4` → etiqueta `1` (positivo unánime 4/4)
  - `votos_pos <= 1` → etiqueta `0` (negativo ≤1/4)
  - `votos_pos ∈ {2, 3}` → descartados (`-1`)
- Sobre los `764` pacientes restantes tras quitar `val` (`55`) y `test` (`56`) (`875 - 111 = 764`), **63 pacientes** no conservan ningún corte que cumpla ambas condiciones (solo tienen cortes con 2/3 votos o menos de 4 máscaras válidas), quedando exactamente **`701` pacientes (`8,348` cortes)** para entrenar `v3` y `v3-2D`.
- **Lista exacta:** durante la corrida en Kaggle GPU no se guardó el CSV con los 701 IDs (en el repo solo está la lista de los `764` en `docs/entrega_urgente_articulo_fuga_heredada/pacientes_train_paso5_v1_menos_111.csv`). Dejé listo el script ligero de CPU [exportar_lista_701_pacientes_kaggle.py](../modelo-v3-2d-unitario/exportar_lista_701_pacientes_kaggle.py) (~60 s en Kaggle sin GPU) que exporta:
  - `pacientes_train_v3_701.csv` (los 701 IDs exactos con conteo por clase)
  - `pacientes_excluidos_v3_63.csv` (los 63 excluidos con el motivo exacto: `<4` máscaras vs. votos `2` o `3`)

---

## 2. Malignidad y código `/predict` de `v1.2`

- El código completo de `/predict` de producción (`multimodal-v1.2`) quedó subido en [docs/modelo-v1.2/service_v1_2_predict.py](../modelo-v1.2/service_v1_2_predict.py) (copia exacta de `docs/service.py`).
- **Cómo usa las 8 valoraciones (incluida `malignancy`):**
  1. Se estandarizan con `FEAT_MEAN = [3.74, 5.67, 3.80, 3.90, 1.60, 1.53, 4.35, 2.74]` y `FEAT_STD = [1.18, 0.93, 0.94, 1.24, 0.97, 0.95, 1.23, 1.08]` (en el orden `subtlety, calcification, sphericity, margin, lobulation, spiculation, texture, malignancy`).
  2. Pasan por `clinical_encoder`: `Linear(8, 64) → ReLU → Dropout(0.3) → Linear(64, 32) → ReLU`.
  3. Se concatenan con el embedding de `ResNet-18` (`512` dims, solo `layer4` y `fc` descongelados) en `fusion`: `Linear(544, 128) → ReLU → Dropout(0.4) → Linear(128, 32) → ReLU → Linear(32, 1) → Sigmoid()`.
- **Por qué casi todos los puntajes salen pegados a `0` o `1` y por qué `malignancy` casi no los mueve en 6/7 imágenes:**
  - `v1.2` emite una **`Sigmoid()` cruda sin calibración post-hoc** (no usa Platt ni *temperature scaling*) y fue entrenada con partición por corte sobre `64×64`, produciendo logits extremos (sobreconfianza). Cuando el logit está muy lejos de `0` (ej. `±8`), el gradiente de la sigmoide es prácticamente cero y variar solo una de las 8 entradas (`malignancy` 1→5) apenas desplaza la probabilidad; solo se nota cuando el caso está en la zona de transición (`logit ≈ 0`, como tu ejemplo `0.499 → 0.526`).
- **Propuesta editorial:** **100 % de acuerdo**. Debemos contarlo abiertamente en el artículo y, al pasar a `v3-2D` en producción (que usa **0 variables del radiólogo**), dejar `malignancy` y las demás escalas LIDC exclusivamente como registro clínico del médico (y además fusionar tu corrección de escalas invertidas de `calcification` y `margin` en el informe).

---

## 3. `v3-A`, `v3-C` y cuántas veces se miró la prueba (`test_708`)

Definición exacta de las tres variantes iniciales de la familia `v3` (`2.5D [z-1, z, z+1]` sobre `128×128`, 0 variables del radiólogo, partición por paciente `701/55/56`):

| Variante | Descripción | AUC Global (`n=708`) | AUC Interiores (`n=430`) | AUC Bordes (`n=278`) |
|---|---|---:|---:|---:|
| **`v3-A`** (`ConvNeXt-Tiny 2.5D`, seed 42) | Backbone 2.5D de 3 canales `[z-1, z, z+1]` desde ImageNet | `0.9202` | `0.8882` | `0.8929` |
| **`v3-B`** (`ConvNeXt-Tiny 2.5D + Flow`, 3 sem.) | 5 canales: `[z-1, z, z+1]` + 2 canales de flujo óptico Farnebäck inter-corte (seed 42: `0.9325`; seed 123: `0.9349`; seed 2024: `0.9407`; **Ensamble-3: `0.9452`**) | `0.9452` | `0.9338` | `0.9156` |
| **`v3-C`** (`PeriKAN-Fusion` sobre `v3-A`, seed 42) | Cabeza aditiva RBF-KAN de 3 ramas (logit visual + radiómica perinodular + flujo óptico) aplicada inicialmente sobre `v3-A` (`0.9258`). Posteriormente la misma cabeza se acopló a `v3-B` (**`v3-B + PeriKAN` Ensamble-3: `0.9461`**) | `0.9258` (`v3-A`) / `0.9461` (`v3-B Ens3`) | `0.9335` (`v3-B Ens3`) | `0.9201` (`v3-B Ens3`) |

**Conteo honesto de evaluaciones sobre `test_708` antes y durante `v3-2D`:**
1. **Ablación inicial `v3` (seed 42):** `3` evaluaciones (`v3-A`, `v3-B`, `v3-C`).
2. **Corrida `v3-B` 3 semillas + ensambles:** `7` evaluaciones adicionales (`v3-B` s123/s2024 + ensamble3, y `v3-B + PeriKAN` s42/s123/s2024 + ensamble3; `v3-B` s42 ya estaba en la ablación). Total familia `v3` 2.5D: **`10` modelos/ensambles evaluados**.
3. **Corrida `v3-2D Unitario` (diseñada para desplegar en 2D unitario sin cortes vecinos ni atajo de borde):** `8` variantes evaluadas (`ConvNeXt` y `PeriKAN` en semillas `42, 123, 2024` + sus 2 ensambles de 3 semillas).

*(Además de las corridas previas de auditoría de `v1`/`v2`/P27).*

**Conclusión metodológica para el artículo:** **no debemos afirmar que `test_708` se miró una sola vez**. Se utilizó como banco fijo de referencia interna entre versiones (`v2` limpia → `v3` 2.5D → `v3-2D`), aunque los umbrales, Platt, parada temprana y cuantiles conformales de cada corrida se ajustaron siempre solo en `val_653`. Por eso la **validación externa Zero-Shot en `IQ-OTH/NCCD`** (`n = 1,097`, sin reentrenamiento ni ajuste de umbral) debe destacarse como prueba independiente de generalización.

---

## 4. Etiqueta de consenso de votos (`4/4`, NO `≥3/4`) — **CORREGIDO**

Tienes toda la razón: el código y los CSVs usan **`valid_masks == 4` y unanimidad `4/4` (`votos_pos == 4`) para positivos** y **`votos_pos <= 1` para negativos** (verificado en `val_653`: `379` con `4` votos, `264` con `1`, `10` con `0`; y en `test_708`: `451` con `4` votos, `254` con `1`, `3` con `0`; **0 cortes con 2 o 3 votos**).

Ya corregimos todas las tablas CSV (`Tabla01`–`Tabla07`), Excel maestro, LaTeX, figuras (`Fig01`, `Fig03`, `Fig04`, `Fig05`), catálogo, informe de coherencia y el ZIP `Paquete_Articulo_OncoScan_v3_2D_Grises.zip`, y además añadimos aserciones explícitas en `generar_paquete_v3_2d.py` para impedir que ese error vuelva a ocurrir.

---

## 5. Pesos `ConvNeXt` de la `v3-2D`

Los 3 checkpoints `v3_2d_convnext_seed{42,123,2024}.pth` (`~106.2 MB` c/u) superan el límite de `100 MB` por archivo de GitHub, así que el ZIP completo de pesos (`entrega_v3_2d_pesos_pth.zip`, `295.5 MB`, con los 3 ConvNeXt + 3 PeriKAN) junto con `manifiesto_v3_2d_sha256.json` se publicaron en el **GitHub Release `v3-2d-weights`**:

- **Descarga directa:** https://github.com/ProyectoBenditos/Benditos_cancer_detector/releases/tag/v3-2d-weights
- **Checksums SHA-256:**
  - `v3_2d_convnext_seed42.pth`: `f5981c2ffcc11bc1fa2cbd6c2d2b3704cb84ff7a8ed74948c119a6fa021a5a3e`
  - `v3_2d_convnext_seed123.pth`: `3fc10703e3c0e943f0f6d34a25a4844e91a3e081aae1678c19b26bdb5f27e954`
  - `v3_2d_convnext_seed2024.pth`: `febaa1990b556499f3717c1da75d17aac14eff58b7c19a15c672bd696f6143d0`
  - `v3_2d_perikan_seed42.pth`: `35af777102ce9bc8cf301aa63175974fbe9fc2197b0f005fc57185d9aff7fd99`
  - `v3_2d_perikan_seed123.pth`: `fa73c6b68d39ce24e7640a2010656ef67a937a7ca94ddb4cb59b86beead72f74`
  - `v3_2d_perikan_seed2024.pth`: `752f97ba112c9fbdf2eaa49f78073f19f78b2197fd81f5cfb3f0682111bfc948`
