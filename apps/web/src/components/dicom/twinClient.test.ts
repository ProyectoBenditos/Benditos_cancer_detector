import { describe, expect, it } from "vitest";
import { parseTwinManifest, twinAssetUrl, twinManifestUrl, twinPlaneUrl } from "./twinClient";

const sample = () => ({ version: "lung-twin-local-v1", extent_xyz_mm: [200,250,300], shape_zyx: [139,512,512], spacing_zyx_mm: [2.5,0.7,0.7],
  layers: [{ id: "rul", name: "Lóbulo", url: "rul.glb", color: "#3887e1", group: "anatomy", triangles: 200 }], warnings: [], prediction: null, peak_activation: null });
describe("artefactos locales del gemelo", () => {
  it("confina alias y recursos al estudio de loopback", () => {
    expect(twinAssetUrl(twinManifestUrl("study_01"),"rul.glb")).toBe("http://127.0.0.1:8002/study_01/rul.glb");
    for (const alias of ["../private","","a/b","a?x=1"]) expect(() => twinManifestUrl(alias)).toThrow();
    for (const asset of ["../rul.glb","https://outside.example/rul.glb","raw.nii"]) expect(() => twinAssetUrl(twinManifestUrl("study"),asset)).toThrow();
    expect(() => twinAssetUrl("https://outside.example/manifest.json","rul.glb")).toThrow();
  });
  it("rechaza mallas sin geometría física, capas duplicadas y picos fuera del estudio", () => {
    expect(parseTwinManifest(sample()).layers).toHaveLength(1);
    expect(() => parseTwinManifest({ ...sample(), spacing_zyx_mm: [0,1,1] })).toThrow();
    expect(() => parseTwinManifest({ ...sample(), layers: [sample().layers[0],sample().layers[0]] })).toThrow();
    expect(() => parseTwinManifest({ ...sample(), peak_activation: { position_mm: [999,0,0], is_lesion_detection: false } })).toThrow();
    expect(() => parseTwinManifest({ ...sample(), peak_activation: { position_mm: [20,20,20], is_lesion_detection: true } })).toThrow();
  });
  it("solo permite planos derivados del estudio local", () => {
    expect(twinPlaneUrl("study","axial",5,"ct")).toBe("http://127.0.0.1:8002/study/detail/axial/5/ct.png");
    expect(() => twinPlaneUrl("../other","axial",5,"heat")).toThrow();
    expect(() => twinPlaneUrl("study","../private",5,"ct")).toThrow();
    expect(() => twinPlaneUrl("study","axial",NaN,"ct")).toThrow();
    expect(() => twinPlaneUrl("study","axial",-1,"ct")).toThrow();
  });
  it("rechaza previews que no correspondan al volumen nativo o indiquen recursos externos", () => {
    const exploration={ labels_atlas:"lung-labels-preview.png",heatmap_atlas:"heat-preview.png",preview_shape_zyx:[139,192,192],native_shape_zyx:[139,512,512],detail_available:true,heatmap_available:true };
    expect(parseTwinManifest({ ...sample(),exploration }).exploration?.heatmap_available).toBe(true);
    expect(() => parseTwinManifest({ ...sample(),exploration:{ ...exploration,native_shape_zyx:[99,512,512] } })).toThrow();
    expect(() => parseTwinManifest({ ...sample(),exploration:{ ...exploration,heatmap_atlas:"https://outside/heat.png" } })).toThrow();
    expect(() => parseTwinManifest({ ...sample(),exploration:{ ...exploration,preview_shape_zyx:[200,192,192] } })).toThrow();
  });
});
