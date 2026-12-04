import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { EyeOff, FileText, GitBranch } from "lucide-react";
import { createClient } from "@/utils/supabase/server";
import { PageContainer } from "@/components/ui/PageContainer";
import { SectionHeader } from "@/components/ui/SectionHeader";
import { Card, CardContent } from "@/components/ui/Card";
import { buttonVariants } from "@/components/ui/Button";
import { asRiskLevel, RiskBadge } from "@/components/ui/RiskBadge";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { AlertBanner } from "@/components/ui/AlertBanner";
import { StudyViewerTabs } from "@/components/dicom/StudyViewerTabs";
import { SourceLink } from "@/components/referencias/SourceLink";
import { REFERENCES } from "@/lib/references";
import type { UploadReview } from "@/lib/uploadReview";
import { isBlindPending, loadBlindContext } from "@/lib/blindReading";
import type { InitialImpression } from "@/lib/initialImpression";
import { ClinicalReviewForm } from "./ClinicalReviewForm";
import { BlindReadingWorkspace } from "./BlindReadingWorkspace";
import { AI_RESULT_HEADING_ID, InitialImpressionSummary } from "./InitialImpressionSummary";
import { deleteAnnotationAction, saveAnnotationAction } from "./actions";
import { ANNOTATION_COLUMNS, maxRowSeq, rowToMarker, type AnnotationRow } from "@/lib/uploadAnnotations";
import { pixelGeometryFrom } from "@/lib/pixelGeometry";
import type { Marker } from "@/components/ui/markerState";
import { AnonymizationCertificate, type AnonymizationAuditData } from "@/components/dicom/AnonymizationCertificate";

type PageProps = {
    params: Promise<{ id: string }>;
};

function InfoItem({ label, value }: { label: string; value: React.ReactNode }) {
    return (
        <div className="flex flex-col gap-1">
            <dt className="text-xs font-semibold uppercase tracking-wider text-slate-500">{label}</dt>
            <dd className="text-sm font-medium text-slate-800">{value ?? "N/D"}</dd>
        </div>
    );
}

