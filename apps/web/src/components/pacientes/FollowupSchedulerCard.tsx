"use client";

import { useState, useTransition } from "react";
import { CalendarClock, CheckCircle2 } from "lucide-react";
import { toast } from "sonner";
import { Card, CardContent, CardHeader } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { updatePatientFollowupAction } from "@/app/platform/pacientes/actions";
import {
    computeNextFollowupDate,
    evaluateFollowupStatus,
    formatIsoDateShort,
    type FollowupIntervalMonths,
    type PatientFollowupConfig,
} from "@/lib/patientLongitudinal";

const INTERVALS: Array<{ value: FollowupIntervalMonths; label: string }> = [
    { value: 3, label: "Control a 3 meses" },
    { value: 6, label: "Control a 6 meses" },
    { value: 12, label: "Control a 12 meses" },
];

export function FollowupSchedulerCard({
    patientId,
    initialFollowup,
    latestStudyIsoDate,
}: {
    patientId: string;
    initialFollowup: PatientFollowupConfig;
    latestStudyIsoDate: string | null;
}) {
    const [intervalMonths, setIntervalMonths] = useState<FollowupIntervalMonths | null>(
        initialFollowup.intervalMonths,
    );
    const [nextFollowupAt, setNextFollowupAt] = useState<string>(
        initialFollowup.nextFollowupAt ?? "",
    );
    const [isPending, startTransition] = useTransition();

    const baseDate = latestStudyIsoDate?.slice(0, 10) || new Date().toISOString().slice(0, 10);
    const evaluated = evaluateFollowupStatus(nextFollowupAt || null);

    const applyQuickInterval = (months: FollowupIntervalMonths) => {
        setIntervalMonths(months);
        setNextFollowupAt(computeNextFollowupDate(baseDate, months));
    };

    const clearSchedule = () => {
        setIntervalMonths(null);
        setNextFollowupAt("");
        startTransition(async () => {
            const res = await updatePatientFollowupAction(patientId, null, null);
            if (res.ok) toast.success("Agenda de seguimiento limpiada.");
            else toast.error(res.error);
        });
    };

    const handleSave = (e: React.FormEvent) => {
        e.preventDefault();
        startTransition(async () => {
            const res = await updatePatientFollowupAction(
                patientId,
                intervalMonths,
                nextFollowupAt.trim() || null,
            );
            if (res.ok) {
                toast.success("Próximo control TAC guardado.");
            } else {
                toast.error(res.error);
            }
        });
    };

    return (
        <Card>
            <CardHeader className="pb-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                        <CalendarClock className="h-4 w-4 text-brand-primary" aria-hidden="true" />
                        <h2 className="text-base font-bold text-slate-900">
                            Agenda de control evolutivo (GPC Lung-RADS)
                        </h2>
                    </div>
                    <span
                        className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                            evaluated.status === "overdue"
                                ? "bg-brand-danger/10 text-brand-danger"
                                : evaluated.status === "due_soon"
                                    ? "bg-amber-100 text-amber-800"
                                    : evaluated.status === "on_track"
                                        ? "bg-emerald-100 text-emerald-800"
                                        : "bg-slate-100 text-slate-600"
                        }`}
                    >
                        {evaluated.label}
                        {nextFollowupAt ? ` · ${formatIsoDateShort(nextFollowupAt)}` : ""}
                    </span>
                </div>
            </CardHeader>
            <CardContent className="pt-4">
                <div className="hidden print:block text-sm text-slate-700">
                    <p>
                        Estado: <strong>{evaluated.label}</strong>
                        {intervalMonths ? ` · Frecuencia: cada ${intervalMonths} meses` : ""}
                        {nextFollowupAt ? ` · Fecha objetivo: ${formatIsoDateShort(nextFollowupAt)}` : ""}
                    </p>
                </div>

                <form onSubmit={handleSave} className="space-y-4 print:hidden">
                    <div>
                        <p className="mb-2 text-xs font-medium text-slate-600">
                            Cálculo rápido desde el último estudio ({formatIsoDateShort(baseDate)}):
                        </p>
                        <div className="flex flex-wrap gap-2">
                            {INTERVALS.map((opt) => (
                                <button
                                    key={opt.value}
                                    type="button"
                                    onClick={() => applyQuickInterval(opt.value)}
                                    className={`rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors ${
                                        intervalMonths === opt.value
                                            ? "border-brand-primary bg-brand-primary text-white"
                                            : "border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                                    }`}
                                >
                                    {opt.label}
                                </button>
                            ))}
                        </div>
                    </div>

                    <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
                        <div className="flex-1">
                            <label htmlFor="followup-next-date" className="mb-1 block text-xs font-semibold text-slate-600">
                                Fecha objetivo del próximo TAC
                            </label>
                            <input
                                id="followup-next-date"
                                type="date"
                                value={nextFollowupAt}
                                onChange={(e) => setNextFollowupAt(e.target.value)}
                                className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3.5 py-2 text-sm text-slate-800 outline-none focus:border-brand-primary focus:ring-1 focus:ring-brand-primary"
                            />
                        </div>
                        <div className="flex gap-2">
                            <Button type="submit" variant="primary" size="md" loading={isPending}>
                                <CheckCircle2 className="mr-1.5 h-4 w-4" aria-hidden="true" />
                                Guardar control
                            </Button>
                            {(nextFollowupAt || intervalMonths) && (
                                <Button
                                    type="button"
                                    variant="ghost"
                                    size="md"
                                    disabled={isPending}
                                    onClick={clearSchedule}
                                >
                                    Limpiar
                                </Button>
                            )}
                        </div>
                    </div>
                </form>
            </CardContent>
        </Card>
    );
}
