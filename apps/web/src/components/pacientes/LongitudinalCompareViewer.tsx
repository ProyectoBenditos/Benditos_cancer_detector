"use client";

import { useState } from "react";
import Link from "next/link";
import { Columns2, Eye, EyeOff, Layers, SplitSquareHorizontal } from "lucide-react";
import { Card, CardContent, CardHeader } from "@/components/ui/Card";
import { RiskBadge } from "@/components/ui/RiskBadge";
import { BlindPendingBadge } from "@/components/ui/BlindPendingBadge";
import {
    formatStudyDateLabel,
    getLobarLabel,
    getStudyTimestamp,
    type PatientStudyItem,
} from "@/lib/patientLongitudinal";

type CompareMode = "side-by-side" | "curtain";

function StudyCanvas({
    study,
    label,
    showGradCam,
    gradCamOpacity,
}: {
    study: PatientStudyItem;
    label: string;
    showGradCam: boolean;
    gradCamOpacity: number;
}) {
    const canShowAi = !study.blindPending && showGradCam && Boolean(study.heatmapBase64);

    return (
        <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between text-xs">
                <span className="font-bold text-slate-800">{label}</span>
                {study.blindPending ? (
                    <BlindPendingBadge />
                ) : (
                    <div className="flex items-center gap-1.5">
                        <RiskBadge level={study.aiRiskLevel} />
                        {study.aiScore !== null && (
                            <span className="font-bold tabular-nums text-slate-700">
                                {(study.aiScore * 100).toFixed(1)}%
                            </span>
                        )}
                    </div>
                )}
            </div>

            <div className="relative aspect-square w-full overflow-hidden rounded-xl border border-slate-200 bg-black">
                {study.previewUrl ? (
                    <>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                            src={study.previewUrl}
                            alt={`Tomografía ${label}: ${study.originalName}`}
                            className="absolute inset-0 h-full w-full object-contain"
                        />
                        {canShowAi && study.heatmapBase64 && (
                            /* eslint-disable-next-line @next/next/no-img-element */
                            <img
                                src={`data:image/png;base64,${study.heatmapBase64}`}
                                alt={`Mapa Grad-CAM ${label}`}
                                style={{ opacity: gradCamOpacity }}
                                className="pointer-events-none absolute inset-0 h-full w-full object-contain"
                            />
                        )}
                    </>
                ) : (
                    <div className="flex h-full items-center justify-center p-4 text-center text-xs text-slate-400">
                        Vista previa axial no disponible para este archivo.
                    </div>
                )}

                <span className="absolute top-2 left-2 rounded bg-slate-900/80 px-2 py-0.5 text-[10px] font-bold text-white backdrop-blur-xs">
                    {formatStudyDateLabel(study.studyDate, study.createdAt, study.clinicalStudyDate)} · {getLobarLabel(study.lobarLocation, true)}
                </span>
            </div>

            <div className="flex items-center justify-between text-[11px] text-slate-500">
                <span className="truncate font-medium text-slate-700">{study.originalName}</span>
                <Link
                    href={`/platform/uploads/${study.id}`}
                    className="shrink-0 font-semibold text-brand-primary hover:underline"
                >
                    Abrir estudio →
                </Link>
            </div>
        </div>
    );
}

