"""Continuous attribution preview and on-demand native CT planes.

Overview textures are reduced for navigation. Native planes remain at acquisition
resolution; zoom never reconstructs missing anatomy or increases CAM resolution.
All three planes use the SAME source voxel convention as the meshes.
"""
import io
from pathlib import Path

import numpy as np
from PIL import Image
from scipy.ndimage import zoom

from app.services.ct_volume import pack_atlas

PALETTE_STOPS = np.array([0, .25, .5, .75, 1], dtype=np.float32)
PALETTE_RGB = np.array([[27, 62, 159], [0, 167, 192], [112, 207, 114],
                       [255, 196, 43], [212, 0, 79]], dtype=np.float32)


def heat_rgba(values, support):
    """Relative attribution colors, not malignancy probabilities."""
    values = np.clip(np.asarray(values, dtype=np.float32)/255, 0, 1)
    rgba = np.zeros((*values.shape, 4), dtype=np.uint8)
    for component in range(3):
        rgba[..., component] = np.interp(values, PALETTE_STOPS, PALETTE_RGB[:, component]).astype(np.uint8)
    rgba[..., 3] = np.where(support & (values > .01), np.clip(values*1.5+.15, 0, 1)*255, 0).astype(np.uint8)
    return rgba


def export_exploration(volume, labels, heat, output: Path):
    """Publish GPU previews plus PRIVATE memory-mappable native arrays."""
    np.save(output/'_ct.npy', volume.hu.astype(np.float32), allow_pickle=False)
    np.save(output/'_labels.npy', labels.astype(np.uint8), allow_pickle=False)
    if heat is not None:
        native_heat = np.clip(heat*255, 0, 255).astype(np.uint8)
        np.save(output/'_heat.npy', native_heat, allow_pickle=False)
    else:
        (output/'_heat.npy').unlink(missing_ok=True)
        (output/'heat-preview.png').unlink(missing_ok=True)
    target = tuple(min(n, 192) for n in labels.shape)
    factors = tuple(new/old for new, old in zip(target, labels.shape))
    preview_labels = zoom(labels, factors, order=0, prefilter=False).astype(np.uint8)
    preview_labels[(preview_labels < 1) | (preview_labels > 5)] = 0
    pack_atlas(preview_labels).save(output/'lung-labels-preview.png')
    if heat is not None:
        preview_heat = zoom(native_heat, factors, order=1, prefilter=False)
        preview_heat[preview_labels == 0] = 0
        pack_atlas(preview_heat).save(output/'heat-preview.png')
    return {'labels_atlas': 'lung-labels-preview.png',
            'heatmap_atlas': 'heat-preview.png' if heat is not None else None,
            'preview_shape_zyx': list(target), 'native_shape_zyx': list(volume.hu.shape),
            'detail_available': True, 'heatmap_available': heat is not None,
            'scalar_encoding': 'uint8_global_normalized_attribution',
            'hu_window': [-1350, 150], 'color_scale': 'relative_neural_attribution_not_probability'}


def native_plane(array, axis, index):
    dimension = {'axial': 0, 'coronal': 1, 'sagittal': 2}.get(axis)
    if dimension is None or not 0 <= index < array.shape[dimension]:
        raise ValueError('Plano o índice fuera del estudio.')
    if axis == 'axial':
        return np.asarray(array[index, :, :])
    if axis == 'coronal':
        return np.asarray(array[::-1, index, :])  # superior at the top
    return np.asarray(array[::-1, :, index])


def detail_png(directory: Path, axis: str, index: int, kind: str, expected_shape):
    """Do not serve source arrays. Read only the requested plane via mmap."""
    if kind not in {'ct', 'ct_mediastinum', 'heat'}:
        raise ValueError('Capa no permitida.')
    root = directory.resolve()
    def read(name):
        path = (directory/name).resolve()
        if path.parent != root:
            raise ValueError('Derivado fuera del estudio.')
        values = np.load(path, mmap_mode='r', allow_pickle=False)
        if list(values.shape) != list(expected_shape) or values.ndim != 3:
            raise ValueError('El derivado no comparte la rejilla del estudio.')
        return values
    if kind == 'ct':
        hu = native_plane(read('_ct.npy'), axis, index)
        pixels = np.clip((hu+1350)/1500*255, 0, 255).astype(np.uint8)
    elif kind == 'ct_mediastinum':
        hu = native_plane(read('_ct.npy'), axis, index)
        # Mediastinal / soft-tissue window: WL=40 HU, WW=400 HU -> [-160, 240]
        pixels = np.clip((hu+160)/400*255, 0, 255).astype(np.uint8)
    else:
        scalar = native_plane(read('_heat.npy'), axis, index)
        labels = native_plane(read('_labels.npy'), axis, index)
        pixels = heat_rgba(scalar, (labels >= 1) & (labels <= 5))
    stream = io.BytesIO()
    Image.fromarray(pixels).save(stream, format='PNG')
    return stream.getvalue()


