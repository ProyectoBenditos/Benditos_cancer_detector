"use client";

import {
    Area,
    CartesianGrid,
    ComposedChart,
    Line,
    ReferenceArea,
    ResponsiveContainer,
    Tooltip,
    XAxis,
    YAxis,
} from "recharts";
import { Card, CardContent, CardHeader } from "@/components/ui/Card";
import { EyeOff, TrendingUp } from "lucide-react";
import {
    formatStudyDateLabel,
    getLobarLabel,
    sortStudiesChronologically,
    type PatientStudyItem,
} from "@/lib/patientLongitudinal";

type RiskPoint = {
    id: string;
    label: string;
    scorePct: number;
    riskLevel: string;
    filename: string;
    lobe: string;
};

type TooltipProps = {
    active?: boolean;
    payload?: Array<{ payload: RiskPoint }>;
};

function RiskTooltip({ active, payload }: TooltipProps) {
    if (!active || !payload?.length) return null;
    const item = payload[0].payload;
    return (
        <div className="rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs shadow-lg">
            <p className="font-bold text-slate-900">{item.label}</p>
            <p className="mt-0.5 max-w-[200px] truncate text-slate-500">{item.filename}</p>
            <div className="mt-2 flex items-center gap-3">
                <span className="font-bold tabular-nums text-brand-primary">
                    Score: {item.scorePct.toFixed(1)}%
                </span>
                <span className="rounded bg-slate-100 px-1.5 py-0.5 font-semibold text-slate-700">
                    {item.lobe}
                </span>
                <span className="font-semibold text-slate-700">{item.riskLevel}</span>
            </div>
        </div>
    );
}

function bandShape(fill: string, fillOpacity: number) {
    return function RiskBandRect(props: {
        x?: number;
        y?: number;
        width?: number;
        height?: number;
    }) {
        return (
            <rect
                x={props.x}
                y={props.y}
                width={props.width}
                height={props.height}
                fill={fill}
                fillOpacity={fillOpacity}
            />
        );
    };
}

export function RiskEvolutionChart({
    studies,
    blindPendingCount,
    activeLobeLabel,
}: {
    studies: PatientStudyItem[];
    blindPendingCount: number;
    activeLobeLabel: string | null;
}) {
    const ordered = sortStudiesChronologically(studies);
    const points: RiskPoint[] = ordered
        .filter((s) => !s.blindPending && s.aiScore !== null)
        .map((s) => ({
            id: s.id,
            label: formatStudyDateLabel(s.studyDate, s.createdAt, s.clinicalStudyDate),
            scorePct: Math.round((s.aiScore ?? 0) * 1000) / 10,
            riskLevel: s.aiRiskLevel ?? "N/D",
            filename: s.originalName,
            lobe: getLobarLabel(s.lobarLocation, true),
        }));

    return (
        <Card className="flex flex-col">
            <CardHeader className="pb-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                        <h2 className="text-base font-bold text-slate-900">
                            Curva evolutiva de riesgo IA (%)
                        </h2>
                        <p className="text-xs text-slate-500">
                            {activeLobeLabel
                                ? `Mostrando estudios en ${activeLobeLabel}. Bandas: Bajo (<40%), Medio (40–70%), Alto (>70%).`
                                : "Progresión cronológica de score oncológico con bandas de riesgo clínico."}
                        </p>
                    </div>
                    {blindPendingCount > 0 && (
                        <span className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-600">
                            <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                            {blindPendingCount} oculto(s) por lectura ciega
                        </span>
                    )}
                </div>
            </CardHeader>
            <CardContent className="flex-1 pt-4">
                {points.length === 0 ? (
                    <div className="flex h-[260px] flex-col items-center justify-center rounded-xl border border-dashed border-slate-200 bg-slate-50/70 px-4 text-center">
                        <TrendingUp className="mb-2 h-8 w-8 text-slate-300" aria-hidden="true" />
                        <p className="text-sm font-semibold text-slate-600">
                            Sin mediciones IA visibles para graficar
                        </p>
                        <p className="mt-1 max-w-sm text-xs text-slate-500">
                            Analiza un estudio o revela las lecturas ciegas pendientes para visualizar la curva temporal.
                        </p>
                    </div>
                ) : (
                    <>
                        <div className="h-[260px] w-full min-w-0">
                            <ResponsiveContainer width="100%" height={260} minWidth={0}>
                                <ComposedChart data={points} margin={{ top: 10, right: 16, left: -12, bottom: 4 }}>
                                    <ReferenceArea
                                        y1={0}
                                        y2={40}
                                        ifOverflow="extendDomain"
                                        shape={bandShape("#10b981", 0.08)}
                                    />
                                    <ReferenceArea
                                        y1={40}
                                        y2={70}
                                        ifOverflow="extendDomain"
                                        shape={bandShape("#f59e0b", 0.09)}
                                    />
                                    <ReferenceArea
                                        y1={70}
                                        y2={100}
                                        ifOverflow="extendDomain"
                                        shape={bandShape("#D4004F", 0.09)}
                                    />
                                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                                    <XAxis
                                        dataKey="label"
                                        tick={{ fontSize: 11, fill: "#64748b" }}
                                        tickLine={false}
                                        axisLine={{ stroke: "#cbd5e1" }}
                                    />
                                    <YAxis
                                        domain={[0, 100]}
                                        unit="%"
                                        tick={{ fontSize: 11, fill: "#64748b" }}
                                        tickLine={false}
                                        axisLine={{ stroke: "#cbd5e1" }}
                                    />
                                    <Tooltip content={<RiskTooltip />} />
                                    <Area
                                        type="monotone"
                                        dataKey="scorePct"
                                        fill="#012641"
                                        fillOpacity={0.12}
                                        stroke="none"
                                    />
                                    <Line
                                        type="monotone"
                                        dataKey="scorePct"
                                        stroke="#012641"
                                        strokeWidth={2.5}
                                        dot={{ r: 5, fill: "#D4004F", stroke: "#ffffff", strokeWidth: 2 }}
                                        activeDot={{ r: 7, fill: "#012641" }}
                                    />
                                </ComposedChart>
                            </ResponsiveContainer>
                        </div>
                        {points.length === 1 && (
                            <p className="mt-2 text-center text-xs text-slate-500">
                                Punto basal registrado ({points[0].scorePct.toFixed(1)}%). Adjunta un control futuro para trazar la tendencia evolutiva.
                            </p>
                        )}
                    </>
                )}
            </CardContent>
        </Card>
    );
}
