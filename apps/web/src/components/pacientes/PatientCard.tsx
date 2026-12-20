import Link from "next/link";
import {
    Activity,
    ArrowDownRight,
    ArrowRight,
    ArrowUpRight,
    CalendarClock,
    FileStack,
    Minus,
    Plus,
} from "lucide-react";
import { RiskBadge } from "@/components/ui/RiskBadge";
import { BlindPendingBadge } from "@/components/ui/BlindPendingBadge";
import {
    formatStudyDateLabel,
    getLobarLabel,
    type PatientEvolutionSummary,
} from "@/lib/patientLongitudinal";
import { LOBAR_LOCATIONS } from "@/lib/uploadReview";

export type PatientCardProps = {
    patient: {
        id: string;
        external_id: string;
        display_alias: string | null;
        created_at: string;
    };
    summary: PatientEvolutionSummary;
};

function initialsFrom(name: string): string {
    const parts = name.trim().split(/\s+/).filter(Boolean);
    if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
    return name.slice(0, 2).toUpperCase() || "PA";
}

function TrendPill({ summary }: { summary: PatientEvolutionSummary }) {
    if (summary.trend === "insufficient" || summary.deltaScorePctPoints === null) {
        return null;
    }

    const signedDelta = `${summary.deltaScorePctPoints > 0 ? "+" : ""}${summary.deltaScorePctPoints.toFixed(1)} pp`;

    if (summary.trend === "progression") {
        return (
            <span className="inline-flex items-center gap-1 rounded-full bg-brand-danger/10 px-2 py-0.5 text-[11px] font-semibold text-brand-danger">
                <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                Subió {signedDelta}
            </span>
        );
    }

    if (summary.trend === "regression") {
        return (
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-700">
                <ArrowDownRight className="h-3.5 w-3.5" aria-hidden="true" />
                Bajó {signedDelta}
            </span>
        );
    }

    return (
        <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600">
            <Minus className="h-3.5 w-3.5" aria-hidden="true" />
            Estable ({signedDelta})
        </span>
    );
}

function FollowupChip({ summary }: { summary: PatientEvolutionSummary }) {
    const { status, label } = summary.followupStatus;
    if (status === "overdue") {
        return (
            <span className="inline-flex items-center gap-1 rounded-md border border-brand-danger/25 bg-brand-danger/10 px-2 py-0.5 text-[11px] font-semibold text-brand-danger">
                <CalendarClock className="h-3 w-3" aria-hidden="true" />
                {label}
            </span>
        );
    }
    if (status === "due_soon") {
        return (
            <span className="inline-flex items-center gap-1 rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-700">
                <CalendarClock className="h-3 w-3" aria-hidden="true" />
                {label}
            </span>
        );
    }
    if (status === "on_track") {
        return (
            <span className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700">
                <CalendarClock className="h-3 w-3" aria-hidden="true" />
                {label}
            </span>
        );
    }
    return (
        <span className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-500">
            <CalendarClock className="h-3 w-3" aria-hidden="true" />
            Control sin programar
        </span>
    );
}

