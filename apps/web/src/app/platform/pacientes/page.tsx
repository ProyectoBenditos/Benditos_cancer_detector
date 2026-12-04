import { createClient } from "@/utils/supabase/server";
import Link from "next/link";
import { PageContainer } from "@/components/ui/PageContainer";
import { SectionHeader } from "@/components/ui/SectionHeader";
import { Card, CardContent } from "@/components/ui/Card";
import { buttonVariants } from "@/components/ui/Button";
import { loadBlindContext, maskBlindPending } from "@/lib/blindReading";
import { asRiskLevel } from "@/components/ui/RiskBadge";
import {
    parsePatientNotes,
    resolveStudyLobarLocation,
    summarizePatientEvolution,
    type ClinicalFeaturesSnapshot,
    type PatientStudyItem,
} from "@/lib/patientLongitudinal";
import { PatientCard } from "@/components/pacientes/PatientCard";
import { Users, Search } from "lucide-react";

type FilterMode = "all" | "high_risk" | "overdue";

export default async function PacientesPage({
    searchParams,
}: {
    searchParams: Promise<{ q?: string; filter?: string }>;
}) {
    const { q: rawQ, filter: rawFilter } = await searchParams;
    // Escape % and , to prevent accidental filter expansion in ilike patterns
    const q = rawQ?.trim().replace(/%/g, "\\%").replace(/,/g, "\\,") ?? "";
    const activeFilter: FilterMode =
        rawFilter === "high_risk" || rawFilter === "overdue" ? rawFilter : "all";

    const supabase = await createClient();
    const {
        data: { user },
    } = await supabase.auth.getUser();

    let query = supabase
        .from("patients")
        .select("id, external_id, display_alias, notes, created_at")
        .eq("user_id", user!.id)
        .order("created_at", { ascending: false });

    if (q) {
        query = query.or(`external_id.ilike.%${q}%,display_alias.ilike.%${q}%`);
    }

    const [{ data: patients }, { data: rawUploads }, blind] = await Promise.all([
        query,
        supabase
            .from("dicom_uploads")
            .select(
                "id, patient_id, original_name, modality, study_date, ai_score, ai_risk_level, ai_recommendation, upload_status, clinical_features, metadata_json, created_at",
            )
            .eq("user_id", user!.id)
            .order("created_at", { ascending: false }),
        loadBlindContext(supabase, user!.id),
    ]);

    const maskedUploads = rawUploads ? maskBlindPending(rawUploads, blind) : [];

    // Contar estudios heredados sin paciente asignado para ofrecer enlace limpio al historial
    let unassignedCount = 0;
    const studiesByPatient = new Map<string, PatientStudyItem[]>();

    for (const u of maskedUploads) {
        if (!u.patient_id) {
            unassignedCount += 1;
            continue;
        }
        const meta = (u.metadata_json ?? {}) as Record<string, unknown>;
        const features = (u.clinical_features ?? null) as ClinicalFeaturesSnapshot | null;
        const item: PatientStudyItem = {
            id: u.id,
            originalName: u.original_name,
            modality: u.modality ?? null,
            studyDate: u.study_date ?? null,
            clinicalStudyDate:
                typeof meta.clinical_study_date === "string" ? meta.clinical_study_date : null,
            createdAt: u.created_at,
            uploadStatus: u.upload_status,
            blindPending: u.blind_pending,
            aiScore: u.blind_pending ? null : (typeof u.ai_score === "number" ? u.ai_score : null),
            aiRiskLevel: u.blind_pending ? null : asRiskLevel(u.ai_risk_level),
            aiRecommendation: u.blind_pending ? null : (u.ai_recommendation ?? null),
            lobarLocation: resolveStudyLobarLocation({
                metadata_json: meta,
                clinical_features: features as Record<string, unknown> | null,
            }),
            parentUploadId: typeof meta.parent_upload_id === "string" ? meta.parent_upload_id : null,
            evolutionGroupId: typeof meta.evolution_group_id === "string" ? meta.evolution_group_id : null,
            clinicalFeatures: features,
            caseRef: typeof meta.case_ref === "string" ? meta.case_ref : null,
            previewUrl: null,
            heatmapBase64: null,
            review: null,
        };
        const list = studiesByPatient.get(u.patient_id) ?? [];
        list.push(item);
        studiesByPatient.set(u.patient_id, list);
    }

    const enrichedPatients = (patients ?? []).map((p) => {
        const { followup } = parsePatientNotes(p.notes);
        const studies = studiesByPatient.get(p.id) ?? [];
        const summary = summarizePatientEvolution(studies, followup);
        return { patient: p, summary };
    });

    const filteredPatients = enrichedPatients.filter(({ summary }) => {
        if (activeFilter === "high_risk") {
            return summary.latestVisibleAnalyzed?.aiRiskLevel === "ALTO";
        }
        if (activeFilter === "overdue") {
            return summary.followupStatus.status === "overdue";
        }
        return true;
    });

    const displayQ = rawQ?.trim() ?? "";

    const buildFilterHref = (mode: FilterMode) => {
        const params = new URLSearchParams();
        if (displayQ) params.set("q", displayQ);
        if (mode !== "all") params.set("filter", mode);
        const qs = params.toString();
        return qs ? `/platform/pacientes?${qs}` : "/platform/pacientes";
    };

    return (
        <PageContainer>
            <SectionHeader
                title="Pacientes registrados"
                description="Seguimiento evolutivo, riesgo longitudinal y agenda de controles por paciente."
                action={
                    <Link
                        href="/platform/pacientes/nuevo"
                        className={buttonVariants({ variant: "primary", size: "md" })}
                    >
                        Registrar paciente
                    </Link>
                }
            />

            {unassignedCount > 0 && (
                <div
                    role="status"
                    className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-brand-primary/30 bg-blue-50 px-5 py-3.5 text-brand-primary"
                >
                    <div>
                        <p className="text-sm font-bold">
                            {unassignedCount} {unassignedCount === 1 ? "estudio previo" : "estudios previos"} sin paciente asignado
                        </p>
                        <p className="mt-0.5 text-xs">
                            Los estudios cargados antes de la asociación obligatoria siguen disponibles en el historial general.
                        </p>
                    </div>
                    <Link
                        href="/platform/uploads"
                        className="shrink-0 text-xs font-semibold text-brand-primary hover:underline"
                    >
                        Ir al historial →
                    </Link>
                </div>
            )}

            <div className="mb-6 flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
                <search className="flex-1">
                    <form method="get" className="flex flex-wrap items-center gap-2">
                        {activeFilter !== "all" && (
                            <input type="hidden" name="filter" value={activeFilter} />
                        )}
                        <div className="relative flex-1 min-w-[220px] max-w-sm">
                            <Search
                                className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400"
                                aria-hidden="true"
                            />
                            <input
                                type="search"
                                name="q"
                                aria-label="Buscar paciente por código o alias"
                                defaultValue={displayQ}
                                placeholder="Buscar por código o alias…"
                                className="w-full rounded-xl border border-slate-300 bg-slate-50 pl-9 pr-4 py-2.5 text-sm text-slate-700 outline-none transition-all placeholder:text-slate-400 focus-visible:ring-2 focus-visible:ring-brand-primary focus-visible:ring-offset-1 focus:border-brand-primary"
                            />
                        </div>
                        <button
                            type="submit"
                            className={buttonVariants({ variant: "secondary", size: "md" })}
                        >
                            Buscar
                        </button>
                        {displayQ && (
                            <Link
                                href={buildFilterHref(activeFilter)}
                                className={buttonVariants({ variant: "ghost", size: "md" })}
                            >
                                Limpiar
                            </Link>
                        )}
                    </form>
                </search>

                <nav aria-label="Filtros rápidos de pacientes" className="flex flex-wrap items-center gap-2">
                    <Link
                        href={buildFilterHref("all")}
                        className={`rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors ${
                            activeFilter === "all"
                                ? "border-brand-primary bg-brand-primary text-white"
                                : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                        }`}
                    >
                        Todos ({enrichedPatients.length})
                    </Link>
                    <Link
                        href={buildFilterHref("high_risk")}
                        className={`rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors ${
                            activeFilter === "high_risk"
                                ? "border-brand-danger bg-brand-danger text-white"
                                : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                        }`}
                    >
                        Riesgo alto
                    </Link>
                    <Link
                        href={buildFilterHref("overdue")}
                        className={`rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors ${
                            activeFilter === "overdue"
                                ? "border-amber-600 bg-amber-600 text-white"
                                : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                        }`}
                    >
                        Control vencido
                    </Link>
                </nav>
            </div>

            {filteredPatients.length === 0 ? (
                displayQ || activeFilter !== "all" ? (
                    <Card>
                        <CardContent className="p-8 sm:p-12 flex flex-col items-center text-center">
                            <Search
                                className="w-12 h-12 text-slate-300 mb-4"
                                aria-hidden="true"
                            />
                            <h2 className="text-lg font-semibold text-slate-700 mb-2">
                                Sin resultados
                            </h2>
                            <p className="text-sm text-slate-500 mb-6 max-w-sm">
                                {displayQ
                                    ? `No hay pacientes que coincidan con “${displayQ}” en el filtro actual.`
                                    : "No hay pacientes que cumplan este filtro clínico."}
                            </p>
                            <Link
                                href="/platform/pacientes"
                                className={buttonVariants({ variant: "secondary", size: "md" })}
                            >
                                Ver todos los pacientes
                            </Link>
                        </CardContent>
                    </Card>
                ) : (
                    <Card>
                        <CardContent className="p-8 sm:p-12 flex flex-col items-center text-center">
                            <Users
                                className="w-12 h-12 text-slate-300 mb-4"
                                aria-hidden="true"
                            />
                            <h2 className="text-lg font-semibold text-slate-700 mb-2">
                                Sin pacientes registrados
                            </h2>
                            <p className="text-sm text-slate-500 mb-6 max-w-sm">
                                Registra tu primer paciente para asociarlo a los estudios DICOM
                                que subas.
                            </p>
                            <Link
                                href="/platform/pacientes/nuevo"
                                className={buttonVariants({ variant: "primary", size: "md" })}
                            >
                                Registrar primer paciente
                            </Link>
                        </CardContent>
                    </Card>
                )
            ) : (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                    {filteredPatients.map(({ patient, summary }) => (
                        <PatientCard
                            key={patient.id}
                            patient={patient}
                            summary={summary}
                        />
                    ))}
                </div>
            )}
        </PageContainer>
    );
}
