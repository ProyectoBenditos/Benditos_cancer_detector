"""Patient-specific local lung visualization. Not a diagnostic device.

No cloud inference, synthetic predictions, invented lesions or measured physiology.
The static CT supports anatomy; HiResCAM is attribution; respiration is illustrative.
"""
import hashlib
import io
import json
from pathlib import Path
import time
import zipfile

import numpy as np
import pydicom
from scipy.ndimage import zoom

from app.services.ct_volume import CTVolume, read_ct
from app.ml.segmentation import CHECKPOINT_MD5, SEGMENTATION_VERSION, segment_lobes
from app.ml.runtime import ROOT, runtime
from app.ml.twin_geometry import surface, write_glb

VERSION = 'lung-twin-local-v1'
STRUCTURES = [
    (1, 'rul', 'Lóbulo superior derecho', '#3887e1'),
    (2, 'rml', 'Lóbulo medio derecho', '#28c364'),
    (3, 'rll', 'Lóbulo inferior derecho', '#f0a626'),
    (4, 'lul', 'Lóbulo superior izquierdo', '#50c6d3'),
    (5, 'lll', 'Lóbulo inferior izquierdo', '#9460d6'),
    (6, 'airway', 'Tráquea y vía aérea proximal', '#f2dfbc'),
    (7, 'artery', 'Arteria pulmonar proximal', '#df718d'),
]


