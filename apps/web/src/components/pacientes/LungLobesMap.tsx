"use client";

import { Card, CardContent, CardHeader } from "@/components/ui/Card";
import type { LobeSummary } from "@/lib/patientLongitudinal";
import { LOBAR_LOCATIONS, type LobarLocation } from "@/lib/uploadReview";

type LungLobesMapProps = {
    activeLobes: Record<LobarLocation, LobeSummary>;
    selectedLobe: LobarLocation | null;
    onSelectLobe: (lobe: LobarLocation | null) => void;
};

type LobeVisualSpec = {
    key: LobarLocation;
    short: string;
    path: string;
    labelX: number;
    labelY: number;
};

// Vista radiológica frontal: Pulmón derecho del paciente a la izquierda, Pulmón izquierdo a la derecha.
const LOBE_SHAPES: LobeVisualSpec[] = [
    {
        key: "lsd",
        short: "LSD",
        path: "M 92 48 C 66 50, 44 82, 38 118 L 106 114 L 106 54 C 102 49, 97 48, 92 48 Z",
        labelX: 74,
        labelY: 88,
    },
    {
        key: "lmd",
        short: "LMD",
        path: "M 38 124 C 35 148, 36 172, 42 188 L 106 164 L 106 120 Z",
        labelX: 72,
        labelY: 150,
    },
    {
        key: "lid",
        short: "LID",
        path: "M 42 195 C 46 218, 62 232, 96 226 C 104 224, 108 214, 106 171 Z",
        labelX: 78,
        labelY: 204,
    },
    {
        key: "lsi",
        short: "LSI",
        path: "M 148 48 C 174 50, 196 82, 202 128 L 134 152 L 134 54 C 138 49, 143 48, 148 48 Z",
        labelX: 168,
        labelY: 98,
    },
    {
        key: "lii",
        short: "LII",
        path: "M 202 136 C 204 182, 192 226, 152 226 C 140 225, 134 214, 134 159 Z",
        labelX: 168,
        labelY: 186,
    },
];

function lobeColors(info: LobeSummary, isSelected: boolean) {
    if (info.count === 0) {
        return {
            fill: isSelected ? "#e2e8f0" : "#f1f5f9",
            stroke: isSelected ? "#012641" : "#cbd5e1",
            text: "#64748b",
        };
    }
    if (info.hasBlindPending && !info.latestRisk) {
        return {
            fill: "#e2e8f0",
            stroke: isSelected ? "#012641" : "#475569",
            text: "#1e293b",
        };
    }
    if (info.latestRisk === "ALTO") {
        return {
            fill: "#fee2e2",
            stroke: "#D4004F",
            text: "#9f1239",
        };
    }
    if (info.latestRisk === "MEDIO") {
        return {
            fill: "#fef3c7",
            stroke: "#d97706",
            text: "#92400e",
        };
    }
    if (info.latestRisk === "BAJO") {
        return {
            fill: "#d1fae5",
            stroke: "#059669",
            text: "#065f46",
        };
    }
    return {
        fill: "#e0f2fe",
        stroke: "#0284c7",
        text: "#075985",
    };
}

