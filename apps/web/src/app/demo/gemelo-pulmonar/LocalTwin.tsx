"use client";
import dynamic from "next/dynamic";
const Viewer = dynamic(() => import("@/components/dicom/LungTwinViewer"), {
  ssr: false, loading: () => <p role="status">Cargando laboratorio 3D…</p>,
});
export default function LocalTwin() { return <Viewer />; }