export function PatientCard({ patient, summary }: PatientCardProps) {
    const title = patient.display_alias?.trim() || patient.external_id;
    const hasDistinctAlias = Boolean(patient.display_alias?.trim());
    const latestVisible = summary.latestVisibleAnalyzed;
    const latestAny = summary.latestStudy;
    const latestIsBlind = latestAny?.blindPending === true;

    const activeLobeKeys = LOBAR_LOCATIONS.map((l) => l.value).filter(
        (k) => summary.activeLobes[k].count > 0,
    );

    const lastStudyLabel = latestAny
        ? formatStudyDateLabel(
            latestAny.studyDate,
            latestAny.createdAt,
            latestAny.clinicalStudyDate,
        )
        : "Sin estudios";

    return (
        <article className="group relative flex min-w-0 flex-col justify-between rounded-2xl border border-slate-200/80 bg-brand-surface p-5 shadow-panel transition-[border-color,box-shadow] hover:border-brand-primary/30 hover:shadow-md motion-reduce:transition-none has-[a.card-link:focus-visible]:ring-2 has-[a.card-link:focus-visible]:ring-brand-primary has-[a.card-link:focus-visible]:ring-offset-2">
            <header className="flex items-start gap-3">
                <div
                    aria-hidden="true"
                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-sm font-bold text-brand-primary"
                >
                    {initialsFrom(title)}
                </div>
                <div className="min-w-0 flex-1">
                    <h2 className="truncate text-base font-bold text-slate-900">
                        <Link
                            href={`/platform/pacientes/${patient.id}`}
                            className="card-link outline-none after:absolute after:inset-0 after:content-[''] group-hover:text-brand-primary"
                        >
                            {title}
                        </Link>
                    </h2>
                    <p className="truncate text-xs font-mono text-slate-500">
                        {hasDistinctAlias ? patient.external_id : `Registrado ${new Date(patient.created_at).toLocaleDateString("es-CO")}`}
                    </p>
                </div>
            </header>

            <div className="mt-5 space-y-3.5">
                {/* Riesgo más reciente + tendencia evolutiva */}
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-100 bg-slate-50/80 px-3 py-2.5">
                    <div className="flex items-center gap-2">
                        {latestIsBlind ? (
                            <BlindPendingBadge />
                        ) : latestVisible ? (
                            <>
                                <RiskBadge level={latestVisible.aiRiskLevel} />
                                {latestVisible.aiScore !== null && (
                                    <span className="text-xs font-bold tabular-nums text-slate-700">
                                        {(latestVisible.aiScore * 100).toFixed(0)}%
                                    </span>
                                )}
                            </>
                        ) : (
                            <RiskBadge level={null} />
                        )}
                    </div>
                    <TrendPill summary={summary} />
                </div>

                {/* Conteo de estudios, último control y lóbulos */}
                <dl className="grid grid-cols-2 gap-2 text-xs">
                    <div className="rounded-lg bg-slate-50 px-2.5 py-2">
                        <dt className="flex items-center gap-1 text-[11px] font-medium text-slate-500">
                            <FileStack className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                            Estudios
                        </dt>
                        <dd className="mt-0.5 font-bold tabular-nums text-slate-800">
                            {summary.totalStudies}
                            {summary.chainsCount > 0 && (
                                <span className="ml-1 font-normal text-slate-500">
                                    · {summary.chainsCount} {summary.chainsCount === 1 ? "serie" : "series"}
                                </span>
                            )}
                        </dd>
                    </div>
                    <div className="rounded-lg bg-slate-50 px-2.5 py-2">
                        <dt className="flex items-center gap-1 text-[11px] font-medium text-slate-500">
                            <Activity className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                            Último TAC
                        </dt>
                        <dd className="mt-0.5 truncate font-semibold text-slate-800">
                            {lastStudyLabel}
                        </dd>
                    </div>
                </dl>

                {/* Lóbulos con historial + estado de agenda */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1">
                        {activeLobeKeys.length > 0 ? (
                            activeLobeKeys.map((lobe) => (
                                <span
                                    key={lobe}
                                    className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold tracking-wide text-slate-700"
                                    title={getLobarLabel(lobe)}
                                >
                                    {getLobarLabel(lobe, true)}
                                </span>
                            ))
                        ) : (
                            <span className="text-[11px] text-slate-400">Sin lóbulo asignado</span>
                        )}
                    </div>
                    <FollowupChip summary={summary} />
                </div>
            </div>

            <footer className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-brand-primary group-hover:underline">
                    Ver evolución
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </span>
                <Link
                    href={`/platform/upload?patientId=${patient.id}`}
                    className="relative z-10 inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 shadow-xs transition-colors hover:border-brand-primary/40 hover:bg-brand-primary/5 hover:text-brand-primary"
                >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    Control
                </Link>
            </footer>
        </article>
    );
}
