/** Local twin artifacts. Patient data never travels to an arbitrary URL. */
export const TWIN_ORIGIN = "http://127.0.0.1:8002";
export interface TwinLayer {
  id: string; name: string; url: string; color: string;
  group: "anatomy" | "activation" | "comparison";
  label?: number; volume_ml?: number; triangles: number;
  surface_vertex_distance_mm: number;
}
export interface TwinHuProfile {
  mean_hu: number; median_hu: number; p90_hu: number;
  solid_pct: number; ggo_pct: number; air_pct: number;
  composition_label: string;
}
export interface TwinDistancesMm {
  pleura_mm: number | null;
  airway_mm: number | null;
  artery_mm: number | null;
}
export interface TwinNoduleDetection {
  id: string;
  confidence: number;
  position_mm: [number, number, number];
  source_voxel: [number, number, number];
  dimensions_mm: [number, number, number];
  diameter_mm: number;
  volume_mm3: number;
  lobe_id: number;
  lobe_name: string;
  lung_rads_size_ref: string;
  distances_mm: TwinDistancesMm;
  hu_profile: TwinHuProfile;
}
export interface TwinHotspot {
  id: string;
  rank: number;
  intensity: number;
  position_mm: [number, number, number];
  source_voxel: [number, number, number];
  lobe_id: number;
  lobe_name: string;
  distances_mm: TwinDistancesMm;
  hu_profile: TwinHuProfile;
}
export interface TwinLungSummary {
  total_volume_ml: number;
  right_lung_ml: number;
  left_lung_ml: number;
  lobes: Array<{ label: number; id: string; name: string; color: string; volume_ml: number; percent: number }>;
}
export interface TwinVoxelProbe extends TwinHuProfile {
  voxel: [number, number, number];
  voxel_hu: number;
  lobe_id: number;
  lobe_name: string;
  radius_mm: number;
}
export interface TwinManifest {
  version: "lung-twin-local-v1"; purpose: string;
  extent_xyz_mm: [number, number, number]; shape_zyx: [number, number, number];
  spacing_zyx_mm: [number, number, number]; layers: TwinLayer[];
  prediction: { score: number; nivel_riesgo: string; modelo_version: string;
    source_slice_index: number; source_slice_count: number; clinical_features: string;
    mean_lung_score?: number; p95_lung_score?: number; high_risk_slice_count?: number;
    evaluated_lung_slices?: number } | null;
  peak_activation: { position_mm: [number, number, number]; source_voxel?: [number, number, number]; label: string; is_lesion_detection: false } | null;
  nodule_detections?: TwinNoduleDetection[];
  nodule_detector_meta?: { model: string; bundle_version: string; status: string; score_threshold?: number; error?: string; warning?: string; count?: number; duration_seconds?: number } | null;
  hotspots?: TwinHotspot[];
  lung_summary?: TwinLungSummary | null;
  registration: { lung_dice: number; quality: string; warning: string; quality_is_heuristic: true } | null;
  warnings: string[]; duration_seconds: number;
  exploration?: { labels_atlas: string; heatmap_atlas: string | null;
    preview_shape_zyx: [number, number, number]; native_shape_zyx: [number, number, number];
    detail_available: boolean; heatmap_available: boolean };
}

export function twinManifestUrl(alias: string): string {
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(alias)) throw new Error("Use un alias de 1 a 64 letras, números, guiones o guiones bajos.");
  return `${TWIN_ORIGIN}/${alias}/manifest.json`;
}

export function twinAssetUrl(manifestUrl: string, asset: string): string {
  const manifest = new URL(manifestUrl);
  if (manifest.origin !== TWIN_ORIGIN || (!/^[a-zA-Z0-9_-]+\.glb$/.test(asset) &&
      !["heat-preview.png", "lung-labels-preview.png"].includes(asset))) {
    throw new Error("El recurso debe pertenecer al estudio servido en local.");
  }
  return new URL(asset, manifest).toString();
}

export function twinPlaneUrl(alias: string, axis: string, index: number, kind: "ct" | "ct_mediastinum" | "heat"): string {
  twinManifestUrl(alias);
  if (!["axial", "coronal", "sagittal"].includes(axis) || !Number.isInteger(index) || index < 0 || index > 99999) throw new Error("Plano no válido.");
  return `${TWIN_ORIGIN}/${alias}/detail/${axis}/${index}/${kind}.png`;
}

export async function probeTwinVoxel(
  alias: string,
  voxel: [number, number, number],
  signal?: AbortSignal,
): Promise<TwinVoxelProbe> {
  twinManifestUrl(alias);
  const [x, y, z] = voxel.map((n) => Math.max(0, Math.round(n)));
  const res = await fetch(`${TWIN_ORIGIN}/${alias}/probe?x=${x}&y=${y}&z=${z}`, {
    signal,
    cache: "no-store",
    credentials: "omit",
  });
  if (!res.ok) throw new Error("No se pudo leer HU del vóxel.");
  return (await res.json()) as TwinVoxelProbe;
}

function triple(value: unknown): value is [number, number, number] {
  return Array.isArray(value) && value.length === 3 && value.every((n) => typeof n === "number" && Number.isFinite(n) && n > 0);
}

