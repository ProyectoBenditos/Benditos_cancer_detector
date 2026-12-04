"use client";

import {
    Legend,
    PolarAngleAxis,
    PolarGrid,
    PolarRadiusAxis,
    Radar,
    RadarChart,
    ResponsiveContainer,
    Tooltip,
} from "recharts";
import { Card, CardContent, CardHeader } from "@/components/ui/Card";
import { formatStudyDateLabel, type PatientStudyItem } from "@/lib/patientLongitudinal";
import { Radar as RadarIcon } from "lucide-react";

type RadarRow = {
    axis: string;
    t0: number;
    t1: number;
    t0Raw: string;
    t1Raw: string;
};

const RADAR_AXES: Array<{
    key: "subtlety" | "sphericity" | "margin" | "lobulation" | "spiculation" | "texture" | "calcification";
    label: string;
    max: number;
}> = [
    { key: "subtlety", label: "Sutileza", max: 5 },
    { key: "sphericity", label: "Esfericidad", max: 5 },
    { key: "margin", label: "Margen", max: 5 },
    { key: "lobulation", label: "Lobulación", max: 5 },
    { key: "spiculation", label: "Espiculación", max: 5 },
    { key: "texture", label: "Textura", max: 5 },
    { key: "calcification", label: "Calcificación", max: 6 },
];

type RadarTooltipProps = {
    active?: boolean;
    payload?: Array<{ payload: RadarRow }>;
};

function MorphologyTooltip({ active, payload }: RadarTooltipProps) {
    if (!active || !payload?.length) return null;
    const row = payload[0].payload;
    return (
        <div className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs shadow-lg">
            <p className="font-bold text-slate-900">{row.axis}</p>
            <p className="mt-1 text-slate-600">Basal (T0): <strong>{row.t0Raw}</strong></p>
            <p className="text-brand-danger">Control (T1): <strong>{row.t1Raw}</strong></p>
        </div>
    );
}

export function MorphologyRadarChart({
    studyT0,
    studyT1,
}: {
    studyT0: PatientStudyItem | null;
    studyT1: PatientStudyItem | null;
}) {
    const f0 = studyT0?.clinicalFeatures ?? null;
    const f1 = studyT1?.clinicalFeatures ?? null;
    const hasData = Boolean(f0 || f1);

    const data: RadarRow[] = RADAR_AXES.map(({ key, label, max }) => {
        const v0 = typeof f0?.[key] === "number" ? (f0[key] as number) : 0;
        const v1 = typeof f1?.[key] === "number" ? (f1[key] as number) : 0;
        const scale = max === 6 ? 5 / 6 : 1;
        return {
            axis: label,
            t0: Math.round(v0 * scale * 100) / 100,
            t1: Math.round(v1 * scale * 100) / 100,
            t0Raw: v0 > 0 ? `${v0}/${max}` : "N/D",
            t1Raw: v1 > 0 ? `${v1}/${max}` : "N/D",
        };
    });

    const t0Name = studyT0
        ? `T0 · ${formatStudyDateLabel(studyT0.studyDate, studyT0.createdAt, studyT0.clinicalStudyDate)}`
        : "T0";
    const t1Name = studyT1
        ? `T1 · ${formatStudyDateLabel(studyT1.studyDate, studyT1.createdAt, studyT1.clinicalStudyDate)}`
        : "T1";

    return (
        <Card className="flex flex-col">
            <CardHeader className="pb-3">
                <h2 className="text-base font-bold text-slate-900">
                    Perfil morfológico comparativo (LIDC-IDRI)
                </h2>
                <p className="text-xs text-slate-500">
                    Superposición de los 7 descriptores morfológicos entre el estudio base (T0) y el control (T1).
                </p>
            </CardHeader>
            <CardContent className="flex-1 pt-4">
                {!hasData ? (
                    <div className="flex h-[290px] flex-col items-center justify-center rounded-xl border border-dashed border-slate-200 bg-slate-50/70 px-4 text-center">
                        <RadarIcon className="mb-2 h-8 w-8 text-slate-300" aria-hidden="true" />
                        <p className="text-sm font-semibold text-slate-600">
                            Sin rasgos morfológicos registrados aún
                        </p>
                        <p className="mt-1 max-w-xs text-xs text-slate-500">
                            Al analizar los estudios con IA se guardan automáticamente los parámetros LIDC-IDRI para esta comparativa.
                        </p>
                    </div>
                ) : (
                    <div className="h-[290px] w-full min-w-0">
                        <ResponsiveContainer width="100%" height={290} minWidth={0}>
                            <RadarChart cx="50%" cy="50%" outerRadius="72%" data={data}>
                                <PolarGrid stroke="#e2e8f0" />
                                <PolarAngleAxis dataKey="axis" tick={{ fontSize: 11, fill: "#334155" }} />
                                <PolarRadiusAxis angle={30} domain={[0, 5]} tick={{ fontSize: 10, fill: "#94a3b8" }} />
                                <Tooltip content={<MorphologyTooltip />} />
                                {f0 && (
                                    <Radar
                                        name={t0Name}
                                        dataKey="t0"
                                        stroke="#012641"
                                        strokeWidth={2}
                                        fill="#012641"
                                        fillOpacity={0.18}
                                    />
                                )}
                                {f1 && studyT1?.id !== studyT0?.id && (
                                    <Radar
                                        name={t1Name}
                                        dataKey="t1"
                                        stroke="#D4004F"
                                        strokeWidth={2}
                                        fill="#D4004F"
                                        fillOpacity={0.22}
                                    />
                                )}
                                <Legend wrapperStyle={{ fontSize: "12px" }} />
                            </RadarChart>
                        </ResponsiveContainer>
                    </div>
                )}
            </CardContent>
        </Card>
    );
}
