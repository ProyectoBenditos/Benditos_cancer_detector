"""Loopback server for generated local twin artifacts and local MONAI + v3 uploads.

Only local Next.js origins (localhost:3000 / 127.0.0.1:3000) may interact through
a browser. Do not expose publicly.
"""
from email.parser import BytesParser
from email.policy import default as email_default_policy
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import json
import re
import shutil
import sys
import threading
from urllib.parse import parse_qs, unquote, urlsplit
import uuid

ROOT = Path(__file__).resolve().parents[1] / 'apps/api/.cache/lung-twin'
UPLOADS_TMP = Path(__file__).resolve().parents[1] / 'apps/api/.cache/lung-twin-uploads'
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'apps/api'))
ORIGINS = {'http://localhost:3000', 'http://127.0.0.1:3000'}

JOBS_LOCK = threading.Lock()
JOBS: dict[str, dict] = {}


def _sanitize_alias(raw: str | None) -> str:
    cleaned = re.sub(r'[^a-zA-Z0-9_-]+', '-', (raw or '').strip()).strip('-_')
    if not cleaned:
        cleaned = f'estudio-{uuid.uuid4().hex[:12]}'
    return cleaned[:64]


def _parse_multipart(content_type: str, body: bytes) -> tuple[dict[str, str], list[tuple[str, bytes]]]:
    raw_msg = b'Content-Type: ' + content_type.encode('latin-1') + b'\r\nMIME-Version: 1.0\r\n\r\n' + body
    msg = BytesParser(policy=email_default_policy).parsebytes(raw_msg)
    if not msg.is_multipart():
        raise ValueError('Se esperaba multipart/form-data.')
    fields: dict[str, str] = {}
    files: list[tuple[str, bytes]] = []
    for part in msg.iter_parts():
        name = part.get_param('name', header='content-disposition')
        if not name:
            continue
        filename = part.get_filename()
        payload = part.get_payload(decode=True) or b''
        if filename:
            safe_name = Path(filename).name
            if safe_name:
                files.append((safe_name, payload))
        else:
            fields[name] = payload.decode('utf-8', errors='replace')
    return fields, files


def _run_upload_job(
    job_id: str,
    input_path: Path,
    tmp_dir: Path,
    alias: str,
    *,
    assume_hu: bool,
    model_mode: str,
    ensemble: bool,
):
    def update(message: str):
        with JOBS_LOCK:
            if job_id in JOBS:
                JOBS[job_id]['message'] = message

    try:
        from app.ml.twin_pipeline import prepare_twin

        manifest = prepare_twin(
            input_path,
            ROOT / alias,
            assume_hu=assume_hu,
            model_mode=model_mode,
            ensemble=ensemble,
            allow_relaxed_dicom=True,
            update=update,
        )
        with JOBS_LOCK:
            JOBS[job_id].update({
                'status': 'done',
                'message': 'Gemelo 3D listo para explorar.',
                'duration_seconds': manifest.get('duration_seconds'),
                'score': (manifest.get('prediction') or {}).get('score'),
                'modelo_version': (manifest.get('prediction') or {}).get('modelo_version'),
            })
    except Exception as exc:
        with JOBS_LOCK:
            JOBS[job_id].update({
                'status': 'error',
                'message': 'Error procesando el estudio CT.',
                'error': str(exc),
            })
    finally:
        shutil.rmtree(tmp_dir, ignore_errors=True)


