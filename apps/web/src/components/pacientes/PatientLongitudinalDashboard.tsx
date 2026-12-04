"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { GitBranch, Plus, Printer } from "lucide-react";
import { toast } from "sonner";
import { Card, CardContent, CardHeader } from "@/components/ui/Card";
import { Button, buttonVariants } from "@/components/ui/Button";
import { RiskBadge } from "@/components/ui/RiskBadge";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { BlindPendingBadge } from "@/components/ui/BlindPendingBadge";
import {
    formatDicomHeaderDate,
    formatStudyDateLabel,
    getLobarLabel,
    sortStudiesChronologically,
    summarizePatientEvolution,
    type PatientFollowupConfig,
    type PatientStudyItem,
} from "@/lib/patientLongitudinal";
import type { LobarLocation } from "@/lib/uploadReview";
import { PatientKpiStrip } from "./PatientKpiStrip";
import { LungLobesMap } from "./LungLobesMap";
import { RiskEvolutionChart } from "./RiskEvolutionChart";
import { MorphologyRadarChart } from "./MorphologyRadarChart";
import { LongitudinalCompareViewer } from "./LongitudinalCompareViewer";
import { FollowupSchedulerCard } from "./FollowupSchedulerCard";

export type PatientLongitudinalDashboardProps = {
    patient: {
        id: string;
        external_id: string;
        display_alias: string | null;
        created_at: string;
    };
    cleanNotes: string;
    followup: PatientFollowupConfig;
    studies: PatientStudyItem[];
};

