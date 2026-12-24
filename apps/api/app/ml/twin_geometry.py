"""Local visualization geometry, in millimetres. Never a diagnostic device.

Flying Edges extracts the patient-specific surface; windowed sinc smooths it and
quadric decimation reduces triangles. Original masks remain the measurement source.
"""
import json
from pathlib import Path
import struct

import numpy as np
from vtkmodules.util.numpy_support import numpy_to_vtk, vtk_to_numpy
from vtkmodules.vtkCommonDataModel import vtkImageData
from vtkmodules.vtkFiltersCore import (vtkFlyingEdges3D, vtkPolyDataNormals,
                                      vtkQuadricDecimation, vtkWindowedSincPolyDataFilter)
from vtkmodules.vtkFiltersModeling import vtkHausdorffDistancePointSetFilter


def surface(values, spacing, level=0.5, reduction=0.75, *, smooth_surface=True):
    """Array [slice,row,column] -> mesh [column,row,slice] in physical mm.

    A zero padding closes structures at scan boundaries. Such boundaries are
    artificial closures, documented in the manifest. Fine anatomy is not recovered
    by interpolating a 3 mm segmentation.
    """
    values = np.pad(np.asarray(values, dtype=np.float32), 1)
    image = vtkImageData()
    image.SetDimensions(*values.shape[::-1])
    image.SetSpacing(*spacing[::-1])
    image.SetOrigin(*(-np.asarray(spacing[::-1])))
    image.GetPointData().SetScalars(numpy_to_vtk(values.ravel(), deep=True))
    contour = vtkFlyingEdges3D()
    contour.SetInputData(image)
    contour.SetValue(0, level)
    contour.Update()
    original = contour.GetOutput()
    if original.GetNumberOfPoints() == 0:
        return None, None
    smooth = vtkWindowedSincPolyDataFilter()
    smooth.SetInputData(original)
    smooth.SetNumberOfIterations(15)
    smooth.SetPassBand(0.1)
    smooth.BoundarySmoothingOff()
    smooth.FeatureEdgeSmoothingOff()
    smooth.NormalizeCoordinatesOn()
    smooth.Update()
    decimate = vtkQuadricDecimation()
    if smooth_surface:
        decimate.SetInputConnection(smooth.GetOutputPort())
    else:
        decimate.SetInputData(original)
    decimate.SetTargetReduction(reduction)
    decimate.VolumePreservationOn()
    decimate.Update()
    normals = vtkPolyDataNormals()
    normals.SetInputConnection(decimate.GetOutputPort())
    normals.SplittingOff()
    normals.ConsistencyOn()
    normals.AutoOrientNormalsOn()
    normals.Update()
    mesh = normals.GetOutput()
    distance = vtkHausdorffDistancePointSetFilter()
    distance.SetInputData(0, original)
    distance.SetInputData(1, mesh)
    distance.SetTargetDistanceMethodToPointToCell()
    distance.Update()
    tolerance = max(1.0, float(max(spacing)))
    if distance.GetHausdorffDistance() > tolerance:
        # Preserve shape over a requested polygon budget. Sharp/thin structures
        # may need the full contour; never silently accept excessive distortion.
        normals.SetInputData(original)
        normals.Update()
        mesh = normals.GetOutput()
        distance.SetInputData(1, mesh)
        distance.Update()
    return mesh, {"original_triangles": original.GetNumberOfCells(),
                  "triangles": mesh.GetNumberOfCells(),
                  "surface_vertex_distance_mm": round(distance.GetHausdorffDistance(), 3),
                  "maximum_allowed_deviation_mm": tolerance,
                  "distance_scope": "symmetric vertex-to-opposite-surface distance, measured in mm"}


def write_glb(mesh, path: Path):
    """Small glTF 2.0 binary exporter; no remote assets or patient metadata."""
    arrays = [np.asarray(vtk_to_numpy(mesh.GetPoints().GetData()), dtype='<f4'),
              np.asarray(vtk_to_numpy(mesh.GetPointData().GetNormals()), dtype='<f4'),
              np.asarray(vtk_to_numpy(mesh.GetPolys().GetData()).reshape(-1, 4)[:, 1:], dtype='<u4').ravel()]
    views, accessors, chunks, offset = [], [], [], 0
    for index, values in enumerate(arrays):
        blob = values.tobytes()
        views.append({"buffer": 0, "byteOffset": offset, "byteLength": len(blob),
                      "target": 34963 if index == 2 else 34962})
        accessor = {"bufferView": index, "componentType": 5125 if index == 2 else 5126,
                    "count": len(values), "type": "SCALAR" if index == 2 else "VEC3"}
        if index == 0:
            accessor.update(min=values.min(0).tolist(), max=values.max(0).tolist())
        accessors.append(accessor)
        chunks.append(blob)
        offset += len(blob)
    binary = b''.join(chunks)
    doc = {"asset": {"version": "2.0", "generator": "OncoScan local visualization"},
           "buffers": [{"byteLength": len(binary)}], "bufferViews": views, "accessors": accessors,
           "meshes": [{"primitives": [{"attributes": {"POSITION": 0, "NORMAL": 1}, "indices": 2}]}],
           "nodes": [{"mesh": 0}], "scenes": [{"nodes": [0]}], "scene": 0}
    encoded = json.dumps(doc, separators=(',', ':')).encode()
    encoded += b' ' * (-len(encoded) % 4)
    binary += b'\0' * (-len(binary) % 4)
    total = 12 + 8 + len(encoded) + 8 + len(binary)
    path.write_bytes(struct.pack('<III', 0x46546C67, 2, total) +
                     struct.pack('<II', len(encoded), 0x4E4F534A) + encoded +
                     struct.pack('<II', len(binary), 0x004E4942) + binary)