def load_study(path: Path, *, assume_hu=False, allow_relaxed_dicom=False):
    """Accept a single series, ZIP or NIfTI. Reject ambiguous patient/series data.

    No patient identifier is returned in the public manifest. A salted-free digest
    here is ONLY an in-process equality check, never an anonymization mechanism.
    """
    warnings, identity = [], None
    if path.is_dir():
        buffer = io.BytesIO()
        with zipfile.ZipFile(buffer, 'w', zipfile.ZIP_DEFLATED) as archive:
            for item in sorted(path.rglob('*')):
                if item.is_file() and (item.suffix.lower() == '.dcm' or not item.suffix):
                    archive.writestr(f'slice_{len(archive.infolist()):05d}.dcm', item.read_bytes())
        data, filename = buffer.getvalue(), 'series.zip'
    else:
        data, filename = path.read_bytes(), path.name
    is_nifti = filename.lower().endswith(('.nii', '.nii.gz'))
    if is_nifti:
        if not assume_hu:
            raise ValueError('NIfTI no acredita unidades HU: confirme --assume-hu tras verificar su procedencia.')
        warnings.append('NIfTI: unidades HU confirmadas por el operador; no inferidas de la cabecera.')
        import nibabel as nib
        header = nib.load(path).header
        if header.get_xyzt_units()[0] == 'unknown':
            warnings.append('NIfTI sin unidad espacial declarada: se asume mm; verifique la conversión original.')
    else:
        from app.services.dicom_series import read_ct_series
        if filename.lower().endswith('.zip'):
            series = read_ct_series(data, max_uncompressed=1_500_000_000)
            datasets = [item[2] for item in series]
            # Validate orientation BEFORE read_ct constructs its affine.
        elif filename.lower().endswith('.dcm'):
            datasets = [pydicom.dcmread(io.BytesIO(data))]
        else:
            raise ValueError('Use una carpeta DICOM, ZIP de una sola serie CT o NIfTI.')
        patients, studies, frames = set(), set(), set()
        for ds in datasets:
            if str(getattr(ds, 'Modality', '')) != 'CT':
                raise ValueError('Solo se admiten series CT.')
            if any(value in str(getattr(ds, 'ImageType', '')).upper() for value in ('LOCALIZER', 'SCOUT')):
                raise ValueError('La serie contiene localizadores; seleccione solamente la serie axial.')
            for field in ('PatientID', 'StudyInstanceUID', 'ImageOrientationPatient', 'ImagePositionPatient',
                          'PixelSpacing', 'RescaleSlope', 'RescaleIntercept'):
                if not hasattr(ds, field):
                    if allow_relaxed_dicom and field in {'PatientID', 'StudyInstanceUID'}:
                        continue
                    raise ValueError(f'Geometría/identidad DICOM incompleta: falta {field}.')
            if str(getattr(ds, 'RescaleType', 'HU')).upper() not in {'HU', 'HU_MOD'}:
                if not allow_relaxed_dicom:
                    raise ValueError('La transformación de intensidades DICOM no declara HU.')
            orientation = np.asarray(ds.ImageOrientationPatient, dtype=float)
            spacing = np.asarray(ds.PixelSpacing, dtype=float)
            if orientation.shape != (6,) or not np.isfinite(orientation).all() or not np.allclose(
                    np.array([orientation[:3], orientation[3:]]) @ np.array([orientation[:3], orientation[3:]]).T,
                    np.eye(2), atol=1e-4):
                raise ValueError('La orientación DICOM no contiene dos ejes ortonormales válidos.')
            if spacing.shape != (2,) or not np.isfinite(spacing).all() or np.min(spacing) <= 0:
                raise ValueError('El espaciado DICOM debe ser finito y positivo.')
            if not np.isfinite([float(ds.RescaleSlope), float(ds.RescaleIntercept)]).all() or float(ds.RescaleSlope) <= 0:
                raise ValueError('La transformación a HU no es válida.')
            pid_val = str(getattr(ds, 'PatientID', '') or '')
            if pid_val:
                patients.add((pid_val, str(getattr(ds, 'IssuerOfPatientID', ''))))
            study_val = str(getattr(ds, 'StudyInstanceUID', '') or '')
            if study_val:
                studies.add(study_val)
            frame_val = str(getattr(ds, 'FrameOfReferenceUID', '') or '')
            if frame_val or not allow_relaxed_dicom:
                frames.add(frame_val)
        if allow_relaxed_dicom:
            if len(patients) > 1 or len(studies) > 1 or len(frames) > 1:
                raise ValueError('La entrada mezcla pacientes, estudios o marcos de referencia.')
            if not frames:
                warnings.append('Serie DICOM sin FrameOfReferenceUID explícito; verificada por serie e inclinación axial.')
            identity = next(iter(patients)) if patients else None
        else:
            if len(patients) != 1 or not next(iter(patients))[0] or len(studies) != 1 or len(frames) != 1:
                raise ValueError('La entrada mezcla pacientes, estudios o marcos de referencia.')
            identity = next(iter(patients))
    volume = read_ct(data, filename)
    if min(volume.spacing) <= 0 or not np.isfinite(volume.hu).all():
        raise ValueError('Espaciado o intensidades CT inválidas.')
    if volume.hu.min() > -500 or volume.hu.max() < -100:
        raise ValueError('Las intensidades no son compatibles con una TC pulmonar en HU.')
    if max(volume.spacing) > 3:
        warnings.append('Cortes gruesos: pueden perderse ramas pequeñas y detalles de superficie.')
    return volume, hashlib.sha256(data).hexdigest(), identity, warnings


def anatomy(volume, digest, update):
    key = hashlib.sha256(f'{digest}:{CHECKPOINT_MD5}:{SEGMENTATION_VERSION}:thoracic:origin-v1'.encode()).hexdigest()
    cache = ROOT / 'apps/api/.cache/twin-anatomy' / f'{key}.npz'
    if cache.exists():
        with np.load(cache, allow_pickle=False) as saved:
            labels = saved['labels']
            metadata = json.loads(str(saved['metadata'].item()))
        if labels.shape == volume.hu.shape:
            update('Reutilizando segmentación anatómica verificada por hash')
            return labels, metadata
    update('MONAI: segmentando lóbulos, tráquea y arteria pulmonar')
    labels, metadata = segment_lobes(volume, include_thoracic=True)
    cache.parent.mkdir(parents=True, exist_ok=True)
    temporary = cache.with_suffix('.tmp')
    with temporary.open('wb') as stream:
        np.savez_compressed(stream, labels=labels, metadata=json.dumps(metadata))
    temporary.replace(cache)
    return labels, metadata


