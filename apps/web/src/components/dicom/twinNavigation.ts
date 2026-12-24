import type { TwinManifest } from "./twinClient";

export type TwinPoint = [number, number, number]; // source voxel [column,row,slice]
export type TwinSelection = { voxel: TwinPoint; layerId: string; name: string };
export type TwinAxis = "axial" | "coronal" | "sagittal";

export function clampVoxel(point: TwinPoint, shape: TwinPoint): TwinPoint {
  return point.map((n, axis) => Math.max(0, Math.min(shape[2-axis]-1, Math.round(n)))) as TwinPoint;
}
export function pointToVoxel(pointMm: TwinPoint, manifest: TwinManifest): TwinPoint {
  return clampVoxel(pointMm.map((n, i) => n/manifest.spacing_zyx_mm[2-i]) as TwinPoint, manifest.shape_zyx);
}
export function voxelToPoint(point: TwinPoint, manifest: TwinManifest): TwinPoint {
  return clampVoxel(point, manifest.shape_zyx).map((n, i) => n*manifest.spacing_zyx_mm[2-i]) as TwinPoint;
}
export function planeGeometry(axis: TwinAxis, manifest: TwinManifest, voxel: TwinPoint) {
  const [depth, rows, columns] = manifest.shape_zyx;
  const [sz, sy, sx] = manifest.spacing_zyx_mm;
  if (axis === "axial") return { width: columns, height: rows, spacingX: sx, spacingY: sy,
    cross: [voxel[0], voxel[1]], index: voxel[2], count: depth, coordinate: 2 };
  if (axis === "coronal") return { width: columns, height: depth, spacingX: sx, spacingY: sz,
    cross: [voxel[0], depth-1-voxel[2]], index: voxel[1], count: rows, coordinate: 1 };
  return { width: rows, height: depth, spacingX: sy, spacingY: sz,
    cross: [voxel[1], depth-1-voxel[2]], index: voxel[0], count: columns, coordinate: 0 };
}
export function planePixelToVoxel(axis: TwinAxis, pixel: [number, number], voxel: TwinPoint, manifest: TwinManifest): TwinPoint {
  const next: TwinPoint = [...voxel];
  if (axis === "axial") { next[0] = pixel[0]; next[1] = pixel[1]; }
  else if (axis === "coronal") { next[0] = pixel[0]; next[2] = manifest.shape_zyx[0]-1-pixel[1]; }
  else { next[1] = pixel[0]; next[2] = manifest.shape_zyx[0]-1-pixel[1]; }
  return clampVoxel(next, manifest.shape_zyx);
}
