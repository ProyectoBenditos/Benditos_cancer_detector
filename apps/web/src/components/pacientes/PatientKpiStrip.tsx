"use client";

import { Activity, CalendarClock, Clock, FileStack } from "lucide-react";
import { Card, CardContent } from "@/components/ui/Card";
import { RiskBadge } from "@/components/ui/RiskBadge";
import { BlindPendingBadge } from "@/components/ui/BlindPendingBadge";
import { formatStudyDateLabel, type PatientEvolutionSummary } from "@/lib/patientLongitudinal";

export function PatientKpiStrip({ summary }: { summary: PatientEvolutionSummary }) {
    const latestAny = summary.latestStudy;
    const latestVisible = summary.latestVisibleAnalyzed;
    const latestIsBlind = latestAny?.blindPending === true;

    const deltaLabel =
        summary.deltaScorePctPoints !== null
            ? `${summary.deltaScorePctPoints > 0 ? "+" : ""}${summary.deltaScorePctPoints.toFixed(1)} pp vs. basal`
            : summary.analyzedVisibleCount === 1
                ? "Estudio basal único"
                : "Sin estudios analizados";

    const elapsedLabel =
        summary.elapsedDays === null
            ? "—"
            : summary.elapsedDays === 0
                ? "Día 0"
                : summary.elapsedDays >= 60
                    ? `${Math.round(summary.elapsedDays / 30)} meses (${summary.elapsedDays} d)`
                    : `${summary.elapsedDays} días`;

    const trendHeadline =
        summary.trend === "progression"
            ? "Progresión"
            : summary.trend === "regression"
                ? "Regresión"
                : summary.trend === "stable"
                    ? "Estable"
                    : "Basal";

    const trendClasses =
        summary.trend === "progression"
            ? "text-brand-danger"
            : summary.trend === "regression"
                ? "text-emerald-700"
                : "text-slate-800";

    return (
        <section aria-label="Indicadores evolutivos del paciente" className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {/* KPI 1: Riesgo actual y Delta */}
            <Card>
                <CardContent className="p-5">
                    <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-slate-500">
                        <span>Riesgo actual</span>
                        <Activity className="h-4 w-4 text-brand-primary" aria-hidden="true" />
                    </div>
                    <div className="mt-3 flex items-center gap-2.5">
                        {latestIsBlind ? (
                            <BlindPendingBadge />
                        ) : latestVisible ? (
                            <>
                                <RiskBadge level={latestVisible.aiRiskLevel} />
                                {latestVisible.aiScore !== null && (
                                    <span className="text-2xl font-bold tabular-nums text-slate-900">
                                        {(latestVisible.aiScore * 100).toFixed(1)}%
                                    </span>
                                )}
                            </>
                        ) : (
                            <span className="text-lg font-semibold text-slate-400">Sin análisis</span>
                        )}
                    </div>
                    <p className="mt-2 text-xs text-slate-500">
                        {latestIsBlind ? "Oculto por lectura ciega activa" : deltaLabel}
                    </p>
                </CardContent>
            </Card>

            {/* KPI 2: Tiempo en seguimiento */}
            <Card>
                <CardContent className="p-5">
                    <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-slate-500">
                        <span>Tiempo en seguimiento</span>
                        <Clock className="h-4 w-4 text-brand-primary" aria-hidden="true" />
                    </div>
                    <p className="mt-3 text-2xl font-bold tabular-nums text-slate-900">
                        {elapsedLabel}
                    </p>
                    <p className="mt-2 text-xs text-slate-500">
                        {summary.baselineStudy
                            ? `Desde ${formatStudyDateLabel(
                                summary.baselineStudy.studyDate,
                                summary.baselineStudy.createdAt,
                                summary.baselineStudy.clinicalStudyDate,
                            )}`
                            : "Sin fecha basal"}
                    </p>
                </CardContent>
            </Card>

            {/* KPI 3: Estudios y lóbulos activos */}
            <Card>
                <CardContent className="p-5">
                    <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-slate-500">
                        <span>Estudios y lóbulos</span>
                        <FileStack className="h-4 w-4 text-brand-primary" aria-hidden="true" />
                    </div>
                    <p className="mt-3 text-2xl font-bold tabular-nums text-slate-900">
                        {summary.totalStudies}{" "}
                        <span className="text-sm font-semibold text-slate-500">
                            {summary.totalStudies === 1 ? "estudio" : "estudios"}
                        </span>
                    </p>
                    <p className="mt-2 text-xs text-slate-500">
                        {summary.activeLobeCount}{" "}
                        {summary.activeLobeCount === 1 ? "lóbulo activo" : "lóbulos activos"}
                        {summary.chainsCount > 0 && ` · ${summary.chainsCount} ${summary.chainsCount === 1 ? "serie evolutiva" : "series evolutivas"}`}
                    </p>
                </CardContent>
            </Card>

            {/* KPI 4: Tendencia y próximo control */}
            <Card>
                <CardContent className="p-5">
                    <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-slate-500">
                        <span>Tendencia y control</span>
                        <CalendarClock className="h-4 w-4 text-brand-primary" aria-hidden="true" />
                    </div>
                    <p className={`mt-3 text-2xl font-bold ${trendClasses}`}>
                        {trendHeadline}
                    </p>
                    <p
                        className={`mt-2 text-xs font-medium ${
                            summary.followupStatus.status === "overdue"
                                ? "text-brand-danger"
                                : summary.followupStatus.status === "due_soon"
                                    ? "text-amber-700"
                                    : summary.followupStatus.status === "on_track"
                                        ? "text-emerald-700"
                                        : "text-slate-500"
                        }`}
                    >
                        {summary.followupStatus.label}
                    </p>
                </CardContent>
            </Card>
        </section>
    );
}