def mesh_layers(labels, spacing, output, *, prefix=''):
    layers = []
    for value, name, title, color in STRUCTURES:
        mask = labels == value
        if not mask.any():
            continue
        mesh, stats = surface(mask, spacing, reduction=0.5 if value >= 6 else 0.75)
        if mesh is None:
            continue
        file = f'{prefix}{name}.glb'
        write_glb(mesh, output / file)
        layers.append({'id': f'{prefix}{name}', 'name': title, 'color': color, 'url': file,
                       'group': 'comparison' if prefix else 'anatomy', 'label': value,
                       'volume_ml': round(float(mask.sum()*np.prod(spacing)/1000), 2), **stats})
    return layers


def prepare_twin(path, output, *, assume_hu=False, features=None, comparison=None,
                 same_patient=False, with_ai=True, model_mode='legacy', ensemble=False,
                 allow_relaxed_dicom=False, update=lambda text: None):
    started = time.monotonic()
    output.mkdir(parents=True, exist_ok=True)
    # A failed regeneration must not leave a manifest pointing to mixed runs.
    (output / 'manifest.json').unlink(missing_ok=True)
    update('Validando geometría, paciente e intensidades')
    volume, digest, identity, warnings = load_study(path, assume_hu=assume_hu, allow_relaxed_dicom=allow_relaxed_dicom)
    labels, segmentation = anatomy(volume, digest, update)
    if not np.any((labels >= 1) & (labels <= 5)):
        raise ValueError('La segmentación no encontró soporte pulmonar.')
    update('Extrayendo, suavizando y simplificando superficies')
    layers = mesh_layers(labels, volume.spacing, output)
    prediction, attribution, peak = None, None, None
    native_heat = None
    nodule_detections, nodule_detector_meta, hotspots, lung_summary = [], None, [], None
    if with_ai:
        lung_support = (labels >= 1) & (labels <= 5)
        if model_mode == 'v3':
            from app.ml.v3_inference import v3_runtime
            v3_out = v3_runtime().predict_volume_3d(
                volume.hu, lung_support, ensemble=ensemble, update=update
            )
            prediction = v3_out['prediction']
            native_heat = v3_out['native_heat'] * lung_support
            attribution = v3_out['attribution']
        else:
            engine = runtime()
            supplied = features or {}
            # Explicitly document imputation; no radiologist features are fabricated.
            from PIL import Image
            center = len(volume.hu)//2
            buf = io.BytesIO()
            gray = ((np.clip(volume.hu[center], -1350, 150)+1350)/1500*255).astype(np.uint8)
            Image.fromarray(gray).save(buf, format='PNG')
            result = engine.predict(buf.getvalue(), 'keyframe.png', supplied)
            prediction = {key: result[key] for key in ('score', 'nivel_riesgo', 'modelo_version')}
            prediction.update(source_slice_index=center, source_slice_count=len(volume.hu),
                              scope='single central slice; not a whole-study cancer probability',
                              clinical_features='operator_supplied' if supplied else 'training_mean_imputation')
            native_heat = np.zeros(volume.hu.shape, dtype=np.float32)
            slices = np.flatnonzero(np.any(lung_support, axis=(1, 2)))
            for count, index in enumerate(slices):
                if count % 10 == 0:
                    update(f'HiResCAM real: corte pulmonar {count+1}/{len(slices)}')
                gray = ((np.clip(volume.hu[index], -1350, 150)+1350)/1500*255).astype(np.uint8)
                native_heat[index], _score, native_shapes = engine.slice_cam(gray, supplied)
            native_heat *= lung_support
            attribution = {'method': 'HiResCAM', 'scope': 'neural fusion logit, independent 2D slices',
                           'normalization': 'global maximum inside lung support', 'is_tumor_segmentation': False,
                           'weights_sha256': engine.hashes, 'native_layer_shapes': native_shapes,
                           'threshold': 0.6, 'positive_activation': False}
        maximum = float(native_heat.max())
        if maximum > 0:
            native_heat /= maximum
            z, y, x = [int(v) for v in np.unravel_index(native_heat.argmax(), native_heat.shape)]
            peak = {'position_mm': [x*volume.spacing[2], y*volume.spacing[1], z*volume.spacing[0]],
                    'source_voxel': [x, y, z], 'label': 'Pico de activación HiResCAM',
                    'is_lesion_detection': False}
            # Attribution is not an anatomical surface: retain its isovalue rather
            # than rounding thin independent-slice activations with a smoothing filter.
            mesh, stats = surface(native_heat, volume.spacing, level=0.6, reduction=0.7, smooth_surface=False)
            if mesh is not None:
                write_glb(mesh, output/'activation.glb')
                layers.append({'id': 'activation', 'name': 'Activación HiResCAM ≥ 0,60', 'color': '#d4004f',
                               'url': 'activation.glb', 'group': 'activation', **stats})
            attribution['positive_activation'] = True

        from app.ml.nodule_detector import compute_clinical_analytics, detect_nodules_3d
        raw_detections, nodule_detector_meta = detect_nodules_3d(volume, labels, update=update)
        if nodule_detector_meta.get('warning'):
            warnings.append(nodule_detector_meta['warning'])
        analytics = compute_clinical_analytics(volume, labels, native_heat, raw_detections, structures=STRUCTURES)
        nodule_detections = analytics['nodule_detections']
        hotspots = analytics['hotspots']
        lung_summary = analytics['lung_summary']
    else:
        from app.ml.nodule_detector import compute_clinical_analytics
        analytics = compute_clinical_analytics(volume, labels, None, [], structures=STRUCTURES)
        lung_summary = analytics['lung_summary']
    from app.ml.twin_details import export_exploration
    update('Preparando navegación continua y planos a resolución nativa')
    exploration = export_exploration(volume, labels, native_heat, output)
    registration = None
    if comparison:
        from app.ml.twin_registration import register_studies
        moving, moving_digest, moving_identity, moving_warnings = load_study(comparison, assume_hu=assume_hu)
        if identity is not None and moving_identity is not None and identity != moving_identity:
            raise ValueError('Los estudios DICOM no corresponden al mismo paciente.')
        if (identity is None or moving_identity is None) and not same_patient:
            raise ValueError('Confirme --same-patient: NIfTI no permite verificar identidad del paciente.')
        moving_labels, _metadata = anatomy(moving, moving_digest, update)
        update('Registrando el segundo estudio con SimpleITK')
        _aligned, aligned_labels, registration, transform = register_studies(volume, moving, labels, moving_labels)
        import SimpleITK as sitk
        sitk.WriteTransform(transform, str(output/'registration.tfm'))
        layers.extend(mesh_layers(aligned_labels, volume.spacing, output, prefix='followup-'))
        warnings.extend(moving_warnings)
        if registration['quality'] == 'unreliable':
            warnings.append('Registro no fiable según controles exploratorios: revise la superposición manualmente.')
    warnings += ['Máscara MONAI de 3 mm: tráquea y arteria proximal; no recupera árboles distales.',
                 'La malla se cierra artificialmente en los bordes de la TC y puede perder detalle al simplificarse.',
                 'Una TC estática no mide ventilación, perfusión ni movimiento respiratorio.',
                 'HiResCAM explica contribuciones del componente neuronal; no detecta ni delimita tumores.']
    manifest = {'version': VERSION, 'purpose': 'Herramienta local de visualización, no dispositivo de diagnóstico',
                'source_sha256': digest, 'shape_zyx': list(volume.hu.shape), 'spacing_zyx_mm': list(volume.spacing),
                'origin_ras_mm': list(volume.origin_ras), 'coordinate_space': 'local LPS mm, column/row/slice',
                'extent_xyz_mm': [(n-1)*s for n,s in zip(volume.hu.shape[::-1],volume.spacing[::-1])],
                'segmentation': segmentation, 'layers': layers, 'prediction': prediction,
                'attribution': attribution, 'peak_activation': peak,
                'nodule_detections': nodule_detections,
                'nodule_detector_meta': nodule_detector_meta,
                'hotspots': hotspots,
                'lung_summary': lung_summary,
                'registration': registration,
                'exploration': exploration,
                'motion': {'mode': 'illustrative_only', 'patient_specific_physiology': False},
                'warnings': warnings, 'duration_seconds': round(time.monotonic()-started, 2)}
    (output/'manifest.tmp').write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding='utf-8')
    (output/'manifest.tmp').replace(output/'manifest.json')
    update('Gemelo listo para explorar en local')
    return manifest
