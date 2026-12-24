# Gemelo pulmonar local

La estación muestra mallas anatómicas de MONAI y tres planos sincronizados de una TC. El botón **Subir estudio** admite los DICOM de una sola serie, un ZIP con esa serie o un NIfTI 3D con confirmación de unidades Hounsfield. Para ver un DICOM de un solo corte en 2D se usa la carga normal de la plataforma.

## Ejecutar en Windows

Usa el [entorno ML local](README.md) con Python 3.11. Desde la raíz del repositorio:

```powershell
.\apps\api\.venv-ml\Scripts\python.exe -m pip install -r apps/api/requirements-twin.txt
.\apps\api\.venv-ml\Scripts\python.exe scripts/serve_lung_twin.py
```

En otra terminal:

```powershell
cd apps/web
npm run dev -- --hostname 127.0.0.1
```

Abre <http://127.0.0.1:3000/demo/gemelo-pulmonar>. El procesador escucha en `127.0.0.1:8002` y guarda los derivados en `apps/api/.cache/lung-twin`. La estación usa alias locales. Usa un alias sin datos personales.

El checkpoint anatómico se puede preparar con `scripts/prepare_lung_demo.py --download-only`. Para la atribución v3-B, coloca los pesos correspondientes en `docs/modelo-v3-convnext-perikan/weights/`. La semilla 42 es la opción predeterminada. El ensamble usa las tres semillas.

| Archivo | SHA-256 |
| --- | --- |
| `v3b_convnext25d_flow_seed42.pth` | `a9a389d37e72d3dccbeb8a86ef1d50935af890d92db1c8421c3f46ef8dd5708f` |
| `v3b_convnext25d_flow_seed123.pth` | `959d774e8120e992d3fd8d6bf86493dcf46e51eafc37ab4a9e58d4dbfecb50f5` |
| `v3b_convnext25d_flow_seed2024.pth` | `1f70755fa2bbdc7316a0be9f71ee197ec85e32b473e0bb51aa1ec7a97168f775` |

La CLI permite preparar solo anatomía con `--anatomy-only`, o registrar una segunda TC con `--compare`. Puedes listar sus opciones con `scripts/prepare_lung_twin.py --help`.

## Verificación

```powershell
.\apps\api\.venv-ml\Scripts\python.exe -m pip install -r apps/api/requirements-twin-dev.txt
$env:PYTHONPATH = (Resolve-Path scripts).Path
.\apps\api\.venv-ml\Scripts\python.exe -m pytest scripts/tests/test_lung_twin.py -q
```

Si tienes la muestra pública CTChest convertida a NIfTI, puedes preparar su mapa de calor con `scripts/prepare_lung_twin.py --input samples/real-lung/CT-chest.nii.gz --assume-hu --case demo-v3-ctchest`.

Con los servicios activos y CTChest preparada con el alias `demo-v3-ctchest` y atribución, `scripts/check_lung_twin_browser.py` comprueba la estación en Chrome. El interruptor `--comparison` usa además el alias `ctchest-comparison`, generado con la misma muestra como control de alineación.