export default async function UploadDetailPage({ params }: PageProps) {
    const { id } = await params;
    const supabase = await createClient();

    const { data: { user } } = await supabase.auth.getUser();
    if (!user) redirect("/login");

    const { data: upload, error } = await supabase
        .from("dicom_uploads")
        .select("*")
        .eq("id", id)
        .single();

    if (error || !upload) notFound();

    const patient = upload.patient_id
        ? (await supabase.from("patients").select("external_id, display_alias").eq("id", upload.patient_id).single()).data
        : null;

    const isAnalyzed = upload.upload_status === "analyzed" || upload.upload_status === "ai_completed";
    const hasError = upload.upload_status === "error" || upload.upload_status === "ai_failed";
    const caseRef = upload.metadata_json?.case_ref;

    // Lectura ciega: mientras esté pendiente, nada derivado de la IA sale del
    // servidor (las props de los Client Components viajan al navegador).
    // Si no se puede saber qué está revelado, loadBlindContext lanza (falla cerrado).
    const blind = await loadBlindContext(supabase, user.id);
    const blindPending = isBlindPending(blind, upload.id);

    // Firmar server-side la imagen "antes" (preview PNG para DICOM, original para
    // PNG/JPG). Requiere policy SELECT en storage.objects para el dueño del archivo.
    let beforeUrl: string | null = null;
    if (blindPending || (isAnalyzed && upload.ai_heatmap_base64)) {
        const path = upload.preview_storage_path ?? upload.storage_path;
        const { data: signed } = await supabase.storage
            .from("dicom-files")
            .createSignedUrl(path, 3600);
        beforeUrl = signed?.signedUrl ?? null;
    }

    // Si la consulta falla (p. ej. migración aún no aplicada) el formulario arranca vacío
    // y el guardado muestra el error al médico.
    let review: UploadReview | null = null;
    if (isAnalyzed) {
        const { data, error: reviewError } = await supabase
            .from("upload_reviews")
            .select("concordancia, lung_rads, nodule_size_mm, conducta, notes, updated_at")
            .eq("upload_id", id)
            .maybeSingle<UploadReview>();
        review = reviewError ? null : data;
    }

    // Impresión inicial de la lectura ciega. Si la consulta falla (p. ej. migración
    // aún no aplicada) la página sigue como antes, sin la tarjeta.
    let impression: InitialImpression | null = null;
    if (isAnalyzed && !blindPending) {
        const { data, error: impressionError } = await supabase
            .from("upload_initial_impressions")
            .select("lung_rads, conducta, notes, markers_snapshot, revealed_at")
            .eq("upload_id", id)
            .maybeSingle<InitialImpression>();
        impression = impressionError ? null : data;
    }

    // Marcadores guardados del visor. Si la consulta falla (p. ej. migración aún
    // no aplicada), el visor no guarda para no sobrescribirlos por número.
    let savedMarkers: Marker[] = [];
    let reservedSeq = 0;
    let markersLoadFailed = false;
    if (isAnalyzed) {
        const { data: rows, error: markersError } = await supabase
            .from("upload_annotations")
            .select(ANNOTATION_COLUMNS)
            .eq("upload_id", id)
            .order("seq")
            .returns<AnnotationRow[]>();
        if (markersError) {
            markersLoadFailed = true;
        } else {
            savedMarkers = (rows ?? []).map(rowToMarker).filter((m): m is Marker => m !== null);
            // Una fila descartada conserva su número: el siguiente marcador no la sobrescribe.
            reservedSeq = maxRowSeq(rows ?? []);
        }
    }

    // Auditoría de desidentificación clínica (Ley 1581 / DICOM PS 3.15)
    let auditData: AnonymizationAuditData | null = null;
    const isDicom = upload.file_type === "dicom" || upload.original_name.toLowerCase().endsWith(".dcm");

    if (isDicom) {
        const { data: auditRow } = await supabase
            .from("dicom_anonymization_audit")
            .select("pseudonymized_patient_id, source_sha256, sanitized_sha256, tags_cleared_count, normative_compliance, zero_retention_verified, created_at")
            .eq("upload_id", id)
            .maybeSingle<AnonymizationAuditData>();

        if (auditRow) {
            auditData = auditRow;
        } else if (upload.metadata_json?.audit_summary) {
            const summary = upload.metadata_json.audit_summary as Record<string, unknown>;
            auditData = {
                pseudonymized_patient_id: (summary.pseudonymized_patient_id as string) ?? upload.patient_id_dicom,
                source_sha256: summary.source_sha256 as string,
                sanitized_sha256: summary.sanitized_sha256 as string,
                tags_cleared_count: (summary.tags_cleared_count as number) ?? (summary.tags_cleared as number) ?? 30,
                normative_compliance: (summary.normative_compliance as string[]) ?? null,
                zero_retention_verified: summary.zero_retention_verified === true,
                created_at: upload.created_at,
            };
        } else if (upload.metadata_json?.deidentified || upload.patient_id_dicom) {
            auditData = {
                pseudonymized_patient_id: upload.patient_id_dicom,
                source_sha256: (upload.metadata_json?.source_sha256 as string) ?? null,
                sanitized_sha256: (upload.metadata_json?.sanitized_sha256 as string) ?? null,
                tags_cleared_count: (upload.metadata_json?.tags_cleared as number) ?? 30,
                zero_retention_verified: false,
                created_at: upload.created_at,
            };
        }
    }

    return (
        <PageContainer maxWidth="4xl">
            <SectionHeader
                title={upload.original_name}
                description="Registro completo del estudio y resultado del análisis IA."
                action={
                    <div className="flex flex-wrap items-center gap-2.5">
                        <Link
                            href="/platform/uploads"
                            className={buttonVariants({ variant: "secondary", size: "md" })}
                        >
                            ← Volver al historial
                        </Link>
                        {upload.patient_id && (
                            <>
                                <Link
                                    href={`/platform/pacientes/${upload.patient_id}`}
                                    className={buttonVariants({ variant: "secondary", size: "md" })}
                                >
                                    Ver evolución paciente
                                </Link>
                                <Link
                                    href={`/platform/upload?patientId=${upload.patient_id}&parentUploadId=${upload.id}`}
                                    className={buttonVariants({ variant: "secondary", size: "md" })}
                                >
                                    <GitBranch className="w-4 h-4 mr-1.5" /> Adjuntar evolución
                                </Link>
                            </>
                        )}
                        {isAnalyzed && !blindPending && (
                            <Link
                                href={`/platform/uploads/${upload.id}/informe`}
                                className={buttonVariants({ variant: "primary", size: "md" })}
                            >
                                <FileText className="w-4 h-4 mr-1.5" /> Ver Informe Estandarizado
                            </Link>
                        )}
                    </div>
                }
            />

            <AlertBanner
                variant="warning"
                title="OncoScan es una herramienta académica de apoyo."
                description="No es un dispositivo médico certificado y su resultado no reemplaza el juicio del especialista."
                className="mb-2"
            />
            <p className="text-xs text-slate-500 mb-6 px-1">
                No cuenta con registro sanitario INVIMA (
                <SourceLink href={REFERENCES.decreto4725.url}>Decreto 4725 de 2005</SourceLink>).{" "}
                <Link href="/platform/modelo#referencias" className="text-brand-primary underline underline-offset-2 hover:text-brand-primary-hover">
                    Ver fuentes y marco normativo
                </Link>
                {typeof upload.metadata_json?.parent_upload_id === "string" && (
                    <>
                        {" · "}
                        <Link
                            href={`/platform/uploads/${upload.metadata_json.parent_upload_id}`}
                            className="text-brand-primary font-semibold underline underline-offset-2 hover:text-brand-primary-hover"
                        >
                            Ver estudio previo vinculado →
                        </Link>
                    </>
                )}
            </p>

            {/* Lectura ciega pendiente: visor sin IA e impresión inicial */}
            {blindPending && (
                <>
                    <Card className="mb-6">
                        <CardContent className="p-6 flex items-start gap-3">
                            <div className="w-9 h-9 bg-slate-100 rounded-lg flex items-center justify-center shrink-0">
                                <EyeOff className="w-5 h-5 text-slate-600" aria-hidden="true" />
                            </div>
                            <p className="text-sm text-slate-700">
                                Lectura ciega activa. Marca y mide lo que veas y registra tu impresión. La IA aparece después, y tu impresión inicial no se puede editar.
                            </p>
                        </CardContent>
                    </Card>
                    <BlindReadingWorkspace
                        uploadId={upload.id}
                        beforeUrl={beforeUrl}
                        fileType={upload.file_type}
                        pixelGeometry={pixelGeometryFrom(upload.metadata_json?.volume_metadata)}
                        annotations={{
                            uploadId: upload.id,
                            initial: savedMarkers,
                            reservedSeq,
                            loadFailed: markersLoadFailed,
                            save: saveAnnotationAction,
                            remove: deleteAnnotationAction,
                        }}
                    />
                </>
            )}

            {/* Resultado IA */}
            {isAnalyzed && !blindPending && (
                <Card className="mb-6">
                    <CardContent className="p-6">
                        <h2
                            id={AI_RESULT_HEADING_ID}
                            tabIndex={-1}
                            className="text-sm font-semibold text-slate-500 uppercase tracking-wider mb-5 outline-none"
                        >
                            Resultado del análisis IA
                        </h2>

                        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-5">
                            <div className="rounded-xl border border-slate-200 bg-slate-50 p-5 text-center">
                                <p className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">
                                    Nivel de riesgo
                                </p>
                                <div className="flex justify-center">
                                    <RiskBadge level={asRiskLevel(upload.ai_risk_level)} />
                                </div>
                            </div>

                            <div className="rounded-xl border border-slate-200 bg-slate-50 p-5 text-center">
                                <p className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">
                                    Score IA
                                </p>
                                <p className="text-3xl font-bold text-slate-800 tabular-nums">
                                    {upload.ai_score != null
                                        ? `${(upload.ai_score * 100).toFixed(1)}%`
                                        : "N/D"}
                                </p>
                                <Link
                                    href="/platform/modelo#interpretacion-score"
                                    className="text-xs text-brand-primary underline underline-offset-2 hover:text-brand-primary-hover"
                                >
                                    ¿De dónde sale este score?
                                </Link>
                            </div>

                            <div className="rounded-xl border border-slate-200 bg-slate-50 p-5 text-center">
                                <p className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">
                                    Modelo
                                </p>
                                <p className="text-sm font-semibold text-brand-primary mt-2">
                                    {upload.ai_model_version ?? "N/D"}
                                </p>
                            </div>
                        </div>

                        <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 mb-3">
                            <p className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">
                                Recomendación clínica
                            </p>
                            <p className="text-slate-800 font-medium">{upload.ai_recommendation ?? "N/D"}</p>
                            <p className="text-xs text-slate-500 mt-2">
                                Texto fijo asociado al nivel de riesgo en el{" "}
                                <SourceLink href={REFERENCES.inferenceService.url}>servicio de inferencia</SourceLink>; no es una
                                conducta normativa. El seguimiento según tamaño del nódulo lo define la{" "}
                                <SourceLink href={REFERENCES.gpc36.url}>GPC No. 36 MinSalud</SourceLink>.
                            </p>
                        </div>

                        {upload.ai_processed_at && (
                            <p className="text-xs text-slate-500">
                                Analizado el {new Date(upload.ai_processed_at).toLocaleString()}
                            </p>
                        )}

                        <p className="text-xs text-slate-400 mt-2">
                            Resultado de apoyo diagnóstico — no reemplaza el criterio del especialista.
                        </p>
                    </CardContent>
                </Card>
            )}

            {/* Visor Clínico Dual: Axial 2D HiResCAM y Gemelo Digital 3D Raymarching */}
            {isAnalyzed && !blindPending && upload.ai_heatmap_base64 && (
                <div className="mb-6">
                    <StudyViewerTabs
                        uploadId={upload.id}
                        beforeUrl={beforeUrl}
                        heatmapBase64={upload.ai_heatmap_base64}
                        fileType={upload.file_type}
                        lobarLocation={
                            ((upload.clinical_features as Record<string, unknown> | null)?.lobar_location as string | undefined) ??
                            upload.metadata_json?.lobar_info?.codigo ?? null
                        }
                        sourceSlice={
                            typeof upload.metadata_json?.analysis_source_slice === "number" &&
                            typeof upload.metadata_json?.volume_metadata?.num_slices === "number"
                                ? {
                                      index: upload.metadata_json.analysis_source_slice,
                                      total: upload.metadata_json.volume_metadata.num_slices,
                                  }
                                : null
                        }
                        modelVersion={upload.ai_model_version}
                        pixelGeometry={pixelGeometryFrom(upload.metadata_json?.volume_metadata)}
                        summary={{
                            score: upload.ai_score,
                            riskLevel: asRiskLevel(upload.ai_risk_level),
                            review: review
                                ? {
                                      concordancia: review.concordancia,
                                      lung_rads: review.lung_rads,
                                      conducta: review.conducta,
                                  }
                                : null,
                        }}
                        annotations={{
                            uploadId: upload.id,
                            initial: savedMarkers,
                            reservedSeq,
                            loadFailed: markersLoadFailed,
                            save: saveAnnotationAction,
                            remove: deleteAnnotationAction,
                        }}
                    />
                </div>
            )}

            {/* Impresión inicial de la lectura ciega (solo lectura) */}
            {impression && <InitialImpressionSummary impression={impression} uploadId={upload.id} />}

            {/* Valoración del especialista: guardarla también revelaría la IA */}
            {isAnalyzed && !blindPending && (
                <ClinicalReviewForm
                    uploadId={upload.id}
                    initial={review}
                    defaultLobarLocation={((upload.clinical_features as Record<string, unknown> | null)?.lobar_location as string | undefined) ?? null}
                    impressionDefaults={
                        !review && impression
                            ? { lung_rads: impression.lung_rads, conducta: impression.conducta }
                            : null
                    }
                />
            )}

            {/* Metadata de inferencia */}
            {isAnalyzed && !blindPending && (upload.model_version || upload.inference_time_ms != null || upload.predicted_at) && (
                <Card className="mb-6">
                    <CardContent className="p-6">
                        <h2 className="text-sm font-semibold text-slate-500 uppercase tracking-wider mb-5">
                            Metadata de inferencia
                        </h2>
                        <dl className="grid grid-cols-1 md:grid-cols-3 gap-4">
                            <InfoItem label="Versión del modelo" value={upload.model_version} />
                            <InfoItem
                                label="Tiempo de inferencia"
                                value={upload.inference_time_ms != null ? `${upload.inference_time_ms} ms` : null}
                            />
                            <InfoItem
                                label="Ejecutado en"
                                value={upload.predicted_at ? new Date(upload.predicted_at).toLocaleString() : null}
                            />
                        </dl>
                    </CardContent>
                </Card>
            )}

            {/* Error de análisis */}
            {hasError && upload.ai_error && (
                <AlertBanner
                    variant="error"
                    title="Error en el análisis IA"
                    description={upload.ai_error}
                    className="mb-6"
                />
            )}

            {/* Sin análisis */}
            {!isAnalyzed && !hasError && (
                <Card className="mb-6">
                    <CardContent className="p-8 text-center">
                        <p className="text-slate-600 text-sm mb-4">Este archivo aún no ha sido analizado con IA.</p>
                        <Link
                            href="/platform/upload"
                            className={buttonVariants({ variant: "primary", size: "md" })}
                        >
                            Ir a subir y analizar
                        </Link>
                    </CardContent>
                </Card>
            )}

            {/* Certificado de Desidentificación Clínica y Cadena de Custodia */}
            {isDicom && (
                <div className="mb-6">
                    <AnonymizationCertificate
                        audit={auditData}
                        fallbackPatientId={upload.patient_id_dicom}
                    />
                </div>
            )}

            {/* Info del archivo */}
            <Card className="mb-6">
                <CardContent className="p-6">
                    <h2 className="text-sm font-semibold text-slate-500 uppercase tracking-wider mb-5">
                        Información del archivo
                    </h2>
                    <dl className="grid grid-cols-1 md:grid-cols-2 gap-5">
                        <InfoItem
                            label="ID"
                            value={<span className="font-mono text-xs text-slate-600">{upload.id}</span>}
                        />
                        <InfoItem
                            label="Estado"
                            value={<StatusBadge status={upload.upload_status} />}
                        />
                        <InfoItem
                            label="Referencia del caso"
                            value={
                                caseRef
                                    ? <span className="inline-block bg-brand-primary/10 text-brand-primary border border-brand-primary/20 px-2 py-0.5 rounded-md text-xs font-medium">{String(caseRef)}</span>
                                    : <span className="text-slate-400 text-xs italic">Sin referencia asignada</span>
                            }
                        />
                        <InfoItem label="Archivo" value={upload.original_name} />
                        <InfoItem
                            label="Tamaño"
                            value={upload.file_size ? `${(upload.file_size / 1024).toFixed(1)} KB` : null}
                        />
                        <InfoItem label="Modalidad" value={upload.modality} />
                        <InfoItem label="Fecha estudio" value={upload.study_date} />
                        <InfoItem label="Patient ID DICOM" value={upload.patient_id_dicom} />
                        <InfoItem
                            label="Paciente registrado"
                            value={
                                patient
                                    ? <Link href={`/platform/pacientes/${upload.patient_id}`} className="text-brand-primary hover:underline font-medium">
                                        {patient.display_alias ?? patient.external_id}
                                      </Link>
                                    : <span className="text-slate-400 text-xs italic">No asociado</span>
                            }
                        />
                        <InfoItem
                            label="Creado"
                            value={new Date(upload.created_at).toLocaleString()}
                        />
                        <InfoItem
                            label="Ruta storage"
                            value={<span className="font-mono text-xs text-slate-500 break-all">{upload.storage_path}</span>}
                        />
                    </dl>
                </CardContent>
            </Card>

            {/* Features clínicas */}
            {upload.clinical_features && (
                <Card>
                    <CardContent className="p-6">
                        <h2 className="text-sm font-semibold text-slate-500 uppercase tracking-wider mb-5">
                            Parámetros radiológicos ingresados
                        </h2>
                        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                            {Object.entries(upload.clinical_features).map(([key, value]) => (
                                <div key={key} className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-center">
                                    <p className="text-xs text-slate-500 capitalize mb-1">{key}</p>
                                    <p className="text-xl font-bold text-slate-800">{String(value)}</p>
                                </div>
                            ))}
                        </div>
                    </CardContent>
                </Card>
            )}
        </PageContainer>
    );
}