LOBE_NAMES = {
    0: 'Fuera de máscara pulmonar',
    1: 'Lóbulo superior derecho',
    2: 'Lóbulo medio derecho',
    3: 'Lóbulo inferior derecho',
    4: 'Lóbulo superior izquierdo',
    5: 'Lóbulo inferior izquierdo',
    6: 'Tráquea y vía aérea proximal',
    7: 'Arteria pulmonar proximal',
}


def classify_hu_profile(values: np.ndarray) -> dict:
    """Compute real attenuation distribution inside a HU neighborhood."""
    flat = np.asarray(values, dtype=np.float32)
    flat = flat[np.isfinite(flat)]
    if flat.size == 0:
        return {
            'mean_hu': 0.0, 'median_hu': 0.0, 'p90_hu': 0.0,
            'solid_pct': 0.0, 'ggo_pct': 0.0, 'air_pct': 0.0,
            'composition_label': 'Sin datos',
        }
    solid_pct = float(np.mean(flat > -100.0) * 100.0)
    ggo_pct = float(np.mean((flat >= -750.0) & (flat <= -100.0)) * 100.0)
    air_pct = float(np.mean(flat < -750.0) * 100.0)
    if solid_pct >= 60.0:
        label = 'Sólido'
    elif solid_pct >= 15.0 and ggo_pct >= 15.0:
        label = 'Mixto / Subsólido'
    elif ggo_pct >= 30.0:
        label = 'Vidrio deslustrado (GGO)'
    elif air_pct >= 70.0:
        label = 'Parénquima / Aire'
    else:
        label = 'Subsólido leve'
    return {
        'mean_hu': round(float(np.mean(flat)), 1),
        'median_hu': round(float(np.median(flat)), 1),
        'p90_hu': round(float(np.percentile(flat, 90)), 1),
        'solid_pct': round(solid_pct, 1),
        'ggo_pct': round(ggo_pct, 1),
        'air_pct': round(air_pct, 1),
        'composition_label': label,
    }


def probe_voxel(directory: Path, x: int, y: int, z: int, expected_shape, spacing_zyx_mm) -> dict:
    """Instant mmap-based HU probe at voxel [x, y, z] with 5 mm spherical neighborhood."""
    depth, rows, cols = [int(v) for v in expected_shape]
    if not (0 <= z < depth and 0 <= y < rows and 0 <= x < cols):
        raise ValueError('Vóxel fuera del volumen.')
    root = directory.resolve()
    ct_path = (directory / '_ct.npy').resolve()
    lbl_path = (directory / '_labels.npy').resolve()
    if ct_path.parent != root or lbl_path.parent != root:
        raise ValueError('Derivado fuera del estudio.')
    ct = np.load(ct_path, mmap_mode='r', allow_pickle=False)
    labels = np.load(lbl_path, mmap_mode='r', allow_pickle=False)
    if list(ct.shape) != [depth, rows, cols] or list(labels.shape) != [depth, rows, cols]:
        raise ValueError('El derivado no comparte la rejilla del estudio.')

    sz, sy, sx = [float(v) for v in spacing_zyx_mm]
    radius_mm = 5.0
    rz = max(1, int(np.ceil(radius_mm / max(sz, 1e-3))))
    ry = max(1, int(np.ceil(radius_mm / max(sy, 1e-3))))
    rx = max(1, int(np.ceil(radius_mm / max(sx, 1e-3))))
    z0, z1 = max(0, z - rz), min(depth, z + rz + 1)
    y0, y1 = max(0, y - ry), min(rows, y + ry + 1)
    x0, x1 = max(0, x - rx), min(cols, x + rx + 1)
    zz, yy, xx = np.ogrid[z0:z1, y0:y1, x0:x1]
    sphere = ((zz - z) * sz) ** 2 + ((yy - y) * sy) ** 2 + ((xx - x) * sx) ** 2 <= radius_mm ** 2
    patch = np.asarray(ct[z0:z1, y0:y1, x0:x1], dtype=np.float32)
    profile = classify_hu_profile(patch[sphere])
    lbl = int(labels[z, y, x])
    return {
        'voxel': [x, y, z],
        'voxel_hu': round(float(ct[z, y, x]), 1),
        'lobe_id': lbl,
        'lobe_name': LOBE_NAMES.get(lbl, f'Estructura {lbl}'),
        'radius_mm': radius_mm,
        **profile,
    }
