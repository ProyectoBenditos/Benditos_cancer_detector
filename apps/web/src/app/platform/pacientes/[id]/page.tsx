import { createClient } from "@/utils/supabase/server";
import { notFound } from "next/navigation";
import Link from "next/link";
import { PageContainer } from "@/components/ui/PageContainer";
import { SectionHeader } from "@/components/ui/SectionHeader";
import { Card, CardContent } from "@/components/ui/Card";
import { Button, buttonVariants } from "@/components/ui/Button";
import { asRiskLevel } from "@/components/ui/RiskBadge";
import { loadBlindContext, maskBlindPending } from "@/lib/blindReading";
import {
    parsePatientNotes,
    resolveStudyLobarLocation,
    type ClinicalFeaturesSnapshot,
    type PatientStudyItem,
    type StudyReviewSnapshot,
} from "@/lib/patientLongitudinal";
import { PatientLongitudinalDashboard } from "@/components/pacientes/PatientLongitudinalDashboard";
import { deletePatientAction } from "../actions";

export default async function PacienteDetailPage({
    params,
}: {
    params: Promise<{ id: string }>;
}) {
    const { id } = await params;
    const supabase = await createClient();
    const {
        data: { user },
    } = await supabase.auth.getUser();

    const { data: patient } = await supabase
        .from("patients")
        .select("id, external_id, display_alias, notes, created_at")
        .eq("id", id)
        .eq("user_id", user!.id)
        .single();

    if (!patient) notFound();

    const { cleanNotes, followup } = parsePatientNotes(patient.notes);

    const { data: rows } = await supabase
        .from("dicom_uploads")
        .select(
            "id, original_name, modality, study_date, ai_score, ai_risk_level, ai_recommendation, ai_heatmap_base64, preview_storage_path, storage_path, upload_status, clinical_features, metadata_json, created_at",
        )
        .eq("patient_id", patient.id)
        .eq("user_id", user!.id)
        .order("created_at", { ascending: true });

    // Lectura ciega: el riesgo y el mapa de calor de los pendientes no salen del servidor (falla cerrado).
    const blind = await loadBlindContext(supabase, user!.id);
    const maskedRows = rows ? maskBlindPending(rows, blind) : [];

    const uploadIds = maskedRows.map((r) => r.id);
    const reviewsMap = new Map<string, StudyReviewSnapshot>();
    if (uploadIds.length > 0) {
        const { data: reviewRows } = await supabase
            .from("upload_reviews")
            .select("upload_id, concordancia, lung_rads, nodule_size_mm, conducta, notes")
            .in("upload_id", uploadIds);
        for (const rev of reviewRows ?? []) {
            reviewsMap.set(rev.upload_id as string, {
                concordancia: rev.concordancia,
                lung_rads: rev.lung_rads,
                nodule_size_mm: rev.nodule_size_mm,
                conducta: rev.conducta,
                notes: rev.notes,
            });
        }
    }

    // Firmar previews en paralelo para el comparador visual T0 vs T1.
    const signedUrls = await Promise.all(
        maskedRows.map(async (r) => {
            const path = r.preview_storage_path ?? r.storage_path;
            if (!path) return null;
            const { data: signed } = await supabase.storage
                .from("dicom-files")
                .createSignedUrl(path, 3600);
            return signed?.signedUrl ?? null;
        }),
    );

    const studies: PatientStudyItem[] = maskedRows.map((r, index) => {
        const meta = (r.metadata_json ?? {}) as Record<string, unknown>;
        const features = (r.clinical_features ?? null) as ClinicalFeaturesSnapshot | null;
        const review = reviewsMap.get(r.id) ?? null;
        const blindPending = r.blind_pending;

        return {
            id: r.id,
            originalName: r.original_name,
            modality: r.modality ?? null,
            studyDate: r.study_date ?? null,
            clinicalStudyDate:
                typeof meta.clinical_study_date === "string" ? meta.clinical_study_date : null,
            createdAt: r.created_at,
            uploadStatus: r.upload_status,
            blindPending,
            aiScore: blindPending ? null : (typeof r.ai_score === "number" ? r.ai_score : null),
            aiRiskLevel: blindPending ? null : asRiskLevel(r.ai_risk_level),
            aiRecommendation: blindPending ? null : (r.ai_recommendation ?? null),
            lobarLocation: resolveStudyLobarLocation({
                metadata_json: meta,
                clinical_features: features as Record<string, unknown> | null,
                review_notes: review?.notes ?? null,
            }),
            parentUploadId: typeof meta.parent_upload_id === "string" ? meta.parent_upload_id : null,
            evolutionGroupId: typeof meta.evolution_group_id === "string" ? meta.evolution_group_id : null,
            clinicalFeatures: features,
            caseRef: typeof meta.case_ref === "string" ? meta.case_ref : null,
            previewUrl: signedUrls[index] ?? null,
            heatmapBase64: blindPending ? null : (r.ai_heatmap_base64 ?? null),
            review,
        };
    });

    return (
        <PageContainer maxWidth="7xl">
            <div className="print:hidden">
                <SectionHeader
                    title={patient.display_alias ?? patient.external_id}
                    description={`Código: ${patient.external_id}`}
                    action={
                        <Link
                            href="/platform/pacientes"
                            className={buttonVariants({ variant: "secondary", size: "md" })}
                        >
                            Volver a pacientes
                        </Link>
                    }
                />
            </div>

            <PatientLongitudinalDashboard
                patient={{
                    id: patient.id,
                    external_id: patient.external_id,
                    display_alias: patient.display_alias,
                    created_at: patient.created_at,
                }}
                cleanNotes={cleanNotes}
                followup={followup}
                studies={studies}
            />

            <Card className="mt-8 border-red-100 print:hidden">
                <CardContent className="p-6">
                    <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-500">
                        Zona peligrosa
                    </h2>
                    <p className="mb-4 text-sm text-slate-600">
                        Eliminar este paciente no borra los estudios DICOM, pero los desasocia del paciente.
                    </p>
                    <form
                        action={async () => {
                            "use server";
                            await deletePatientAction(id);
                        }}
                    >
                        <Button type="submit" variant="danger" size="md">
                            Eliminar paciente
                        </Button>
                    </form>
                </CardContent>
            </Card>
        </PageContainer>
    );
}