export function parseTwinManifest(input: unknown): TwinManifest {
  const data = input as Partial<TwinManifest> | null;
  if (!data || data.version !== "lung-twin-local-v1" || !triple(data.extent_xyz_mm) ||
      !triple(data.shape_zyx) || !triple(data.spacing_zyx_mm) || !Array.isArray(data.layers) ||
      data.layers.length < 1 || data.layers.length > 20 || !Array.isArray(data.warnings) ||
      !data.warnings.every((w) => typeof w === "string")) throw new Error("El manifiesto local no es válido.");
  const ids = new Set<string>();
  for (const layer of data.layers) {
    if (!layer || typeof layer.id !== "string" || ids.has(layer.id) || typeof layer.name !== "string" ||
        !/^#[0-9a-fA-F]{6}$/.test(layer.color) || !/^[a-zA-Z0-9_-]+\.glb$/.test(layer.url) ||
        !["anatomy", "activation", "comparison"].includes(layer.group) ||
        !Number.isInteger(layer.triangles) || layer.triangles <= 0) throw new Error("Las capas del estudio no son válidas.");
    ids.add(layer.id);
  }
  if (data.peak_activation && (data.peak_activation.is_lesion_detection !== false ||
      !Array.isArray(data.peak_activation.position_mm) || data.peak_activation.position_mm.length !== 3 ||
      !data.peak_activation.position_mm.every((n, i) => Number.isFinite(n) && n >= 0 && n <= data.extent_xyz_mm![i]))) {
    throw new Error("El pico de activación está fuera de la anatomía.");
  }
  if (data.prediction && (!Number.isFinite(data.prediction.score) || data.prediction.score < 0 || data.prediction.score > 1)) {
    throw new Error("El resultado del modelo no es válido.");
  }
  if (data.exploration) {
    const e = data.exploration;
    if (!triple(e.preview_shape_zyx) || !triple(e.native_shape_zyx) ||
        !e.native_shape_zyx.every((n, i) => n === data.shape_zyx![i]) ||
        !e.preview_shape_zyx.every((n, i) => Number.isInteger(n) && n >= 2 && n <= e.native_shape_zyx[i]) ||
        e.labels_atlas !== "lung-labels-preview.png" || (e.heatmap_atlas !== null && e.heatmap_atlas !== "heat-preview.png") ||
        typeof e.detail_available !== "boolean" || typeof e.heatmap_available !== "boolean" ||
        (e.heatmap_available && e.heatmap_atlas !== "heat-preview.png")) throw new Error("El mapa continuo no comparte la geometría del estudio.");
  }
  return data as TwinManifest;
}

export interface TwinCaseSummary {
  alias: string;
  shape_zyx?: [number, number, number];
  score?: number | null;
  modelo_version?: string | null;
}

export interface TwinJobStatus {
  job_id: string;
  alias: string;
  status: "running" | "done" | "error";
  message: string;
  error?: string | null;
  duration_seconds?: number;
  score?: number;
  modelo_version?: string;
}

export async function listTwinCases(signal?: AbortSignal): Promise<TwinCaseSummary[]> {
  const res = await fetch(`${TWIN_ORIGIN}/api/cases`, { signal, cache: "no-store", credentials: "omit" });
  if (!res.ok) throw new Error("No se pudieron listar los estudios locales.");
  const data = (await res.json()) as { cases?: TwinCaseSummary[] };
  return Array.isArray(data.cases) ? data.cases : [];
}

export async function uploadTwinStudy(
  files: File[],
  options: { alias?: string; assumeHu: boolean; ensemble: boolean; modelMode?: "v3" | "legacy" }
): Promise<TwinJobStatus> {
  if (!files.length) throw new Error("Seleccione al menos un archivo CT.");
  const form = new FormData();
  for (const file of files) {
    form.append("files", file, file.name);
  }
  if (options.alias?.trim()) form.append("alias", options.alias.trim());
  form.append("assume_hu", String(options.assumeHu));
  form.append("ensemble", String(options.ensemble));
  form.append("model_mode", options.modelMode || "v3");

  const res = await fetch(`${TWIN_ORIGIN}/api/upload`, {
    method: "POST",
    body: form,
    credentials: "omit",
  });
  const payload = (await res.json().catch(() => ({}))) as Partial<TwinJobStatus> & { error?: string };
  if (!res.ok || !payload.job_id || !payload.alias) {
    throw new Error(payload.error || "Error al iniciar la reconstrucción 3D.");
  }
  return payload as TwinJobStatus;
}

export async function getTwinJob(jobId: string, signal?: AbortSignal): Promise<TwinJobStatus> {
  const res = await fetch(`${TWIN_ORIGIN}/api/jobs/${encodeURIComponent(jobId)}`, {
    signal,
    cache: "no-store",
    credentials: "omit",
  });
  const payload = (await res.json().catch(() => ({}))) as Partial<TwinJobStatus> & { error?: string };
  if (!res.ok || !payload.job_id) {
    throw new Error(payload.error || "No se pudo consultar el estado del estudio.");
  }
  return payload as TwinJobStatus;
}