export function LongitudinalCompareViewer({
    studies,
    t0Id,
    t1Id,
    onChangeT0,
    onChangeT1,
}: {
    studies: PatientStudyItem[];
    t0Id: string;
    t1Id: string;
    onChangeT0: (id: string) => void;
    onChangeT1: (id: string) => void;
}) {
    const [viewMode, setViewMode] = useState<CompareMode>("side-by-side");
    const [showGradCam, setShowGradCam] = useState(true);
    const [gradCamOpacity, setGradCamOpacity] = useState(0.55);
    const [curtainPct, setCurtainPct] = useState(50);

    const studyT0 = studies.find((s) => s.id === t0Id) ?? studies[0] ?? null;
    const studyT1 = studies.find((s) => s.id === t1Id) ?? studies[studies.length - 1] ?? null;

    if (!studyT0 || !studyT1 || studies.length < 2) {
        return (
            <Card className="flex flex-col">
                <CardHeader className="pb-3">
                    <h2 className="text-base font-bold text-slate-900">
                        Comparador visual longitudinal (T0 vs. T1)
                    </h2>
                    <p className="text-xs text-slate-500">
                        Necesitas al menos 2 estudios del paciente para comparar cortes y mapas Grad-CAM en el tiempo.
                    </p>
                </CardHeader>
                <CardContent className="flex flex-1 flex-col items-center justify-center py-12 text-center">
                    <SplitSquareHorizontal className="mb-2 h-8 w-8 text-slate-300" aria-hidden="true" />
                    <p className="text-sm font-semibold text-slate-600">
                        Comparativa disponible a partir del segundo control
                    </p>
                    <p className="mt-1 max-w-xs text-xs text-slate-500">
                        Usa &ldquo;Adjuntar evolución&rdquo; sobre cualquier estudio para comparar progresión lado a lado o en cortina.
                    </p>
                </CardContent>
            </Card>
        );
    }

    const daysBetween = Math.round(
        Math.abs(getStudyTimestamp(studyT1) - getStudyTimestamp(studyT0)) / 86_400_000,
    );
    const bothScoresVisible =
        !studyT0.blindPending &&
        !studyT1.blindPending &&
        studyT0.aiScore !== null &&
        studyT1.aiScore !== null;
    const deltaPct = bothScoresVisible
        ? Math.round(((studyT1.aiScore ?? 0) - (studyT0.aiScore ?? 0)) * 1000) / 10
        : null;

    return (
        <Card className="flex flex-col">
            <CardHeader className="pb-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                        <h2 className="text-base font-bold text-slate-900">
                            Comparador visual longitudinal (T0 vs. T1)
                        </h2>
                        <p className="text-xs text-slate-500">
                            Compara dos cortes temporales lado a lado o mediante cortina deslizante.
                        </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 print:hidden">
                        <button
                            type="button"
                            onClick={() => setViewMode("side-by-side")}
                            aria-pressed={viewMode === "side-by-side"}
                            className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-semibold transition-colors ${
                                viewMode === "side-by-side"
                                    ? "border-brand-primary bg-brand-primary text-white"
                                    : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                            }`}
                        >
                            <Columns2 className="h-3.5 w-3.5" aria-hidden="true" />
                            Lado a lado
                        </button>
                        <button
                            type="button"
                            onClick={() => setViewMode("curtain")}
                            aria-pressed={viewMode === "curtain"}
                            className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-semibold transition-colors ${
                                viewMode === "curtain"
                                    ? "border-brand-primary bg-brand-primary text-white"
                                    : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                            }`}
                        >
                            <Layers className="h-3.5 w-3.5" aria-hidden="true" />
                            Cortina
                        </button>
                    </div>
                </div>
            </CardHeader>
            <CardContent className="space-y-4 pt-4">
                {/* Selectores de T0 y T1 */}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 print:hidden">
                    <div>
                        <label htmlFor="compare-t0" className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-slate-500">
                            Estudio base (T0)
                        </label>
                        <select
                            id="compare-t0"
                            value={studyT0.id}
                            onChange={(e) => onChangeT0(e.target.value)}
                            className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-800 outline-none focus:border-brand-primary"
                        >
                            {studies.map((s) => (
                                <option key={s.id} value={s.id}>
                                    {formatStudyDateLabel(s.studyDate, s.createdAt, s.clinicalStudyDate)} · {getLobarLabel(s.lobarLocation, true)} · {s.originalName}
                                </option>
                            ))}
                        </select>
                    </div>
                    <div>
                        <label htmlFor="compare-t1" className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-slate-500">
                            Estudio control (T1)
                        </label>
                        <select
                            id="compare-t1"
                            value={studyT1.id}
                            onChange={(e) => onChangeT1(e.target.value)}
                            className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-800 outline-none focus:border-brand-primary"
                        >
                            {studies.map((s) => (
                                <option key={s.id} value={s.id}>
                                    {formatStudyDateLabel(s.studyDate, s.createdAt, s.clinicalStudyDate)} · {getLobarLabel(s.lobarLocation, true)} · {s.originalName}
                                </option>
                            ))}
                        </select>
                    </div>
                </div>

                {/* Banda delta */}
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs">
                    <span className="font-medium text-slate-600">
                        Intervalo: <strong className="text-slate-900">{daysBetween} días</strong>
                    </span>
                    <span className="font-medium text-slate-600">
                        Zona:{" "}
                        <strong className="text-slate-900">
                            {studyT0.lobarLocation === studyT1.lobarLocation
                                ? getLobarLabel(studyT0.lobarLocation, true)
                                : `${getLobarLabel(studyT0.lobarLocation, true)} → ${getLobarLabel(studyT1.lobarLocation, true)}`}
                        </strong>
                    </span>
                    {deltaPct !== null ? (
                        <span
                            className={`font-bold tabular-nums ${
                                deltaPct >= 5
                                    ? "text-brand-danger"
                                    : deltaPct <= -5
                                        ? "text-emerald-700"
                                        : "text-slate-700"
                            }`}
                        >
                            Δ Riesgo: {deltaPct > 0 ? "+" : ""}{deltaPct.toFixed(1)} pp
                        </span>
                    ) : (
                        <span className="font-medium text-slate-500">Δ Riesgo pendiente</span>
                    )}
                </div>

                {/* Controles Grad-CAM */}
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-100 bg-white px-3 py-2 text-xs print:hidden">
                    <button
                        type="button"
                        onClick={() => setShowGradCam((v) => !v)}
                        className="inline-flex items-center gap-1.5 font-semibold text-slate-700 hover:text-brand-primary"
                    >
                        {showGradCam ? <Eye className="h-3.5 w-3.5" aria-hidden="true" /> : <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />}
                        {showGradCam ? "Grad-CAM visible" : "Grad-CAM oculto"}
                    </button>
                    {showGradCam && (
                        <label className="flex items-center gap-2 text-slate-600">
                            <span>Opacidad IA ({Math.round(gradCamOpacity * 100)}%)</span>
                            <input
                                type="range"
                                min={0}
                                max={1}
                                step={0.05}
                                value={gradCamOpacity}
                                onChange={(e) => setGradCamOpacity(Number(e.target.value))}
                                className="w-28 accent-brand-primary"
                            />
                        </label>
                    )}
                </div>

                {/* Lienzo comparativo */}
                {viewMode === "side-by-side" ? (
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                        <StudyCanvas
                            study={studyT0}
                            label="Basal (T0)"
                            showGradCam={showGradCam}
                            gradCamOpacity={gradCamOpacity}
                        />
                        <StudyCanvas
                            study={studyT1}
                            label="Control (T1)"
                            showGradCam={showGradCam}
                            gradCamOpacity={gradCamOpacity}
                        />
                    </div>
                ) : (
                    <div className="space-y-3">
                        <div className="relative mx-auto aspect-square w-full max-w-[360px] overflow-hidden rounded-xl border border-slate-200 bg-black">
                            {/* Capa base: T1 */}
                            {studyT1.previewUrl ? (
                                /* eslint-disable-next-line @next/next/no-img-element */
                                <img
                                    src={studyT1.previewUrl}
                                    alt={`Control T1: ${studyT1.originalName}`}
                                    className="absolute inset-0 h-full w-full object-contain"
                                />
                            ) : (
                                <div className="flex h-full items-center justify-center text-xs text-slate-400">
                                    Sin imagen T1
                                </div>
                            )}
                            {!studyT1.blindPending && showGradCam && studyT1.heatmapBase64 && (
                                /* eslint-disable-next-line @next/next/no-img-element */
                                <img
                                    src={`data:image/png;base64,${studyT1.heatmapBase64}`}
                                    alt="Grad-CAM T1"
                                    style={{ opacity: gradCamOpacity }}
                                    className="pointer-events-none absolute inset-0 h-full w-full object-contain"
                                />
                            )}

                            {/* Capa revelada: T0 a la izquierda */}
                            <div
                                className="pointer-events-none absolute inset-0 overflow-hidden"
                                style={{ clipPath: `inset(0 ${100 - curtainPct}% 0 0)` }}
                            >
                                {studyT0.previewUrl && (
                                    /* eslint-disable-next-line @next/next/no-img-element */
                                    <img
                                        src={studyT0.previewUrl}
                                        alt={`Basal T0: ${studyT0.originalName}`}
                                        className="absolute inset-0 h-full w-full object-contain"
                                    />
                                )}
                                {!studyT0.blindPending && showGradCam && studyT0.heatmapBase64 && (
                                    /* eslint-disable-next-line @next/next/no-img-element */
                                    <img
                                        src={`data:image/png;base64,${studyT0.heatmapBase64}`}
                                        alt="Grad-CAM T0"
                                        style={{ opacity: gradCamOpacity }}
                                        className="pointer-events-none absolute inset-0 h-full w-full object-contain"
                                    />
                                )}
                            </div>

                            <div
                                aria-hidden="true"
                                className="pointer-events-none absolute inset-y-0 z-10 w-0.5 bg-white shadow-[0_0_8px_rgba(0,0,0,0.85)]"
                                style={{ left: `${curtainPct}%` }}
                            />

                            <span className="absolute top-2 left-2 z-10 rounded bg-brand-primary/85 px-2 py-0.5 text-[10px] font-bold text-white">
                                T0 · {formatStudyDateLabel(studyT0.studyDate, studyT0.createdAt, studyT0.clinicalStudyDate)}
                            </span>
                            <span className="absolute top-2 right-2 z-10 rounded bg-brand-danger/85 px-2 py-0.5 text-[10px] font-bold text-white">
                                T1 · {formatStudyDateLabel(studyT1.studyDate, studyT1.createdAt, studyT1.clinicalStudyDate)}
                            </span>
                        </div>

                        <div className="mx-auto max-w-[360px] rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 print:hidden">
                            <div className="mb-1 flex justify-between text-[11px] font-semibold text-slate-600">
                                <span>← Basal T0 ({curtainPct}%)</span>
                                <span>Control T1 →</span>
                            </div>
                            <input
                                type="range"
                                aria-label="Deslizador comparativo entre estudio T0 y T1"
                                min={0}
                                max={100}
                                value={curtainPct}
                                onChange={(e) => setCurtainPct(Number(e.target.value))}
                                className="w-full accent-brand-primary"
                            />
                        </div>
                    </div>
                )}
            </CardContent>
        </Card>
    );
}
