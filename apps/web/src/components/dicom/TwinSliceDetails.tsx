"use client";

import { useEffect, useState } from "react";
import { Crosshair, Flame, ZoomIn } from "lucide-react";
import { probeTwinVoxel, twinPlaneUrl, type TwinManifest, type TwinVoxelProbe } from "./twinClient";
import { clampVoxel, planeGeometry, planePixelToVoxel, type TwinAxis, type TwinPoint, type TwinSelection } from "./twinNavigation";
import { TwinIconButton } from "./TwinIconButton";

const PLANES = [{ axis: "axial", name: "Axial" }, { axis: "coronal", name: "Coronal" }, { axis: "sagittal", name: "Sagital" }] as const;

export default function TwinSliceDetails({ alias, manifest, selection, inspected, onPoint, heatVisible, heatOpacity }: {
  alias: string; manifest: TwinManifest; selection: TwinSelection;
  inspected: boolean; onPoint: (voxel: TwinPoint) => void; heatVisible: boolean; heatOpacity: number;
}) {
  const [zoom, setZoom] = useState(1);
  const [activePlane, setActivePlane] = useState<TwinAxis>("axial");
  const [showHeat, setShowHeat] = useState(true);
  const [ctWindow, setCtWindow] = useState<"lung" | "mediastinum">("lung");
  const [sample, setSample] = useState<{ key: string; data: TwinVoxelProbe } | null>(null);

  const [vx, vy, vz] = selection.voxel;
  const sampleKey = `${alias}:${vx}:${vy}:${vz}`;
  const probe = inspected && sample?.key === sampleKey ? sample.data : null;
  useEffect(() => {
    if (!inspected || !manifest.exploration?.detail_available) return;
    const controller = new AbortController();
    probeTwinVoxel(alias, [vx, vy, vz], controller.signal)
      .then((data) => { if (!controller.signal.aborted) setSample({ key: sampleKey, data }); })
      .catch(() => { if (!controller.signal.aborted) setSample(null); });
    return () => controller.abort();
  }, [alias, vx, vy, vz, inspected, sampleKey, manifest.exploration?.detail_available]);

  if (!manifest.exploration?.detail_available) {
    return <div className="p-5"><h2 className="font-semibold text-slate-100">Cortes de la TC</h2><p className="mt-2 text-sm text-slate-400">Vuelve a preparar este estudio para habilitar los cortes a resolución nativa.</p></div>;
  }

  const windowKind = ctWindow === "mediastinum" ? "ct_mediastinum" : "ct";

  return (
    <section id="twin-native-details" aria-label="Cortes de la tomografía" className="min-w-0 space-y-3 p-3 sm:p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-slate-100">Cortes de la TC</h2>
        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-300">
          <div className="inline-flex rounded-lg border border-slate-700 bg-slate-900 p-0.5" role="group" aria-label="Ventana CT">
            <button
              type="button"
              onClick={() => setCtWindow("lung")}
              aria-pressed={ctWindow === "lung"}
              className={`rounded-md px-2.5 py-1.5 font-medium transition ${ctWindow === "lung" ? "bg-slate-700 text-white" : "text-slate-300 hover:text-white"}`}
            >
              Pulmonar
            </button>
            <button
              type="button"
              onClick={() => setCtWindow("mediastinum")}
              aria-pressed={ctWindow === "mediastinum"}
              className={`rounded-md px-2.5 py-1.5 font-medium transition ${ctWindow === "mediastinum" ? "bg-slate-700 text-white" : "text-slate-300 hover:text-white"}`}
            >
              Mediastino
            </button>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-3 gap-1 rounded-lg border border-slate-700 bg-slate-950 p-1 lg:hidden" role="group" aria-label="Plano de la TC">
        {PLANES.map(({ axis, name }) => (
          <button key={axis} type="button" aria-pressed={activePlane === axis} onClick={() => setActivePlane(axis)}
            className={`min-h-9 rounded-md text-xs font-medium focus-visible:outline-2 focus-visible:outline-sky-300 ${activePlane === axis ? "bg-sky-950 text-sky-200" : "text-slate-300 hover:bg-slate-800"}`}>
            {name}
          </button>
        ))}
      </div>

      <div className="grid min-w-0 gap-2.5 lg:grid-cols-2">
        {PLANES.map(({ axis, name }) => {
          const geometry = planeGeometry(axis, manifest, selection.voxel);
          return (
            <div key={axis} className={`min-w-0 ${axis === "axial" ? "lg:col-span-2" : ""} ${activePlane === axis ? "" : "hidden lg:block"}`}>
              <Plane
                axis={axis}
                name={name}
                alias={alias}
                manifest={manifest}
                selection={selection}
                windowKind={windowKind}
                zoom={zoom}
                showHeat={showHeat && heatVisible}
                heatOpacity={heatOpacity}
                onPoint={onPoint}
                geometry={geometry}
              />
            </div>
          );
        })}
      </div>

      <div className="flex min-h-9 flex-wrap items-center justify-between gap-2 text-xs text-slate-300">
        <label className="flex items-center gap-2">
          <ZoomIn className="size-4 text-slate-400" aria-hidden="true" />
          <input aria-label="Ampliación del detalle" type="range" min="1" max="8" step="0.25" value={zoom} onChange={(e) => setZoom(Number(e.target.value))} className="w-16 accent-sky-400 sm:w-20" />
          <span className="w-6 tabular-nums sm:w-8">{zoom}×</span>
        </label>
        <div className="flex items-center gap-2">
          <span className="tabular-nums text-slate-400">{ctWindow === "lung" ? "WL −600 / WW 1500" : "WL +40 / WW 400"} HU</span>
          {heatVisible && manifest.exploration.heatmap_available && (
            <TwinIconButton icon={Flame} label="Calor en cortes" active={showHeat} aria-pressed={showHeat} tooltipAbove
              onClick={() => setShowHeat((shown) => !shown)} />
          )}
        </div>
      </div>

      {inspected && (
        <div className="rounded-lg border border-sky-900/60 bg-sky-950/25 px-3 py-2.5 text-xs">
          <div className="flex items-start gap-2">
            <Crosshair className="mt-0.5 size-3.5 shrink-0 text-sky-300" aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <p className="font-medium text-sky-100">{selection.name}</p>
              <p className="mt-0.5 break-words tabular-nums text-slate-400">Vóxel {selection.voxel.map((n) => n + 1).join(" / ")}
                {probe ? ` · ${probe.voxel_hu} HU` : ""}
              </p>
            </div>
          </div>
          {probe && (
            <details className="mt-2 border-t border-sky-900/60 pt-2">
              <summary className="cursor-pointer text-sky-200">Atenuación local</summary>
              <p className="mt-1 leading-relaxed text-slate-300">{probe.composition_label} · Media a 5 mm {probe.mean_hu} HU · P90 {probe.p90_hu} HU · Sólido {probe.solid_pct}% · GGO {probe.ggo_pct}%</p>
            </details>
          )}
        </div>
      )}
    </section>
  );
}