export function LungLobesMap({
    activeLobes,
    selectedLobe,
    onSelectLobe,
}: LungLobesMapProps) {
    return (
        <Card className="flex flex-col">
            <CardHeader className="pb-3">
                <div className="flex items-center justify-between gap-2">
                    <div>
                        <h2 className="text-base font-bold text-slate-900">
                            Mapa pulmonar por lóbulos
                        </h2>
                        <p className="text-xs text-slate-500">
                            Haz clic en un lóbulo para filtrar toda la evolución de esa zona anatómica.
                        </p>
                    </div>
                    {selectedLobe && (
                        <button
                            type="button"
                            onClick={() => onSelectLobe(null)}
                            className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-semibold text-brand-primary hover:bg-slate-100"
                        >
                            Ver todos
                        </button>
                    )}
                </div>
            </CardHeader>
            <CardContent className="flex flex-1 flex-col items-center justify-between gap-4 pt-4">
                <div className="w-full max-w-[260px]">
                    <svg
                        viewBox="0 0 240 250"
                        role="img"
                        aria-label="Diagrama anatómico de los cinco lóbulos pulmonares"
                        className="block h-auto w-full"
                    >
                        {/* Tráquea y bronquios principales */}
                        <path
                            d="M 114 14 L 114 68 L 96 84 M 126 14 L 126 68 L 144 84"
                            fill="none"
                            stroke="#94a3b8"
                            strokeWidth="4"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                        />

                        {LOBE_SHAPES.map((shape) => {
                            const info = activeLobes[shape.key];
                            const isSelected = selectedLobe === shape.key;
                            const colors = lobeColors(info, isSelected);
                            const dimmed = selectedLobe !== null && !isSelected;

                            return (
                                <g
                                    key={shape.key}
                                    onClick={() => onSelectLobe(isSelected ? null : shape.key)}
                                    style={{ opacity: dimmed ? 0.45 : 1 }}
                                    className="cursor-pointer transition-opacity"
                                >
                                    <path
                                        d={shape.path}
                                        fill={colors.fill}
                                        stroke={colors.stroke}
                                        strokeWidth={isSelected ? 3 : 1.75}
                                        strokeLinejoin="round"
                                    />
                                    <text
                                        x={shape.labelX}
                                        y={shape.labelY}
                                        textAnchor="middle"
                                        fontSize="11"
                                        fontWeight="700"
                                        fill={colors.text}
                                    >
                                        {shape.short}
                                    </text>
                                    {info.count > 0 && (
                                        <text
                                            x={shape.labelX}
                                            y={shape.labelY + 13}
                                            textAnchor="middle"
                                            fontSize="9.5"
                                            fontWeight="600"
                                            fill={colors.text}
                                        >
                                            {info.count} {info.count === 1 ? "est." : "ests."}
                                        </text>
                                    )}
                                </g>
                            );
                        })}

                        <text x="72" y="244" textAnchor="middle" fontSize="10" fill="#64748b" fontWeight="600">
                            Pulmón Der.
                        </text>
                        <text x="168" y="244" textAnchor="middle" fontSize="10" fill="#64748b" fontWeight="600">
                            Pulmón Izq.
                        </text>
                    </svg>
                </div>

                {/* Controles accesibles por teclado para filtrar cada lóbulo */}
                <div className="flex w-full flex-wrap justify-center gap-1.5" role="group" aria-label="Filtrar por lóbulo pulmonar">
                    <button
                        type="button"
                        aria-pressed={selectedLobe === null}
                        onClick={() => onSelectLobe(null)}
                        className={`rounded-lg border px-2.5 py-1 text-xs font-semibold transition-colors ${
                            selectedLobe === null
                                ? "border-brand-primary bg-brand-primary text-white"
                                : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                        }`}
                    >
                        Todos
                    </button>
                    {LOBAR_LOCATIONS.map((l) => {
                        const info = activeLobes[l.value];
                        const isSelected = selectedLobe === l.value;
                        return (
                            <button
                                key={l.value}
                                type="button"
                                aria-pressed={isSelected}
                                onClick={() => onSelectLobe(isSelected ? null : l.value)}
                                className={`rounded-lg border px-2.5 py-1 text-xs font-semibold transition-colors ${
                                    isSelected
                                        ? "border-brand-primary bg-brand-primary text-white"
                                        : info.count > 0
                                            ? "border-slate-300 bg-slate-50 text-slate-800 hover:bg-slate-100"
                                            : "border-slate-200 bg-white text-slate-400 hover:bg-slate-50"
                                }`}
                                title={l.label}
                            >
                                {l.short} ({info.count})
                            </button>
                        );
                    })}
                </div>
            </CardContent>
        </Card>
    );
}