export function PatientLongitudinalDashboard({
    patient,
    cleanNotes,
    followup,
    studies,
}: PatientLongitudinalDashboardProps) {
    const [selectedLobe, setSelectedLobe] = useState<LobarLocation | null>(null);

    const orderedAll = useMemo(() => sortStudiesChronologically(studies), [studies]);

    const filteredStudies = useMemo(
        () =>
            selectedLobe
                ? orderedAll.filter((s) => s.lobarLocation === selectedLobe)
                : orderedAll,
        [orderedAll, selectedLobe],
    );

    const globalSummary = useMemo(
        () => summarizePatientEvolution(orderedAll, followup),
        [orderedAll, followup],
    );

    const activeSummary = useMemo(
        () => summarizePatientEvolution(filteredStudies, followup),
        [filteredStudies, followup],
    );

    const defaultPair = activeSummary.defaultComparePair ?? globalSummary.defaultComparePair;
    const [selectedT0Id, setSelectedT0Id] = useState<string>(defaultPair?.[0]?.id ?? "");
    const [selectedT1Id, setSelectedT1Id] = useState<string>(defaultPair?.[1]?.id ?? "");

    const resolvedT0Id = filteredStudies.some((s) => s.id === selectedT0Id)
        ? selectedT0Id
        : (defaultPair?.[0]?.id ?? filteredStudies[0]?.id ?? "");
    const resolvedT1Id = filteredStudies.some((s) => s.id === selectedT1Id)
        ? selectedT1Id
        : (defaultPair?.[1]?.id ?? filteredStudies[filteredStudies.length - 1]?.id ?? "");

    const studyT0 = filteredStudies.find((s) => s.id === resolvedT0Id) ?? orderedAll.find((s) => s.id === resolvedT0Id) ?? null;
    const studyT1 = filteredStudies.find((s) => s.id === resolvedT1Id) ?? orderedAll.find((s) => s.id === resolvedT1Id) ?? null;

    const latestIso =
        globalSummary.latestStudy?.clinicalStudyDate ??
        globalSummary.latestStudy?.createdAt ??
        null;
    const activeLobeLabel = selectedLobe ? getLobarLabel(selectedLobe) : null;
    const displayTitle = patient.display_alias?.trim() || patient.external_id;

    return (
        <div className="space-y-6">
            {/* Cabecera exclusiva para impresión PDF */}
            <div className="hidden border-b border-slate-300 pb-4 print:block">
                <p className="text-xs font-bold uppercase tracking-wider text-slate-500">
                    OncoScan · Reporte Longitudinal de Paciente
                </p>
                <h1 className="mt-1 text-2xl font-bold text-slate-900">{displayTitle}</h1>
                <p className="text-xs text-slate-600">
                    Código: {patient.external_id} · Emitido: {new Date().toLocaleDateString("es-CO")}
                    {activeLobeLabel ? ` · Filtro anatómico: ${activeLobeLabel}` : ""}
                </p>
            </div>

            {/* Barra superior de acciones clínicas */}
            <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
                    {selectedLobe ? (
                        <span className="inline-flex items-center gap-2 rounded-full border border-brand-primary/30 bg-brand-primary/10 px-3 py-1 font-semibold text-brand-primary">
                            Filtro activo: {activeLobeLabel}
                            <button
                                type="button"
                                onClick={() => setSelectedLobe(null)}
                                className="underline hover:text-brand-primary-hover"
                            >
                                Quitar filtro
                            </button>
                        </span>
                    ) : (
                        <span>Mostrando todos los estudios del expediente ({orderedAll.length}).</span>
                    )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                    <Link
                        href={`/platform/upload?patientId=${patient.id}`}
                        className={buttonVariants({ variant: "primary", size: "md" })}
                    >
                        <Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />
                        Nuevo estudio
                    </Link>
                    <Button
                        type="button"
                        variant="secondary"
                        size="md"
                        onClick={() => {
                            toast.dismiss();
                            setTimeout(() => window.print(), 50);
                        }}
                    >
                        <Printer className="mr-1.5 h-4 w-4" aria-hidden="true" />
                        Imprimir evolución
                    </Button>
                </div>
            </div>

            {/* 4 KPIs evolutivos */}
            <PatientKpiStrip summary={activeSummary} />

            {/* Notas clínicas + Agenda de control cerrado */}
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                <FollowupSchedulerCard
                    patientId={patient.id}
                    initialFollowup={followup}
                    latestStudyIsoDate={latestIso}
                />

                <Card>
                    <CardHeader className="pb-3">
                        <h2 className="text-base font-bold text-slate-900">
                            Notas clínicas del expediente
                        </h2>
                    </CardHeader>
                    <CardContent className="pt-4">
                        {cleanNotes ? (
                            <p className="whitespace-pre-line text-sm text-slate-700">{cleanNotes}</p>
                        ) : (
                            <p className="text-sm text-slate-400">
                                Sin notas clínicas registradas para este paciente.
                            </p>
                        )}
                    </CardContent>
                </Card>
            </div>

            {/* Mapa lobar interactivo + Curva de riesgo IA */}
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
                <div className="lg:col-span-5">
                    <LungLobesMap
                        activeLobes={globalSummary.activeLobes}
                        selectedLobe={selectedLobe}
                        onSelectLobe={setSelectedLobe}
                    />
                </div>
                <div className="lg:col-span-7">
                    <RiskEvolutionChart
                        studies={filteredStudies}
                        blindPendingCount={activeSummary.blindPendingCount}
                        activeLobeLabel={activeLobeLabel}
                    />
                </div>
            </div>

            {/* Comparador visual T0 vs T1 + Radar morfológico */}
            <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
                <div className="xl:col-span-7">
                    <LongitudinalCompareViewer
                        studies={filteredStudies}
                        t0Id={resolvedT0Id}
                        t1Id={resolvedT1Id}
                        onChangeT0={setSelectedT0Id}
                        onChangeT1={setSelectedT1Id}
                    />
                </div>
                <div className="xl:col-span-5">
                    <MorphologyRadarChart studyT0={studyT0} studyT1={studyT1} />
                </div>
            </div>

            {/* Tabla cronológica con botón Adjuntar evolución */}
            <Card>
                <CardHeader className="pb-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                            <h2 className="text-base font-bold text-slate-900">
                                Línea de tiempo de estudios ({filteredStudies.length})
                            </h2>
                            <p className="text-xs text-slate-500">
                                Haz clic en &ldquo;Adjuntar evolución&rdquo; sobre cualquier estudio para vincular un nuevo control a esa misma zona anatómica.
                            </p>
                        </div>
                    </div>
                </CardHeader>
                <CardContent className="pt-4">
                    {filteredStudies.length === 0 ? (
                        <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50 p-6 text-center text-sm text-slate-500">
                            {selectedLobe ? (
                                <>
                                    No hay estudios registrados en <strong>{activeLobeLabel}</strong>.{" "}
                                    <button
                                        type="button"
                                        onClick={() => setSelectedLobe(null)}
                                        className="font-semibold text-brand-primary hover:underline"
                                    >
                                        Ver todos los lóbulos
                                    </button>
                                </>
                            ) : (
                                <>
                                    Este paciente aún no tiene estudios asociados.{" "}
                                    <Link
                                        href={`/platform/upload?patientId=${patient.id}`}
                                        className="font-semibold text-brand-primary hover:underline"
                                    >
                                        Subir primer estudio
                                    </Link>
                                </>
                            )}
                        </div>
                    ) : (
                        <div className="overflow-x-auto">
                            <table className="w-full text-sm">
                                <thead>
                                    <tr className="border-b border-slate-200 text-left text-xs font-semibold uppercase tracking-wider text-slate-500">
                                        <th className="pb-2.5 pr-4">Fecha</th>
                                        <th className="pb-2.5 pr-4">Estudio</th>
                                        <th className="pb-2.5 pr-4">Lóbulo</th>
                                        <th className="pb-2.5 pr-4">Serie</th>
                                        <th className="pb-2.5 pr-4">Riesgo IA</th>
                                        <th className="pb-2.5 pr-4">Estado</th>
                                        <th className="pb-2.5 text-right print:hidden">Acciones</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {[...filteredStudies].reverse().map((u) => {
                                        const isChild = Boolean(u.parentUploadId);
                                        const primaryDate = formatStudyDateLabel(
                                            u.studyDate,
                                            u.createdAt,
                                            u.clinicalStudyDate,
                                        );
                                        const dicomDate = formatDicomHeaderDate(u.studyDate);
                                        return (
                                            <tr key={u.id} className="border-b border-slate-100 hover:bg-slate-50/70">
                                                <td className="py-3 pr-4 whitespace-nowrap text-xs font-medium text-slate-600">
                                                    <div>{primaryDate}</div>
                                                    {dicomDate && dicomDate !== primaryDate && (
                                                        <div className="text-[10px] text-slate-400">
                                                            DICOM: {dicomDate}
                                                        </div>
                                                    )}
                                                </td>
                                                <td className="py-3 pr-4">
                                                    <div className="max-w-[220px] truncate font-semibold text-slate-800">
                                                        {u.originalName}
                                                    </div>
                                                    {u.caseRef && (
                                                        <div className="text-[11px] text-slate-500">
                                                            Ref: {u.caseRef}
                                                        </div>
                                                    )}
                                                </td>
                                                <td className="py-3 pr-4">
                                                    <span className="rounded bg-slate-100 px-2 py-0.5 text-xs font-bold text-slate-700">
                                                        {getLobarLabel(u.lobarLocation, true)}
                                                    </span>
                                                </td>
                                                <td className="py-3 pr-4">
                                                    {isChild ? (
                                                        <span className="inline-flex items-center gap-1 rounded-full bg-brand-primary/10 px-2 py-0.5 text-[11px] font-semibold text-brand-primary">
                                                            <GitBranch className="h-3 w-3" aria-hidden="true" />
                                                            Evolución
                                                        </span>
                                                    ) : (
                                                        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                                                            Basal
                                                        </span>
                                                    )}
                                                </td>
                                                <td className="py-3 pr-4">
                                                    {u.blindPending ? (
                                                        <BlindPendingBadge />
                                                    ) : u.aiRiskLevel ? (
                                                        <div className="flex items-center gap-1.5">
                                                            <RiskBadge level={u.aiRiskLevel} />
                                                            {u.aiScore !== null && (
                                                                <span className="text-xs font-bold tabular-nums text-slate-700">
                                                                    {(u.aiScore * 100).toFixed(1)}%
                                                                </span>
                                                            )}
                                                        </div>
                                                    ) : (
                                                        <span className="text-slate-400">—</span>
                                                    )}
                                                </td>
                                                <td className="py-3 pr-4">
                                                    <StatusBadge status={u.uploadStatus} />
                                                </td>
                                                <td className="py-3 text-right whitespace-nowrap print:hidden">
                                                    <div className="inline-flex items-center gap-2">
                                                        <Link
                                                            href={`/platform/upload?patientId=${patient.id}&parentUploadId=${u.id}`}
                                                            className="inline-flex items-center gap-1 rounded-lg border border-brand-primary/30 bg-brand-primary/5 px-2.5 py-1 text-xs font-semibold text-brand-primary transition-colors hover:bg-brand-primary hover:text-white"
                                                        >
                                                            <GitBranch className="h-3 w-3" aria-hidden="true" />
                                                            Adjuntar evolución
                                                        </Link>
                                                        <Link
                                                            href={`/platform/uploads/${u.id}`}
                                                            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                                                        >
                                                            Ver
                                                        </Link>
                                                    </div>
                                                </td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                    )}
                </CardContent>
            </Card>
        </div>
    );
}