function Plane({ axis, name, alias, manifest, selection, windowKind, zoom, showHeat, heatOpacity, onPoint, geometry }: {
  axis: TwinAxis; name: string; alias: string; manifest: TwinManifest; selection: TwinSelection;
  windowKind: "ct" | "ct_mediastinum";
  zoom: number; showHeat: boolean; heatOpacity: number; onPoint: (voxel: TwinPoint) => void;
  geometry: ReturnType<typeof planeGeometry>;
}) {
  const [failure, setFailure] = useState<string | null>(null);
  const [loadedUrl, setLoadedUrl] = useState<string | null>(null);
  const { width, height, spacingX, spacingY, cross, index, count, coordinate } = geometry;
  const w = width / zoom, h = height / zoom;
  const left = Math.max(0, Math.min(width - w, cross[0] - w / 2));
  const top = Math.max(0, Math.min(height - h, cross[1] - h / 2));
  const ctUrl = twinPlaneUrl(alias, axis, index, windowKind);
  return (
    <div className="min-w-0 overflow-hidden rounded-lg border border-slate-800 bg-[#0c1420]">
      <div className="flex items-center justify-between border-b border-slate-800 px-2.5 py-1.5 text-xs text-slate-400">
        <h3 className="sr-only font-semibold text-slate-200 lg:not-sr-only">{name}</h3>
        <span className="ml-auto tabular-nums">{index + 1} / {count}</span>
      </div>
      <div data-ct-loaded={loadedUrl === ctUrl ? "true" : "false"} className={`relative grid h-[var(--plane-height)] place-items-center overflow-hidden bg-[#060a10] [--plane-height:13rem] ${axis === "axial" ? "sm:[--plane-height:14rem] 2xl:[--plane-height:16rem]" : "lg:[--plane-height:7.5rem] 2xl:[--plane-height:9rem]"}`}>
        <svg
          role="application"
          tabIndex={0}
          aria-label={`Detalle ${name.toLowerCase()}: pulsa para seleccionar; flechas para mover el punto`}
          viewBox={`${left} ${top} ${w} ${h}`}
          preserveAspectRatio="none"
          style={{ aspectRatio: `${width * spacingX}/${height * spacingY}`, width: `min(100%, calc(var(--plane-height) * ${(width * spacingX) / (height * spacingY)}))` }}
          className="block cursor-crosshair bg-black outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-300"
          onClick={(event) => {
            const rect = event.currentTarget.getBoundingClientRect();
            onPoint(planePixelToVoxel(axis, [left + (event.clientX - rect.left) / rect.width * w, top + (event.clientY - rect.top) / rect.height * h], selection.voxel, manifest));
          }}
          onKeyDown={(event) => {
            if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return;
            event.preventDefault();
            const pixel: [number, number] = [
              cross[0] + (event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0),
              cross[1] + (event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0),
            ];
            onPoint(planePixelToVoxel(axis, pixel, selection.voxel, manifest));
          }}
        >
          <image href={ctUrl} width={width} height={height} onLoad={() => { setLoadedUrl(ctUrl); setFailure(null); }} onError={() => setFailure("No se pudo cargar este corte local.")} />
          {showHeat && manifest.exploration?.heatmap_available && <image href={twinPlaneUrl(alias, axis, index, "heat")} width={width} height={height} opacity={heatOpacity} onError={() => setFailure("No se pudo cargar el calor de este corte.")} />}
          <path d={`M ${cross[0]} ${top} V ${top + h} M ${left} ${cross[1]} H ${left + w}`} stroke="#38bdf8" strokeWidth={1} vectorEffect="non-scaling-stroke" opacity={0.85} pointerEvents="none" />
          <ellipse cx={cross[0]} cy={cross[1]} rx={Math.max(1.5, w / 90)} ry={Math.max(1.5, w / 90) * (spacingX / spacingY)} fill="none" stroke="#ffffff" strokeWidth={1.5} vectorEffect="non-scaling-stroke" pointerEvents="none" />
        </svg>
        {loadedUrl !== ctUrl && !failure && <p role="status" className="absolute inset-0 flex items-center justify-center bg-slate-950/80 text-xs text-slate-200">Cargando corte nativo…</p>}
        {failure && <p role="alert" className="absolute right-2 bottom-2 left-2 rounded bg-slate-900/90 p-2 text-xs text-white">{failure}</p>}
      </div>
      <label className="block px-2.5 py-2">
        <input
          aria-label={`Corte de detalle ${name.toLowerCase()}`}
          type="range"
          min="0"
          max={count - 1}
          step="1"
          value={index}
          className="block h-4 w-full accent-sky-400"
          onChange={(event) => {
            const point: TwinPoint = [...selection.voxel];
            point[coordinate] = Number(event.target.value);
            onPoint(clampVoxel(point, manifest.shape_zyx));
          }}
        />
      </label>
    </div>
  );
}
