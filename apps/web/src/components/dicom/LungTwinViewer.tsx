"use client";

import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import {
  Activity,
  Box,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  CircleDashed,
  Crosshair,
  Flame,
  Focus,
  Hand,
  Layers,
  Loader2,
  Mouse,
  Move,
  Orbit,
  RotateCcw,
  Scissors,
  SlidersHorizontal,
  Upload,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { AlertBanner } from "@/components/ui/AlertBanner";
import {
  getTwinJob,
  listTwinCases,
  parseTwinManifest,
  twinAssetUrl,
  twinManifestUrl,
  uploadTwinStudy,
  type TwinCaseSummary,
  type TwinHotspot,
  type TwinJobStatus,
  type TwinManifest,
  type TwinNoduleDetection,
} from "./twinClient";
import { createTwinHeatVolume } from "./twinHeatVolume";
import { pointToVoxel, voxelToPoint, type TwinPoint, type TwinSelection } from "./twinNavigation";
import TwinSliceDetails from "./TwinSliceDetails";
import { TwinIconButton, twinIconControl } from "./TwinIconButton";

type ScenePreset = "anatomy" | "glass_ai" | "isolate";
type CameraView = "ap" | "pa" | "right" | "left" | "sup";

type ControlsState = {
  visible: Set<string>;
  opacity: number;
  clipping: number[];
  breathing: boolean;
  orbit: boolean;
  peak: boolean;
  heatmap: boolean;
  heatOpacity: number;
  showNodules: boolean;
  marginMm: 0 | 10 | 20;
  isolateLobe: number | null;
  preset: ScenePreset;
};

const DEFAULT: ControlsState = {
  visible: new Set(),
  opacity: 0.72,
  clipping: [1, 1, 1],
  breathing: false,
  orbit: false,
  peak: true,
  heatmap: false,
  heatOpacity: 0.72,
  showNodules: false,
  marginMm: 0,
  isolateLobe: null,
  preset: "anatomy",
};

const CONTROL =
  "inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900/60 px-2.5 py-1.5 text-xs font-medium text-slate-100 hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300 disabled:opacity-40 transition-colors";

const CONTROL_ACTIVE =
  "inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-sky-700 bg-sky-950 px-2.5 py-1.5 text-xs font-medium text-sky-100 hover:bg-sky-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300 transition-colors";

function formatDist(val: number | null | undefined): string {
  return typeof val === "number" && Number.isFinite(val) ? `${val.toFixed(1)} mm` : "N/D";
}

export default function LungTwinViewer() {
  const [alias, setAlias] = useState("demo-v3-ctchest");
  const [request, setRequest] = useState({ alias: "demo-v3-ctchest", attempt: 0 });
  const [manifest, setManifest] = useState<TwinManifest | null>(null);
  const [status, setStatus] = useState("Conectando con los artefactos locales…");
  const [error, setError] = useState<string | null>(null);
  const [state, setState] = useState<ControlsState>(DEFAULT);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [selection, setSelection] = useState<TwinSelection | null>(null);
  const [options, setOptions] = useState<"clipping" | "layers" | null>(null);
  const [cases, setCases] = useState<TwinCaseSummary[]>([]);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [uploadAlias, setUploadAlias] = useState("");
  const [assumeHu, setAssumeHu] = useState(false);
  const [ensemble, setEnsemble] = useState(false);
  const [sendingStudy, setSendingStudy] = useState(false);
  const [job, setJob] = useState<TwinJobStatus | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const selectionRef = useRef(selection);
  useEffect(() => { selectionRef.current = selection; }, [selection]);
  const host = useRef<HTMLDivElement>(null);
  const stateRef = useRef(state);
  const actions = useRef<{
    reset: () => void;
    focus: () => void;
    focusLayer: (id: string) => void;
    focusAt: (point: TwinPoint) => void;
    setView: (view: CameraView) => void;
    rotate: (x: number, y: number) => void;
    zoom: (scale: number) => void;
  } | null>(null);
  useEffect(() => { stateRef.current = state; }, [state]);

  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => {
      setReducedMotion(query.matches);
      if (query.matches) setState((s) => ({ ...s, breathing: false, orbit: false }));
    };
    sync();
    query.addEventListener("change", sync);
    return () => query.removeEventListener("change", sync);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        if (!["localhost", "127.0.0.1"].includes(window.location.hostname)) {
          throw new Error("Abra este laboratorio desde localhost en el equipo que procesa la TC.");
        }
        const url = twinManifestUrl(request.alias);
        const response = await fetch(url, { signal: controller.signal, cache: "no-store", credentials: "omit" });
        if (!response.ok) {
          if (request.alias === "demo-v3-ctchest") {
            const fallbackUrl = twinManifestUrl("ctchest");
            const fallbackResp = await fetch(fallbackUrl, { signal: controller.signal, cache: "no-store", credentials: "omit" });
            if (fallbackResp.ok) {
              setAlias("ctchest");
              setRequest({ alias: "ctchest", attempt: request.attempt + 1 });
              return;
            }
          }
          throw new Error("El estudio no está preparado. Ejecute el script local y compruebe su alias.");
        }
        const parsed = parseTwinManifest(await response.json());
        if (!controller.signal.aborted) {
          setState({
            ...DEFAULT,
            visible: new Set(parsed.layers.filter((l) => l.group === "anatomy").map((l) => l.id)),
          });
          setManifest(parsed);
        }
      } catch (cause) {
        if (!controller.signal.aborted) {
          setUploadOpen(true);
          setError(
            cause instanceof TypeError
              ? "No se pudo conectar con el servidor local de artefactos (puerto 8002)."
              : cause instanceof Error
                ? cause.message
                : "No se pudo abrir el estudio local.",
          );
        }
      }
    }
    void load();
    return () => controller.abort();
  }, [request]);

  useEffect(() => {
    if (!manifest || !host.current) return;
    const element = host.current;
    const abort = new AbortController();
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    } catch {
      const id = requestAnimationFrame(() => setError("WebGL no está disponible en este navegador."));
      return () => cancelAnimationFrame(id);
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
    renderer.setClearColor(0x101923);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.98;
    renderer.localClippingEnabled = true;
    element.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const mutedAnatomy = new THREE.Color("#a5b5c7");
    const [ex, ey, ez] = manifest.extent_xyz_mm;
    const extent = Math.max(ex, ey, ez);
    const camera = new THREE.PerspectiveCamera(38, 1, 1, extent * 16);
    camera.position.set(0, extent * 0.08, extent * 1.95);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.06;
    controls.minDistance = 12;
    controls.maxDistance = extent * 5;

    scene.add(new THREE.HemisphereLight(0xe2efff, 0x344051, 1.55));
    const key = new THREE.DirectionalLight(0xfff5ed, 2.05);
    key.position.set(extent * 0.8, extent * 0.9, extent * 1.4);
    scene.add(key);
    const fill = new THREE.DirectionalLight(0xb3cbea, 0.85);
    fill.position.set(-extent * 1.1, extent * 0.2, extent * 0.4);
    scene.add(fill);
    const rim = new THREE.DirectionalLight(0xc5ddff, 1.3);
    rim.position.set(-extent * 0.5, extent * 0.4, -extent * 1.2);
    scene.add(rim);

    const root = new THREE.Group();
    root.rotation.x = -Math.PI / 2;
    root.position.set(-ex / 2, -ez / 2, ey / 2);
    scene.add(root);

    const planes = [
      new THREE.Plane(new THREE.Vector3(-1, 0, 0), ex / 2),
      new THREE.Plane(new THREE.Vector3(0, 0, 1), ey / 2),
      new THREE.Plane(new THREE.Vector3(0, -1, 0), ez / 2),
    ];

    const meshes = new Map<string, THREE.Object3D>();
    const noduleGroup = new THREE.Group();
    root.add(noduleGroup);
    const nodulePickTargets: THREE.Mesh[] = [];

    for (const det of manifest.nodule_detections ?? []) {
      const r = Math.max(2.5, det.diameter_mm / 2);
      const core = new THREE.Mesh(
        new THREE.SphereGeometry(Math.max(2.2, r * 0.55), 20, 16),
        new THREE.MeshStandardMaterial({
          color: 0xff6b35,
          emissive: 0xff3d00,
          emissiveIntensity: 0.7,
          roughness: 0.2,
          depthTest: false,
          transparent: true,
          opacity: 0.95,
        }),
      );
      core.position.fromArray(det.position_mm);
      core.renderOrder = 12;
      core.userData.twinNodule = det;
      noduleGroup.add(core);
      nodulePickTargets.push(core);

      const shell = new THREE.Mesh(
        new THREE.SphereGeometry(r, 18, 14),
        new THREE.MeshBasicMaterial({
          color: 0xffb703,
          wireframe: true,
          transparent: true,
          opacity: 0.65,
          depthTest: false,
        }),
      );
      shell.position.fromArray(det.position_mm);
      shell.renderOrder = 11;
      noduleGroup.add(shell);
    }

    const loader = new GLTFLoader();
    let heatVolume: Awaited<ReturnType<typeof createTwinHeatVolume>> = null;

    const selectedMarker = new THREE.Mesh(
      new THREE.SphereGeometry(2.2, 16, 12),
      new THREE.MeshBasicMaterial({ color: 0xe0f2fe, depthTest: false }),
    );
    selectedMarker.visible = false;
    selectedMarker.renderOrder = 13;
    root.add(selectedMarker);

    const selectedRing = new THREE.Mesh(
      new THREE.RingGeometry(4.2, 5.1, 32),
      new THREE.MeshBasicMaterial({ color: 0x38bdf8, side: THREE.DoubleSide, depthTest: false, transparent: true, opacity: 0.9 }),
    );
    selectedRing.visible = false;
    selectedRing.renderOrder = 13;
    root.add(selectedRing);

    const marginSphere = new THREE.Mesh(
      new THREE.SphereGeometry(1, 28, 20),
      new THREE.MeshPhysicalMaterial({
        color: 0x10b981,
        roughness: 0.2,
        metalness: 0.0,
        transparent: true,
        opacity: 0.2,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    marginSphere.visible = false;
    marginSphere.renderOrder = 9;
    root.add(marginSphere);

    const marginWire = new THREE.Mesh(
      new THREE.SphereGeometry(1, 18, 14),
      new THREE.MeshBasicMaterial({
        color: 0x34d399,
        wireframe: true,
        transparent: true,
        opacity: 0.28,
        depthWrite: false,
      }),
    );
    marginWire.visible = false;
    marginWire.renderOrder = 9;
    root.add(marginWire);

    let flight: {
      from: THREE.Vector3;
      to: THREE.Vector3;
      startTarget: THREE.Vector3;
      target: THREE.Vector3;
      started: number;
      duration: number;
    } | null = null;
    const stopFlight = () => { flight = null; controls.enableDamping = true; };
    controls.addEventListener("start", stopFlight);

    const flyTo = (target: THREE.Vector3, distance: number) => {
      const direction = camera.position.clone().sub(controls.target).normalize();
      if (direction.lengthSq() < 0.01) direction.set(0, 0, 1);
      const destination = target.clone().add(direction.multiplyScalar(Math.max(extent * 1.05, distance)));
      if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        camera.position.copy(destination);
        controls.target.copy(target);
        controls.update();
        element.dataset.navigation = "focused";
        return;
      }
      controls.enableDamping = false;
      element.dataset.navigation = "moving";
      flight = {
        from: camera.position.clone(),
        to: destination,
        startTarget: controls.target.clone(),
        target: target.clone(),
        started: performance.now(),
        duration: 600,
      };
    };

    const choose = (local: THREE.Vector3, id: string, name: string, distance = 125) => {
      const voxel = pointToVoxel(local.toArray() as TwinPoint, manifest);
      setSelection({ voxel, layerId: id, name });
      root.updateMatrixWorld();
      flyTo(root.localToWorld(local.clone()), distance);
    };

    let peakGroup: THREE.Group | null = null;
    if (manifest.peak_activation) {
      peakGroup = new THREE.Group();
      peakGroup.position.fromArray(manifest.peak_activation.position_mm);
      const peakCore = new THREE.Mesh(
        new THREE.SphereGeometry(2.8, 16, 12),
        new THREE.MeshBasicMaterial({ color: 0xfde047, depthTest: false }),
      );
      peakCore.renderOrder = 11;
      const peakHalo = new THREE.Mesh(
        new THREE.SphereGeometry(5.5, 16, 12),
        new THREE.MeshBasicMaterial({ color: 0xfacc15, wireframe: true, transparent: true, opacity: 0.45, depthTest: false }),
      );
      peakHalo.renderOrder = 10;
      peakGroup.add(peakCore, peakHalo);
      root.add(peakGroup);
    }

    const focusPoint = manifest.peak_activation ? new THREE.Vector3().fromArray(manifest.peak_activation.position_mm) : null;
    const resize = () => {
      renderer.setSize(element.clientWidth, element.clientHeight);
      camera.aspect = element.clientWidth / Math.max(1, element.clientHeight);
      camera.updateProjectionMatrix();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(element);
    resize();

    const reset = () => {
      stopFlight();
      setSelection(null);
      element.dataset.navigation = "overview";
      controls.target.set(0, 0, 0);
      camera.position.set(0, extent * 0.08, extent * 1.95);
      controls.update();
    };

    const setView = (view: CameraView) => {
      stopFlight();
      const d = extent * 1.85;
      const target = controls.target.clone();
      const offsets: Record<CameraView, THREE.Vector3> = {
        ap: new THREE.Vector3(0, extent * 0.05, d),
        pa: new THREE.Vector3(0, extent * 0.05, -d),
        right: new THREE.Vector3(-d, extent * 0.05, 0),
        left: new THREE.Vector3(d, extent * 0.05, 0),
        sup: new THREE.Vector3(0, d, extent * 0.05),
      };
      const destination = target.clone().add(offsets[view]);
      if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        camera.position.copy(destination);
        controls.update();
        return;
      }
      flight = {
        from: camera.position.clone(),
        to: destination,
        startTarget: controls.target.clone(),
        target,
        started: performance.now(),
        duration: 520,
      };
    };

    actions.current = {
      reset,
      setView,
      focus: () => {
        if (focusPoint) choose(focusPoint, "peak", "Pico de activación HiResCAM", extent * 1.65);
      },
      focusLayer: (id) => {
        const object = meshes.get(id);
        const layer = manifest.layers.find((l) => l.id === id);
        if (!object || !layer) return;
        root.updateMatrixWorld();
        const bounds = new THREE.Box3().setFromObject(object);
        const center = bounds.getCenter(new THREE.Vector3());
        const size = bounds.getSize(new THREE.Vector3());
        choose(root.worldToLocal(center.clone()), id, layer.name, Math.max(size.x, size.y, size.z) * 2.1);
      },
      focusAt: (point) => {
        root.updateMatrixWorld();
        flyTo(root.localToWorld(new THREE.Vector3(...point)), 105);
      },
      rotate: (x, y) => {
        stopFlight();
        const offset = camera.position.clone().sub(controls.target);
        const spherical = new THREE.Spherical().setFromVector3(offset);
        spherical.theta += x;
        spherical.phi = THREE.MathUtils.clamp(spherical.phi + y, 0.05, Math.PI - 0.05);
        camera.position.copy(controls.target).add(new THREE.Vector3().setFromSpherical(spherical));
        controls.update();
      },
      zoom: (scale) => {
        stopFlight();
        const offset = camera.position.clone().sub(controls.target).multiplyScalar(scale);
        offset.clampLength(controls.minDistance, controls.maxDistance);
        camera.position.copy(controls.target).add(offset);
        controls.update();
      },
    };

    let press: { x: number; y: number; id: number } | null = null;
    const pointerDown = (event: PointerEvent) => {
      if (event.button === 0) press = { x: event.clientX, y: event.clientY, id: event.pointerId };
    };
    const pointerUp = (event: PointerEvent) => {
      const start = press;
      press = null;
      if (!start || event.pointerId !== start.id || Math.hypot(event.clientX - start.x, event.clientY - start.y) > 5) return;
      const rect = renderer.domElement.getBoundingClientRect();
      const ray = new THREE.Raycaster();
      ray.setFromCamera(
        new THREE.Vector2(
          ((event.clientX - rect.left) / rect.width) * 2 - 1,
          -((event.clientY - rect.top) / rect.height) * 2 + 1,
        ),
        camera,
      );

      // Prioritize clicking a 3D detected nodule marker
      if (stateRef.current.showNodules && nodulePickTargets.length > 0) {
        const nodHit = ray.intersectObjects(nodulePickTargets, false)[0];
        if (nodHit) {
          const det = nodHit.object.userData.twinNodule as TwinNoduleDetection;
          choose(
            new THREE.Vector3(...det.position_mm),
            det.id,
            `Candidato ${det.id} · ${det.lobe_name}`,
            95,
          );
          return;
        }
      }

      const visibleLobes = [1, 2, 3, 4, 5].map((label) =>
        manifest.layers.some((l) => l.label === label && l.group === "anatomy" && stateRef.current.visible.has(l.id)) ? 1 : 0,
      );
      const heatPick = stateRef.current.heatmap ? heatVolume?.pick(ray.ray, stateRef.current.clipping, visibleLobes) : null;
      if (heatPick) {
        const layer = manifest.layers.find((l) => l.label === heatPick.label && l.group === "anatomy");
        choose(heatPick.point, layer?.id || "region", layer?.name || "Región pulmonar", 125);
        return;
      }
      const targets = manifest.layers
        .filter((l) => l.group === "anatomy" && stateRef.current.visible.has(l.id))
        .map((l) => meshes.get(l.id))
        .filter((o): o is THREE.Object3D => !!o);
      const hit = ray.intersectObjects(targets, true).find((h) => planes.every((plane) => plane.distanceToPoint(h.point) >= 0));
      if (!hit) return;
      const id = hit.object.userData.twinLayerId as string;
      const layer = manifest.layers.find((l) => l.id === id);
      root.updateMatrixWorld();
      choose(root.worldToLocal(hit.point.clone()), id, layer?.name || "Región pulmonar", selectionRef.current?.layerId === id ? 85 : 150);
    };
    renderer.domElement.addEventListener("pointerdown", pointerDown);
    renderer.domElement.addEventListener("pointerup", pointerUp);

    async function loadMeshes() {
      try {
        for (const layer of manifest!.layers) {
          const response = await fetch(twinAssetUrl(twinManifestUrl(request.alias), layer.url), {
            signal: abort.signal,
            cache: "no-store",
            credentials: "omit",
          });
          if (!response.ok) throw new Error("No se pudo descargar una de las superficies locales.");
          const gltf = await loader.parseAsync(await response.arrayBuffer(), "");
          if (abort.signal.aborted) {
            gltf.scene.traverse((node) => {
              if (node instanceof THREE.Mesh) {
                node.geometry.dispose();
                (Array.isArray(node.material) ? node.material : [node.material]).forEach((m) => m.dispose());
              }
            });
            return;
          }
          const isLobe = layer.group === "anatomy" && (layer.label ?? 0) <= 5;
          gltf.scene.traverse((node) => {
            if (node instanceof THREE.Mesh) {
              node.userData.twinLayerId = layer.id;
              const old = node.material;
              (Array.isArray(old) ? old : [old]).forEach((m) => m.dispose());
              if (isLobe) {
                node.material = new THREE.MeshPhysicalMaterial({
                  color: layer.color,
                  roughness: 0.62,
                  metalness: 0,
                  clearcoat: 0.08,
                  clearcoatRoughness: 0.65,
                  transparent: true,
                  opacity: 0.34,
                  side: THREE.FrontSide,
                  depthWrite: false,
                  clippingPlanes: planes,
                  clipShadows: true,
                });
              } else {
                node.material = new THREE.MeshStandardMaterial({
                  color: layer.color,
                  roughness: layer.label && layer.label >= 6 ? 0.38 : 0.5,
                  metalness: layer.label && layer.label >= 6 ? 0.08 : 0.04,
                  transparent: true,
                  opacity: layer.label && layer.label >= 6 ? 0.96 : 0.6,
                  side: THREE.FrontSide,
                  depthWrite: !!(layer.label && layer.label >= 6),
                  clippingPlanes: planes,
                  clipShadows: true,
                });
              }
            }
          });
          meshes.set(layer.id, gltf.scene);
          root.add(gltf.scene);
        }
        heatVolume = await createTwinHeatVolume(manifest!, twinManifestUrl(request.alias), abort.signal);
        if (abort.signal.aborted) {
          heatVolume?.dispose();
          return;
        }
        if (heatVolume) scene.add(heatVolume.mesh);
        if (!abort.signal.aborted) setStatus("Modelo 3D listo");
      } catch (cause) {
        if (!abort.signal.aborted) setError(cause instanceof Error ? cause.message : "No se pudieron cargar las superficies.");
      }
    }
    void loadMeshes();

    let frame = 0;
    const clock = new THREE.Timer();
    const draw = () => {
      clock.update();
      const current = stateRef.current;
      const breath = current.breathing ? Math.sin(clock.getElapsed() * Math.PI * 0.4) * 0.012 : 0;
      root.scale.set(1 + breath, 1 + breath, 1 + breath * 1.5);
      root.position.set((-ex * root.scale.x) / 2, (-ez * root.scale.z) / 2, (ey * root.scale.y) / 2);

      const selectedId = selectionRef.current?.layerId;
      const selectedLobe =
        manifest.layers.find((layer) => layer.id === selectedId && layer.group === "anatomy")?.label ??
        manifest.nodule_detections?.find((item) => item.id === selectedId)?.lobe_id ??
        manifest.hotspots?.find((item) => item.id === selectedId)?.lobe_id;
      const focusedLobe = selectedLobe && selectedLobe >= 1 && selectedLobe <= 5 ? selectedLobe : current.isolateLobe;
      for (const layer of manifest.layers) {
        const object = meshes.get(layer.id);
        if (!object) continue;
        object.visible = current.visible.has(layer.id);
        object.traverse((node) => {
          if (node instanceof THREE.Mesh) {
            const material = node.material as THREE.MeshStandardMaterial;
            const isLobe = layer.group === "anatomy" && (layer.label || 0) <= 5;
            const dimmed = isLobe && focusedLobe !== null && layer.label !== focusedLobe;
            if (layer.group === "activation") {
              material.opacity = 0.85;
            } else if (layer.group === "comparison") {
              material.opacity = 0.3;
              material.wireframe = true;
            } else if (layer.label && layer.label >= 6) {
              material.opacity = 0.96;
            } else if (dimmed) {
              material.opacity = 0.13;
              material.color.set("#64748b");
            } else {
              material.opacity = current.heatmap && heatVolume
                ? Math.min(focusedLobe ? 0.45 : 0.25, current.opacity)
                : current.opacity;
              material.color.set(layer.color).lerp(mutedAnatomy, 0.32);
            }
          }
        });
      }

      noduleGroup.visible = current.showNodules;
      planes[0].constant = ex * (current.clipping[0] - 0.5) + 0.1;
      planes[1].constant = ey * (current.clipping[1] - 0.5) + 0.1;
      planes[2].constant = ez * (current.clipping[2] - 0.5) + 0.1;
      if (peakGroup) peakGroup.visible = current.peak && current.heatmap;

      const selected = selectionRef.current;
      selectedMarker.visible = !!selected;
      selectedRing.visible = !!selected;
      marginSphere.visible = !!selected && current.marginMm > 0;
      marginWire.visible = !!selected && current.marginMm > 0;
      if (selected) {
        const pt = voxelToPoint(selected.voxel, manifest);
        selectedMarker.position.fromArray(pt);
        selectedRing.position.fromArray(pt);
        selectedRing.lookAt(camera.position);
        if (current.marginMm > 0) {
          marginSphere.position.fromArray(pt);
          marginSphere.scale.setScalar(current.marginMm);
          marginWire.position.fromArray(pt);
          marginWire.scale.setScalar(current.marginMm);
        }
      }

      if (current.orbit && !flight) {
        const offset = camera.position.clone().sub(controls.target);
        const spherical = new THREE.Spherical().setFromVector3(offset);
        spherical.theta += 0.008;
        camera.position.copy(controls.target).add(new THREE.Vector3().setFromSpherical(spherical));
      }

      if (flight) {
        const t = Math.min(1, (performance.now() - flight.started) / flight.duration);
        const ease = t * t * (3 - 2 * t);
        camera.position.lerpVectors(flight.from, flight.to, ease);
        controls.target.lerpVectors(flight.startTarget, flight.target, ease);
        if (t === 1) {
          stopFlight();
          element.dataset.navigation = "focused";
        }
      }
      controls.update();

      if (heatVolume) {
        const visibleLobes = [1, 2, 3, 4, 5].map((label) =>
          manifest.layers.some((l) => l.label === label && l.group === "anatomy" && current.visible.has(l.id)) ? 1 : 0,
        );
        heatVolume.mesh.visible = current.heatmap;
        heatVolume.update(camera, current.clipping, current.heatOpacity, [root.scale.x, root.scale.y, root.scale.z], visibleLobes);
      }

      renderer.render(scene, camera);
      frame = requestAnimationFrame(draw);
    };
    draw();

    return () => {
      abort.abort();
      cancelAnimationFrame(frame);
      observer.disconnect();
      controls.removeEventListener("start", stopFlight);
      controls.dispose();
      actions.current = null;
      renderer.domElement.removeEventListener("pointerdown", pointerDown);
      renderer.domElement.removeEventListener("pointerup", pointerUp);
      heatVolume?.dispose();
      scene.traverse((node) => {
        if (node instanceof THREE.Mesh) {
          node.geometry.dispose();
          const materials = Array.isArray(node.material) ? node.material : [node.material];
          materials.forEach((m) => m.dispose());
        }
      });
      clock.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, [manifest, request.alias]);

  const toggle = (id: string) =>
    setState((previous) => {
      const visible = new Set(previous.visible);
      if (visible.has(id)) visible.delete(id);
      else visible.add(id);
      return { ...previous, visible };
    });

  const applyPreset = (preset: ScenePreset) => {
    const focusLobe = manifest?.nodule_detections?.[0]?.lobe_id ?? manifest?.hotspots?.[0]?.lobe_id ?? null;
    if (preset === "anatomy") {
      setState((s) => ({ ...s, preset, heatmap: false, opacity: 0.72, isolateLobe: null }));
    } else if (preset === "glass_ai") {
      setState((s) => ({ ...s, preset, heatmap: true, opacity: 0.48, isolateLobe: null }));
    } else {
      setState((s) => ({ ...s, preset, heatmap: true, opacity: 0.55, isolateLobe: focusLobe }));
    }
  };

  const focusVoxelAndOpen = (voxel: TwinPoint, id: string, name: string, lobeId?: number) => {
    if (!manifest) return;
    setSelection({ voxel, layerId: id, name });
    setState((s) => ({
      ...s,
      clipping: [1, 1, 1],
      peak: true,
      isolateLobe: s.preset === "isolate" && lobeId ? lobeId : s.isolateLobe,
    }));
    actions.current?.focusAt(voxelToPoint(voxel, manifest));
  };

  const focusNodule = (det: TwinNoduleDetection) => {
    setState((s) => ({ ...s, showNodules: true }));
    focusVoxelAndOpen(
      det.source_voxel,
      det.id,
      `Candidato ${det.id} · ${det.lobe_name}`,
      det.lobe_id,
    );
  };

  const focusHotspot = (hs: TwinHotspot) => {
    setState((s) => ({ ...s, heatmap: true, preset: "glass_ai" }));
    focusVoxelAndOpen(
      hs.source_voxel,
      hs.id,
      `Foco HiResCAM #${hs.rank} (${(hs.intensity * 100).toFixed(0)}% · ${hs.lobe_name})`,
      hs.lobe_id,
    );
  };

  const pointSelected = (voxel: TwinPoint) => {
    if (!manifest) return;
    setSelection({ layerId: "region", name: "Punto en la TC", voxel });
    actions.current?.focusAt(voxelToPoint(voxel, manifest));
  };

  useEffect(() => {
    const controller = new AbortController();
    listTwinCases(controller.signal).then(setCases).catch(() => {});
    return () => controller.abort();
  }, [request.attempt]);

  const runningJobId = job?.status === "running" ? job.job_id : null;

  useEffect(() => {
    if (!runningJobId) return;
    let active = true;
    const controller = new AbortController();
    const timer = window.setInterval(async () => {
      try {
        const updated = await getTwinJob(runningJobId, controller.signal);
        if (!active) return;
        setJob(updated);
        if (updated.status === "done") {
          window.clearInterval(timer);
          setAlias(updated.alias);
          setError(null);
          setManifest(null);
          setSelection(null);
          setSelectedFiles([]);
          setUploadAlias("");
          setAssumeHu(false);
          setCases((available) => available.some((study) => study.alias === updated.alias)
            ? available
            : [...available, { alias: updated.alias }]);
          setUploadOpen(false);
          setStatus("Cargando nuevo gemelo 3D reconstruido…");
          setRequest((r) => ({ alias: updated.alias, attempt: r.attempt + 1 }));
        } else if (updated.status === "error") {
          window.clearInterval(timer);
          setUploadError(updated.error || updated.message);
        }
      } catch {
        // Keep polling while local worker completes MONAI/RetinaNet/v3
      }
    }, 1500);
    return () => {
      active = false;
      controller.abort();
      window.clearInterval(timer);
    };
  }, [runningJobId]);

  const openAlias = (targetAlias: string) => {
    try { twinManifestUrl(targetAlias); } catch (cause) { setError((cause as Error).message); return; }
    setAlias(targetAlias);
    setError(null);
    setManifest(null);
    setSelection(null);
    setStatus("Conectando con los artefactos locales…");
    setRequest((r) => ({ alias: targetAlias, attempt: r.attempt + 1 }));
  };

  const uploadBusy = sendingStudy || job?.status === "running";
  const hasNifti = selectedFiles.some((file) => /\.nii(?:\.gz)?$/i.test(file.name));

  const handleUpload = async (event: React.FormEvent) => {
    event.preventDefault();
    if (uploadBusy) return;
    if (!selectedFiles.length) {
      setUploadError("Selecciona uno o varios archivos .dcm, un .zip de serie CT o un archivo .nii / .nii.gz.");
      return;
    }
    if (hasNifti && !assumeHu) {
      setUploadError("Confirma que las intensidades del NIfTI están en unidades Hounsfield (HU).");
      return;
    }
    setUploadError(null);
    setError(null);
    setJob(null);
    setSendingStudy(true);
    try {
      const started = await uploadTwinStudy(selectedFiles, {
        alias: uploadAlias,
        assumeHu,
        ensemble,
        modelMode: "v3",
      });
      setJob(started);
    } catch (cause) {
      setUploadError(cause instanceof Error ? cause.message : "No se pudo iniciar la reconstrucción.");
    } finally {
      setSendingStudy(false);
    }
  };

  const nodules = manifest?.nodule_detections ?? [];
  const hotspots = manifest?.hotspots ?? [];
  const lungSummary = manifest?.lung_summary ?? null;
  const canShowHeat = Boolean(manifest?.exploration?.heatmap_available);
  const comparisonLayers = manifest?.layers.filter((layer) => layer.group === "comparison") ?? [];
  const activationLayer = manifest?.layers.find((layer) => layer.group === "activation");
  let slicePoint = selection;
  if (!slicePoint && manifest) {
    const [depth, rows, columns] = manifest.shape_zyx;
    slicePoint = {
      layerId: "overview",
      name: "Vista general",
      voxel: [Math.floor(columns / 2), Math.floor(rows / 2), Math.floor(depth / 2)],
    };
  }
  const resetView = () => {
    actions.current?.reset();
    setState((s) => ({ ...s, clipping: [1, 1, 1], breathing: false, orbit: false, isolateLobe: null }));
  };

  return (
    <div className="space-y-3">
      <div className="rounded-xl border border-slate-200 bg-white px-3 py-2.5 shadow-xs">
        <div className="flex min-w-0 items-center gap-2">
          <button
            type="button"
            aria-expanded={uploadOpen}
            onClick={() => setUploadOpen((v) => !v)}
            className="inline-flex min-h-8 shrink-0 items-center gap-1.5 rounded-lg border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100"
          >
            <Upload className="h-3.5 w-3.5 text-sky-700" aria-hidden="true" />
            Subir estudio
            {uploadOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          </button>
          {cases.length > 0 && (
            <select aria-label="Estudios locales preparados" value={request.alias}
              onChange={(event) => openAlias(event.target.value)}
              className="min-h-8 min-w-0 max-w-56 flex-1 truncate rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-700 focus-visible:outline-2 focus-visible:outline-brand-primary">
              {!cases.some((item) => item.alias === request.alias) && <option value={request.alias}>{request.alias}</option>}
              {cases.map((item) => <option key={item.alias} value={item.alias}>{item.alias}</option>)}
            </select>
          )}
        </div>

        {uploadOpen && (
          <div className="mt-4 border-t border-slate-100 pt-4">
            <form className="grid grid-cols-1 gap-4 md:grid-cols-[1.4fr_0.8fr_auto] md:items-end" onSubmit={handleUpload}>
              <div>
                <label htmlFor="twin-upload-files" className="mb-1 block text-xs font-medium text-slate-700">
                  Serie de TC completa (.dcm, .zip, .nii o .nii.gz)
                </label>
                <input
                  id="twin-upload-files"
                  type="file"
                  multiple
                  accept=".dcm,.zip,.nii,.nii.gz"
                  disabled={uploadBusy}
                  onChange={(e) => { setSelectedFiles(Array.from(e.target.files || [])); setAssumeHu(false); }}
                  className="block w-full cursor-pointer rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-xs text-slate-700 file:mr-3 file:rounded-md file:border-0 file:bg-slate-900 file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-white hover:file:bg-slate-800"
                />
              </div>
              <div>
                <label htmlFor="twin-upload-alias" className="mb-1 block text-xs font-medium text-slate-700">
                  Alias local (opcional)
                </label>
                <Input
                  id="twin-upload-alias"
                  placeholder="ej. estudio_01"
                  value={uploadAlias}
                  disabled={uploadBusy}
                  onChange={(e) => setUploadAlias(e.target.value)}
                  maxLength={64}
                />
              </div>
              <Button type="submit" disabled={uploadBusy || selectedFiles.length === 0}>
                {uploadBusy ? (
                  <>
                    <Loader2 className="mr-1.5 inline h-4 w-4 animate-spin" aria-hidden="true" />
                    {sendingStudy ? "Enviando…" : "Procesando…"}
                  </>
                ) : (
                  "Reconstruir en 3D"
                )}
              </Button>
            </form>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-4 text-xs text-slate-600">
              <div className="flex flex-wrap gap-5">
                {hasNifti && (
                  <label className="inline-flex cursor-pointer items-center gap-2">
                    <input type="checkbox" checked={assumeHu} disabled={uploadBusy} onChange={(e) => setAssumeHu(e.target.checked)} className="accent-sky-700" />
                    Confirmar HU para NIfTI
                  </label>
                )}
                <label className="inline-flex cursor-pointer items-center gap-2">
                  <input type="checkbox" checked={ensemble} onChange={(e) => setEnsemble(e.target.checked)} className="accent-sky-700" />
                  Ensamble-3 semillas v3
                </label>
              </div>
              <form
                className="flex items-center gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  openAlias(alias);
                }}
              >
                <Input className="h-8 w-44 text-xs" value={alias} onChange={(e) => setAlias(e.target.value)} maxLength={64} placeholder="Alias en caché" />
                <Button type="submit" variant="secondary" size="sm">Abrir</Button>
              </form>
            </div>
          </div>
        )}
        {job?.status === "running" && (
          <p role="status" className="mt-3 rounded-xl border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-900">
            <strong>{job.alias}:</strong> {job.message}
          </p>
        )}
        {uploadError && <AlertBanner className="mt-3" variant="error" title="No se pudo procesar la subida" description={uploadError} />}
      </div>

      {error && <AlertBanner variant="error" title="No se pudo abrir el gemelo" description={error} />}

      <div className="overflow-hidden rounded-2xl border border-slate-800 bg-[#101923] text-slate-100 shadow-panel">
        <div className="relative z-10 flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-[#0c1420] px-3 py-2 sm:px-4">
          <div className="flex min-w-0 items-center gap-2">
            <Box className="size-4 shrink-0 text-sky-300" aria-hidden="true" />
            <h2 className="whitespace-nowrap text-sm font-semibold">Vista 3D</h2>
            <p role="status" className={status === "Modelo 3D listo" ? "sr-only" : "text-xs text-slate-400"}>{status}</p>
          </div>
          <div className="flex items-center gap-0.5 sm:gap-1" role="group" aria-label="Controles principales del gemelo">
            <TwinIconButton icon={Layers} label="Anatomía" disabled={!manifest} aria-pressed={Boolean(manifest && !state.heatmap)}
              active={Boolean(manifest && !state.heatmap)} onClick={() => applyPreset("anatomy")} />
            <TwinIconButton icon={Flame} label="Mapa de calor" disabled={!canShowHeat} aria-pressed={state.heatmap}
              active={state.heatmap} onClick={() => applyPreset(state.heatmap ? "anatomy" : "glass_ai")} />
            <span className="mx-1 h-5 border-l border-slate-800" aria-hidden="true" />
            <TwinIconButton icon={Scissors} label="Recorte" disabled={!manifest} aria-expanded={options === "clipping"}
              aria-controls={options === "clipping" ? "twin-clip-controls" : undefined} active={options === "clipping"}
              onClick={() => setOptions((open) => open === "clipping" ? null : "clipping")} />
            <TwinIconButton icon={RotateCcw} label="Restablecer vista" disabled={!manifest} onClick={resetView} />
            <TwinIconButton icon={SlidersHorizontal} label="Opciones" disabled={!manifest} aria-expanded={options === "layers"}
              aria-controls={options === "layers" ? "twin-layer-controls" : undefined} active={options === "layers"}
              onClick={() => setOptions((open) => open === "layers" ? null : "layers")} />
          </div>
        </div>
        {options === "clipping" && (
          <div id="twin-clip-controls" className="border-b border-slate-800 bg-[#0c1420]">
            <fieldset className="grid gap-3 px-4 py-3 sm:grid-cols-3">
              <legend className="sr-only">Planos de recorte</legend>
              {[{ name: "Sagital", axis: 0 }, { name: "Coronal", axis: 1 }, { name: "Axial", axis: 2 }].map(({ name, axis }) => (
                <label key={name} className="mt-2 block text-[11px] text-slate-300">
                  {name}
                  <input
                    aria-label={`Recorte ${name.toLowerCase()}`}
                    type="range"
                    min="0"
                    max="1"
                    step="0.005"
                    value={state.clipping[axis]}
                    onChange={(e) => {
                      const value = Number(e.target.value);
                      setState((s) => ({ ...s, clipping: s.clipping.map((n, i) => (i === axis ? value : n)) }));
                    }}
                    className="mt-0.5 w-full accent-sky-400"
                  />
                </label>
              ))}
            </fieldset>
          </div>
        )}

        {options === "layers" && (
          <div id="twin-layer-controls" className="max-h-[min(55dvh,26rem)] overflow-y-auto overscroll-contain border-b border-slate-800 bg-[#0c1420]">
            <nav aria-label="Vistas rápidas y margen" className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 px-4 py-3 text-xs text-slate-300">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="mr-1 text-[11px] uppercase tracking-wider text-slate-500">Vista:</span>
                {(
                  [
                    ["ap", "AP"],
                    ["pa", "PA"],
                    ["right", "Der."],
                    ["left", "Izq."],
                    ["sup", "Sup."],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    disabled={!manifest}
                    onClick={() => actions.current?.setView(id)}
                    className="rounded border border-slate-700 px-2 py-0.5 text-[11px] hover:border-sky-400 hover:text-white disabled:opacity-40"
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[11px] uppercase tracking-wider text-slate-500">Margen 3D:</span>
                {([0, 10, 20] as const).map((mm) => (
                  <button
                    key={mm}
                    type="button"
                    onClick={() => setState((s) => ({ ...s, marginMm: mm }))}
                    className={`rounded border px-2 py-0.5 text-[11px] transition ${
                      state.marginMm === mm
                        ? "border-emerald-400 bg-emerald-500/20 text-emerald-200 font-medium"
                        : "border-slate-700 text-slate-300 hover:text-white"
                    }`}
                  >
                    {mm === 0 ? "Off" : `${mm} mm`}
                  </button>
                ))}
              </div>
            </nav>
            <div className="flex flex-wrap gap-2 px-4 py-3" role="group" aria-label="Movimiento y foco">
              <button type="button" className={state.orbit ? CONTROL_ACTIVE : CONTROL} aria-pressed={state.orbit}
                disabled={reducedMotion} onClick={() => setState((s) => ({ ...s, orbit: !s.orbit }))}>
                <Orbit className="size-3.5" aria-hidden="true" /> Órbita 360°
              </button>
              <button type="button" className={state.breathing ? CONTROL_ACTIVE : CONTROL} aria-pressed={state.breathing}
                disabled={reducedMotion} onClick={() => setState((s) => ({ ...s, breathing: !s.breathing }))}>
                <Activity className="size-3.5" aria-hidden="true" /> Respiración ilustrativa
              </button>
              {canShowHeat && (
                <button type="button" className={state.preset === "isolate" ? CONTROL_ACTIVE : CONTROL}
                  aria-pressed={state.preset === "isolate"} onClick={() => applyPreset(state.preset === "isolate" ? "anatomy" : "isolate")}>
                  <Crosshair className="size-3.5" aria-hidden="true" /> Aislar lóbulo
                </button>
              )}
            </div>
            {(comparisonLayers.length > 0 || activationLayer) && (
              <div className="flex flex-wrap gap-x-5 gap-y-2 border-t border-slate-800 px-4 py-3 text-xs text-slate-300">
                {comparisonLayers.length > 0 && (
                  <div>
                    <label className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        className="accent-sky-400"
                        checked={comparisonLayers.every((layer) => state.visible.has(layer.id))}
                        onChange={(event) => {
                          const checked = event.target.checked;
                          setState((previous) => {
                            const visible = new Set(previous.visible);
                            for (const layer of comparisonLayers) {
                              if (checked) visible.add(layer.id);
                              else visible.delete(layer.id);
                            }
                            return { ...previous, visible };
                          });
                        }}
                      />
                      Superponer segundo estudio
                    </label>
                    {manifest?.registration && (
                      <p className="mt-1 text-slate-400">
                        {manifest.registration.quality === "unreliable" ? "Registro no fiable" : "Alineación exploratoria"}
                        {" · Dice pulmonar "}{manifest.registration.lung_dice.toFixed(3)}
                      </p>
                    )}
                  </div>
                )}
                {activationLayer && (
                  <label className="flex items-center gap-2">
                    <input type="checkbox" className="accent-sky-400" checked={state.visible.has(activationLayer.id)}
                      onChange={() => toggle(activationLayer.id)} />
                    Superficie de activación ≥ 0,60
                  </label>
                )}
              </div>
            )}
            <div className="grid items-start gap-4 px-4 pb-4 sm:grid-cols-2 xl:grid-cols-3">
              {/* MONAI 3D Nodule Candidates */}
              {nodules.length > 0 && (
                <section className="space-y-2 border-b border-slate-800 pb-3">
                  <div className="flex items-center justify-between">
                    <h3 className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-amber-300">
                      <Crosshair className="h-3.5 w-3.5" aria-hidden="true" />
                      Candidatos MONAI ({nodules.length})
                    </h3>
                    <label className="inline-flex items-center gap-1 text-[11px] text-slate-300">
                      <input
                        type="checkbox"
                        checked={state.showNodules}
                        onChange={(e) => setState((s) => ({ ...s, showNodules: e.target.checked }))}
                        className="accent-amber-400"
                      />
                      Ver
                    </label>
                  </div>
                  <div className="space-y-1.5">
                    {nodules.map((det) => (
                      <button
                        key={det.id}
                        type="button"
                        onClick={() => focusNodule(det)}
                        className="w-full rounded-lg border border-amber-500/30 bg-amber-500/10 p-2 text-left text-[11px] transition hover:border-amber-400 hover:bg-amber-500/20"
                      >
                        <div className="flex items-center justify-between font-semibold text-amber-100">
                          <span>{det.id} · Tamaño aprox. {det.diameter_mm} mm</span>
                          <span className="tabular-nums">{(det.confidence * 100).toFixed(0)}%</span>
                        </div>
                        <p className="mt-0.5 text-slate-300">{det.lobe_name}</p>
                        <p className="mt-0.5 text-[10px] text-slate-400">
                          Pleura {formatDist(det.distances_mm.pleura_mm)} · Art. {formatDist(det.distances_mm.artery_mm)} · {det.hu_profile.composition_label}
                        </p>
                      </button>
                    ))}
                  </div>
                </section>
              )}

              {/* Top-3 HiResCAM Hotspots */}
              {hotspots.length > 0 && (
                <section className="space-y-2 border-b border-slate-800 pb-3">
                  <h3 className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-rose-300">
                    <Focus className="h-3.5 w-3.5" aria-hidden="true" />
                    Top focos HiResCAM ({hotspots.length})
                  </h3>
                  <div className="space-y-1.5">
                    {hotspots.map((hs) => (
                      <button
                        key={hs.id}
                        type="button"
                        onClick={() => focusHotspot(hs)}
                        className="w-full rounded-lg border border-slate-700 bg-slate-900/70 p-2 text-left text-[11px] transition hover:border-sky-400 hover:bg-slate-800"
                      >
                        <div className="flex items-center justify-between font-semibold text-slate-100">
                          <span>Foco #{hs.rank} · {(hs.intensity * 100).toFixed(0)}%</span>
                          <span className="text-[10px] text-sky-300">Enfocar →</span>
                        </div>
                        <p className="mt-0.5 text-slate-300">{hs.lobe_name}</p>
                        <p className="mt-0.5 text-[10px] text-slate-400">
                          Pleura {formatDist(hs.distances_mm.pleura_mm)} · Art. {formatDist(hs.distances_mm.artery_mm)} · {hs.hu_profile.composition_label}
                        </p>
                      </button>
                    ))}
                  </div>
                </section>
              )}

              {/* Heatmap Controls */}
              {manifest?.exploration?.heatmap_available && (
                <div className="space-y-2 border-b border-slate-800 pb-3">
                  <label className="block text-[11px] text-slate-300">
                    Opacidad calor
                    <input
                      aria-label="Opacidad del mapa de calor continuo"
                      type="range"
                      min="0.1"
                      max="1"
                      step="0.05"
                      value={state.heatOpacity}
                      onChange={(e) => setState((s) => ({ ...s, heatOpacity: Number(e.target.value) }))}
                      className="mt-1 w-full accent-sky-400"
                    />
                  </label>
                </div>
              )}

              {/* Anatomical Structures */}
              <fieldset>
                <legend className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-slate-300">Estructuras MONAI</legend>
                {manifest?.layers.filter((l) => l.group === "anatomy").map((layer) => (
                  <div key={layer.id} className="mb-2 flex items-start gap-2 text-xs leading-4">
                    <label className="flex min-w-0 flex-1 cursor-pointer items-start gap-2">
                      <input type="checkbox" checked={state.visible.has(layer.id)} onChange={() => toggle(layer.id)} className="mt-0.5 accent-sky-400" />
                      <span className="mt-1 h-2 w-2 shrink-0 rounded-full" style={{ background: layer.color }} />
                      <span className="min-w-0">
                        <span className="block truncate text-slate-100">{layer.name}</span>
                        <span className="block text-[10px] text-slate-400">{layer.volume_ml?.toLocaleString("es-CO")} ml</span>
                      </span>
                    </label>
                    <button
                      type="button"
                      aria-label={`Explorar ${layer.name.toLowerCase()}`}
                      className="rounded border border-slate-700 px-1.5 py-0.5 text-[10px] text-sky-300 hover:bg-slate-800"
                      onClick={() => {
                        setState((s) => ({
                          ...s,
                          clipping: [1, 1, 1],
                          isolateLobe: s.preset === "isolate" && layer.label && layer.label <= 5 ? layer.label : s.isolateLobe,
                          visible: new Set([...s.visible, layer.id]),
                        }));
                        actions.current?.focusLayer(layer.id);
                      }}
                    >
                      Ver
                    </button>
                  </div>
                ))}
              </fieldset>

              <label className="block text-[11px] text-slate-300">
                Opacidad de lóbulos
                <input
                  aria-label="Opacidad de los lóbulos"
                  type="range"
                  min="0.08"
                  max="1"
                  step="0.04"
                  value={state.opacity}
                  onChange={(e) => setState((s) => ({ ...s, opacity: Number(e.target.value) }))}
                  className="mt-1 w-full accent-sky-400"
                />
              </label>
            </div>
          </div>
        )}
        <div className="grid min-w-0 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
          <div className="relative min-h-[340px] min-w-0 sm:min-h-[440px] lg:min-h-[550px]">
            <div
              ref={host}
              className="absolute inset-0 h-full w-full touch-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-sky-300"
              role="application"
              tabIndex={0}
              aria-label="Gemelo pulmonar 3D. Arrastre para rotar, rueda para ampliar, clic para inspeccionar."
              onKeyDown={(e) => {
                if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "+", "-", "=", "0"].includes(e.key)) e.preventDefault();
                if (e.key === "ArrowLeft") actions.current?.rotate(-0.1, 0);
                if (e.key === "ArrowRight") actions.current?.rotate(0.1, 0);
                if (e.key === "ArrowUp") actions.current?.rotate(0, -0.1);
                if (e.key === "ArrowDown") actions.current?.rotate(0, 0.1);
                if (["+", "="].includes(e.key)) actions.current?.zoom(0.9);
                if (e.key === "-") actions.current?.zoom(1.1);
                if (e.key === "0") resetView();
              }}
            />
            {state.heatmap && canShowHeat && (
              <div role="group" aria-label="Escala de atribución HiResCAM" className="pointer-events-none absolute right-3 top-3 w-28 rounded-lg border border-slate-700/80 bg-slate-950/90 px-2.5 py-1.5 text-[10px] text-slate-300 sm:right-4 sm:top-4">
                <p className="mb-1 font-medium text-white">HiResCAM</p>
                <div className="h-1 rounded-full" style={{ background: "linear-gradient(to right,#1b3e9f,#00a7c0,#70cf72,#ffc42b,#d4004f)" }} />
                <div className="mt-1 flex justify-between"><span>Baja</span><span>Alta</span></div>
              </div>
            )}
            {manifest && (
              <div className="pointer-events-none absolute inset-x-3 bottom-3 flex items-end gap-2 sm:inset-x-4 sm:bottom-4">
                <details className="pointer-events-auto relative group/gestures">
                  <summary title="Controles del visor 3D" className={`${twinIconControl} list-none cursor-pointer border-slate-700/80 bg-slate-950/85 text-slate-300 hover:text-white group-open/gestures:border-sky-800 group-open/gestures:text-sky-200 [&::-webkit-details-marker]:hidden`}>
                    <Move className="size-4" aria-hidden="true" />
                    <span className="sr-only">Controles del visor 3D</span>
                  </summary>
                  <ul className="absolute bottom-full left-0 z-10 mb-2 w-max max-w-[calc(100vw-4rem)] space-y-2 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2.5 text-xs text-slate-200 shadow-lg">
                    <li className="flex items-center gap-2"><Hand className="size-3.5 shrink-0 text-sky-300" aria-hidden="true" /> Arrastra o usa las flechas para girar</li>
                    <li className="flex items-center gap-2"><Mouse className="size-3.5 shrink-0 text-sky-300" aria-hidden="true" /> Rueda, pellizca o usa + y − para ampliar o reducir</li>
                    <li className="flex items-center gap-2"><Crosshair className="size-3.5 shrink-0 text-sky-300" aria-hidden="true" /> Pulsa un punto para inspeccionarlo</li>
                  </ul>
                </details>
                {state.marginMm > 0 && selection && (
                  <span title="Radio de referencia" className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-slate-950/85 px-2 text-xs text-slate-200">
                    <CircleDashed className="size-3.5" aria-hidden="true" />
                    <span className="sr-only">Radio de referencia </span>{state.marginMm} mm
                  </span>
                )}
                {state.heatmap && manifest.peak_activation && (
                  <TwinIconButton icon={Focus} label="Ver pico" tooltipAbove className="pointer-events-auto ml-auto rounded-lg border border-slate-700/80 bg-slate-950/85" onClick={() => {
                    setState((s) => ({ ...s, peak: true, clipping: [1, 1, 1] }));
                    actions.current?.focus();
                  }} />
                )}
              </div>
            )}
          </div>
          <div className="min-w-0 border-t border-slate-800 bg-[#0c1420] lg:border-t-0 lg:border-l">
            {manifest && slicePoint ? (
              <TwinSliceDetails
                key={request.alias}
                alias={request.alias}
                manifest={manifest}
                selection={slicePoint}
                inspected={selection !== null}
                onPoint={pointSelected}
                heatVisible={state.heatmap}
                heatOpacity={state.heatOpacity}
              />
            ) : (
              <div className="p-4">
                <h2 className="text-sm font-semibold">Cortes de la TC</h2>
                <p className="mt-1 text-xs text-slate-400">Abre un estudio para explorar sus cortes.</p>
              </div>
            )}
          </div>
        </div>
      </div>

      {manifest && (lungSummary || nodules.length > 0 || hotspots.length > 0) && (
        <div className="grid items-start gap-3 lg:grid-cols-2">
          {lungSummary && (
            <details className="group rounded-xl border border-slate-200 bg-white shadow-xs">
              <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold text-slate-900 focus-visible:outline-2 focus-visible:outline-sky-600 [&::-webkit-details-marker]:hidden">
                <ChevronRight className="size-4 text-slate-500 group-open:rotate-90" aria-hidden="true" />
                Volumetría pulmonar
                <span className="ml-auto text-xs font-medium tabular-nums text-slate-600">{lungSummary.total_volume_ml.toLocaleString("es-CO")} ml</span>
              </summary>
              <div className="px-4 pb-4">
                <p className="text-xs text-slate-600">
                  Derecho <strong>{lungSummary.right_lung_ml.toLocaleString("es-CO")} ml</strong> · Izquierdo{" "}
                  <strong>{lungSummary.left_lung_ml.toLocaleString("es-CO")} ml</strong>
                </p>
                <div className="mt-3 flex h-3 w-full overflow-hidden rounded-full bg-slate-100">
                  {lungSummary.lobes.map((lobe) => (
                    <div
                      key={lobe.id}
                      style={{ width: `${lobe.percent}%`, background: lobe.color }}
                      title={`${lobe.name}: ${lobe.volume_ml} ml (${lobe.percent}%)`}
                    />
                  ))}
                </div>
                <div className="mt-3 grid grid-cols-2 gap-2 text-xs sm:grid-cols-3">
                  {lungSummary.lobes.map((lobe) => (
                    <div key={lobe.id} className="rounded-lg border border-slate-100 bg-slate-50 px-2.5 py-1.5">
                      <div className="flex items-center gap-1.5">
                        <span className="h-2 w-2 rounded-full" style={{ background: lobe.color }} />
                        <span className="truncate font-medium text-slate-700">{lobe.name.replace("Lóbulo ", "")}</span>
                      </div>
                      <p className="mt-0.5 tabular-nums text-slate-600">{lobe.volume_ml} ml ({lobe.percent}%)</p>
                    </div>
                  ))}
                </div>
              </div>
            </details>
          )}

          <details className="group rounded-xl border border-slate-200 bg-white shadow-xs">
            <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold text-slate-900 focus-visible:outline-2 focus-visible:outline-sky-600 [&::-webkit-details-marker]:hidden">
              <ChevronRight className="size-4 text-slate-500 group-open:rotate-90" aria-hidden="true" />
              Candidatos del detector
              {manifest.nodule_detector_meta?.status === "ok" && (
                <span className="ml-auto text-xs font-medium tabular-nums text-slate-600">{nodules.length}</span>
              )}
            </summary>
            <div className="px-4 pb-4">
              {nodules.length > 0 ? (
                <div className="space-y-2 text-xs">
                  {nodules.map((det) => (
                    <div key={det.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-100 bg-amber-50/50 px-3 py-2">
                      <div>
                        <p className="font-semibold text-slate-900">
                          {det.id} · {det.lobe_name} · tamaño aproximado {det.diameter_mm} mm
                        </p>
                        <p className="text-slate-600">
                          {det.hu_profile.composition_label} ({det.hu_profile.mean_hu} HU) · Pleura: {formatDist(det.distances_mm.pleura_mm)} · Arteria: {formatDist(det.distances_mm.artery_mm)}
                        </p>
                      </div>
                      <Button type="button" variant="secondary" size="sm" onClick={() => focusNodule(det)}>Enfocar</Button>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-slate-600">
                  {manifest.nodule_detector_meta?.status === "ok"
                    ? "MONAI RetinaNet 3D no reportó candidatos por encima del umbral configurado en esta TC. Puedes explorar los focos HiResCAM de la derecha."
                    : manifest.nodule_detector_meta?.warning || "Explora los focos HiResCAM o selecciona cualquier punto del pulmón para consultar distancias y atenuación HU."}
                </p>
              )}
            </div>
          </details>
        </div>
      )}

      {manifest && (
        <details className="rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-700">
          <summary className="cursor-pointer font-medium">Detalles técnicos</summary>
          {manifest.prediction && (
            <p className="mt-3 text-xs">{manifest.prediction.modelo_version} · puntuación del modelo {(manifest.prediction.score * 100).toFixed(1)}%.</p>
          )}
          <p className="mt-3 text-xs">
            {manifest.shape_zyx.join(" × ")} vóxeles · espaciado {manifest.spacing_zyx_mm.map((v) => v.toFixed(2)).join(" × ")} mm ·{" "}
            {manifest.layers.reduce((sum, l) => sum + l.triangles, 0).toLocaleString("es-CO")} triángulos.
          </p>
          <ul className="mt-3 list-disc space-y-1.5 pl-5 text-xs">
            {manifest.warnings.map((warning, i) => <li key={i}>{warning}</li>)}
          </ul>
        </details>
      )}
    </div>
  );
}
