import { describe, expect, it } from "vitest";
import { clampVoxel, planeGeometry, planePixelToVoxel, pointToVoxel, voxelToPoint, type TwinAxis } from "./twinNavigation";
import type { TwinManifest } from "./twinClient";

const study = { shape_zyx: [12,20,28], spacing_zyx_mm: [2.5,1.2,.7] } as TwinManifest;
describe("navegación de la anatomía y sus cortes", () => {
  it("conserva identidad de vóxel al pasar por coordenadas físicas anisotrópicas", () => {
    const point: [number,number,number] = [11,9,5];
    expect(voxelToPoint(point,study)).toEqual([expect.closeTo(7.7,6),expect.closeTo(10.8,6),expect.closeTo(12.5,6)]);
    expect(pointToVoxel(voxelToPoint(point,study),study)).toEqual(point);
    expect(clampVoxel([-10,99,999],study.shape_zyx)).toEqual([0,19,11]);
  });
  it.each<TwinAxis>(["axial","coronal","sagittal"])("mantiene el punto seleccionado en el plano %s", (axis) => {
    const point: [number,number,number] = [11,9,5];
    const geometry=planeGeometry(axis,study,point);
    expect(planePixelToVoxel(axis,geometry.cross as [number,number],point,study)).toEqual(point);
    expect(geometry.spacingX).toBeGreaterThan(0);
    expect(geometry.spacingY).toBeGreaterThan(0);
  });
  it("invierte superior/inferior en coronal y sagital sin invertir el axial", () => {
    expect(planeGeometry("axial",study,[11,9,5]).cross).toEqual([11,9]);
    expect(planeGeometry("coronal",study,[11,9,5]).cross).toEqual([11,6]);
    expect(planeGeometry("sagittal",study,[11,9,5]).cross).toEqual([9,6]);
  });
});