class Handler(SimpleHTTPRequestHandler):
    def _check_loopback(self) -> bool:
        if self.headers.get('Host') not in {'localhost:8002', '127.0.0.1:8002'}:
            self.send_error(403)
            return False
        origin = self.headers.get('Origin')
        if origin and origin not in ORIGINS:
            self.send_error(403)
            return False
        return True

    def _send_json(self, code: int, payload: dict):
        body = json.dumps(payload, ensure_ascii=False).encode('utf-8')
        self.send_response(code)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        if not self._check_loopback():
            return
        self.send_response(204)
        self.send_header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type')
        self.end_headers()

    def do_GET(self):
        if not self._check_loopback():
            return
        route = unquote(urlsplit(self.path).path)

        if route == '/api/cases':
            cases = []
            if ROOT.exists():
                for child in sorted(ROOT.iterdir()):
                    manifest_path = child / 'manifest.json'
                    if child.is_dir() and manifest_path.is_file():
                        try:
                            meta = json.loads(manifest_path.read_text(encoding='utf-8'))
                            pred = meta.get('prediction') or {}
                            cases.append({
                                'alias': child.name,
                                'shape_zyx': meta.get('shape_zyx'),
                                'score': pred.get('score'),
                                'modelo_version': pred.get('modelo_version'),
                            })
                        except Exception:
                            cases.append({'alias': child.name})
            self._send_json(200, {'cases': cases})
            return

        job_match = re.fullmatch(r'/api/jobs/([a-f0-9-]{8,64})', route)
        if job_match:
            job_id = job_match.group(1)
            with JOBS_LOCK:
                job = JOBS.get(job_id, {}).copy()
            if not job:
                self._send_json(404, {'error': 'Trabajo no encontrado.'})
                return
            self._send_json(200, job)
            return

        probe = re.fullmatch(r'/([a-zA-Z0-9_-]{1,64})/probe', route)
        if probe:
            case = probe.group(1)
            directory = (ROOT / case).resolve()
            if not directory.is_relative_to(ROOT.resolve()):
                self.send_error(404)
                return
            try:
                qs = parse_qs(urlsplit(self.path).query)
                x = int(qs['x'][0])
                y = int(qs['y'][0])
                z = int(qs['z'][0])
                manifest = json.loads((directory / 'manifest.json').read_text(encoding='utf-8'))
                exploration = manifest.get('exploration') or {}
                if not exploration.get('detail_available'):
                    raise ValueError('Detalle no disponible.')
                from app.ml.twin_details import probe_voxel
                result = probe_voxel(directory, x, y, z, manifest['shape_zyx'], manifest['spacing_zyx_mm'])
                self._send_json(200, result)
            except (KeyError, ValueError, OSError):
                self._send_json(400, {'error': 'Coordenadas de vóxel inválidas o estudio no disponible.'})
            return

        detail = re.fullmatch(r'/([a-zA-Z0-9_-]{1,64})/detail/(axial|coronal|sagittal)/(\d{1,5})/(ct|ct_mediastinum|heat)\.png', route)
        if detail:
            case, axis, index, kind = detail.groups()
            directory = (ROOT / case).resolve()
            if not directory.is_relative_to(ROOT.resolve()):
                self.send_error(404)
                return
            try:
                manifest = json.loads((directory / 'manifest.json').read_text(encoding='utf-8'))
                exploration = manifest.get('exploration') or {}
                if not exploration.get('detail_available') or (kind == 'heat' and not exploration.get('heatmap_available')):
                    raise ValueError('Detalle no disponible.')
                from app.ml.twin_details import detail_png
                content = detail_png(directory, axis, int(index), kind, manifest['shape_zyx'])
                self.send_response(200)
                self.send_header('Content-Type', 'image/png')
                self.send_header('Content-Length', str(len(content)))
                self.end_headers()
                self.wfile.write(content)
            except (ConnectionAbortedError, ConnectionResetError, BrokenPipeError):
                pass
            except (ValueError, KeyError, OSError):
                self.send_error(404)
            return
        path = (ROOT / unquote(urlsplit(self.path).path).lstrip('/')).resolve()
        if (not path.is_relative_to(ROOT.resolve()) or not path.is_file() or
                (path.name != 'manifest.json' and not re.fullmatch('[a-zA-Z0-9_-]+\\.glb', path.name)
                 and path.name not in {'heat-preview.png', 'lung-labels-preview.png'})
                or len(path.relative_to(ROOT).parts) != 2):
            self.send_error(404)
            return
        try:
            super().do_GET()
        except (ConnectionAbortedError, ConnectionResetError, BrokenPipeError):
            pass  # Browser cancellation is normal; do not print artifact paths.

    def do_POST(self):
        if not self._check_loopback():
            return
        route = unquote(urlsplit(self.path).path)
        if route != '/api/upload':
            self.send_error(404)
            return
        try:
            length = int(self.headers.get('Content-Length', '0'))
        except ValueError:
            self._send_json(400, {'error': 'Content-Length inválido.'})
            return
        if length <= 0 or length > 600 * 1024 * 1024:
            self._send_json(400, {'error': 'Tamaño de carga inválido (máximo 600 MB en local).'})
            return
        content_type = self.headers.get('Content-Type', '')
        body = self.rfile.read(length)
        try:
            fields, files = _parse_multipart(content_type, body)
        except Exception as exc:
            self._send_json(400, {'error': f'No se pudo leer la subida: {exc}'})
            return
        if not files:
            self._send_json(400, {'error': 'Seleccione al menos un archivo .dcm, .zip, .nii o .nii.gz.'})
            return

        volume_files = [name for name, _ in files if name.lower().endswith(('.zip', '.nii', '.nii.gz'))]
        if volume_files and len(files) != 1:
            self._send_json(400, {'error': 'Suba un solo ZIP o NIfTI, o seleccione juntos los DICOM de una sola serie.'})
            return
        assume_hu = fields.get('assume_hu', 'false').lower() in {'true', '1', 'yes', 'on'}
        if volume_files and volume_files[0].lower().endswith(('.nii', '.nii.gz')) and not assume_hu:
            self._send_json(400, {'error': 'Confirme que las intensidades del NIfTI están en unidades Hounsfield (HU).'})
            return

        job_id = str(uuid.uuid4())
        alias = _sanitize_alias(fields.get('alias'))
        model_mode = fields.get('model_mode', 'v3')
        if model_mode not in {'v3', 'legacy'}:
            model_mode = 'v3'
        ensemble = fields.get('ensemble', 'false').lower() in {'true', '1', 'yes', 'on'}

        tmp_dir = UPLOADS_TMP / job_id
        tmp_dir.mkdir(parents=True, exist_ok=True)
        saved_paths: list[Path] = []
        for idx, (fname, data) in enumerate(files):
            safe_fname = f'{idx:04d}_{Path(fname).name}' if len(files) > 1 and not fname.lower().endswith(('.zip', '.nii', '.nii.gz')) else Path(fname).name
            dest = (tmp_dir / safe_fname).resolve()
            if not dest.is_relative_to(tmp_dir.resolve()):
                continue
            dest.write_bytes(data)
            saved_paths.append(dest)

        if not saved_paths:
            shutil.rmtree(tmp_dir, ignore_errors=True)
            self._send_json(400, {'error': 'No se recibieron archivos válidos.'})
            return

        if len(saved_paths) == 1 and saved_paths[0].name.lower().endswith(('.zip', '.nii', '.nii.gz')):
            input_path = saved_paths[0]
        else:
            # Múltiples DICOMs o archivo único .dcm: pasar la carpeta para ensamblar la serie
            input_path = tmp_dir

        with JOBS_LOCK:
            alias_in_use = (ROOT / alias / 'manifest.json').is_file() or any(
                job['alias'].casefold() == alias.casefold() and job['status'] == 'running'
                for job in JOBS.values()
            )
            if not alias_in_use:
                JOBS[job_id] = {
                    'job_id': job_id,
                    'alias': alias,
                    'status': 'running',
                    'message': 'Iniciando procesamiento local MONAI + Modelo v3…',
                    'error': None,
                }
        if alias_in_use:
            shutil.rmtree(tmp_dir, ignore_errors=True)
            self._send_json(409, {'error': 'Este alias ya pertenece a otro estudio. Escriba uno nuevo o deje el campo vacío.'})
            return

        worker = threading.Thread(
            target=_run_upload_job,
            args=(job_id, input_path, tmp_dir, alias),
            kwargs={'assume_hu': assume_hu, 'model_mode': model_mode, 'ensemble': ensemble},
            daemon=True,
        )
        worker.start()
        self._send_json(202, {'job_id': job_id, 'alias': alias, 'status': 'running'})

    def do_HEAD(self):
        self.send_error(405)

    def list_directory(self, path):
        self.send_error(403)

    def end_headers(self):
        origin = self.headers.get('Origin')
        if origin in ORIGINS:
            self.send_header('Access-Control-Allow-Origin', origin)
        self.send_header('Cache-Control', 'private, no-store')
        self.send_header('Vary', 'Origin')
        self.send_header('X-Content-Type-Options', 'nosniff')
        super().end_headers()

    def log_message(self, format, *args):
        pass  # Avoid logging filenames or study aliases.


if __name__ == '__main__':
    ROOT.mkdir(parents=True, exist_ok=True)
    UPLOADS_TMP.mkdir(parents=True, exist_ok=True)
    print('Artefactos locales en http://127.0.0.1:8002 — solo lectura, subida local MONAI + v3 y loopback', flush=True)
    ThreadingHTTPServer(('127.0.0.1', 8002), partial(Handler, directory=str(ROOT))).serve_forever()
