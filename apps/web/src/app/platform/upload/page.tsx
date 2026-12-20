"use client";

import { Suspense, useState, useEffect, useRef, useActionState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { createClient } from "@/utils/supabase/client";
import { PageContainer } from "@/components/ui/PageContainer";
import { SectionHeader } from "@/components/ui/SectionHeader";
import { Card, CardContent, CardHeader } from "@/components/ui/Card";
import { Button, buttonVariants } from "@/components/ui/Button";
import { AlertBanner } from "@/components/ui/AlertBanner";
import { toast } from "sonner";
import { Modal } from "@/components/ui/Modal";
import { StudyViewerTabs } from "@/components/dicom/StudyViewerTabs";
import { asRiskLevel } from "@/components/ui/RiskBadge";
import { ClinicalReviewForm } from "../uploads/[id]/ClinicalReviewForm";
import { deleteAnnotationAction, saveAnnotationAction } from "../uploads/[id]/actions";
import { createPatientInline, type PatientInlineState } from "../pacientes/actions";
import { LOBAR_LOCATIONS, type LobarLocation } from "@/lib/uploadReview";
import {
    formatStudyDateLabel,
    getLobarLabel,
    resolveStudyLobarLocation,
} from "@/lib/patientLongitudinal";
import { uploadAccept, uploadFormatsLabel, validateUploadFile } from "@/lib/uploadFile";
import { pixelGeometryFrom } from "@/lib/pixelGeometry";
import { useBlindReadingPreference } from "@/lib/useBlindReadingPreference";
import { EyeOff, GitBranch, Lock, Upload } from "lucide-react";

type UploadResponse = {
    message: string;
    dicom_id: string;
    user_id: string;
    filename: string;
    file_type: string;
    storage_path: string;
    modality: string | null;
    study_date: string | null;
    patient_id_dicom: string | null;
    patient_id?: string | null;
    parent_upload_id?: string | null;
    evolution_group_id?: string | null;
    /** PixelSpacing, rows y columns del DICOM (null en PNG/JPG): calibra Medir. */
    volume_metadata?: unknown;
};

type AnalysisResult = {
    dicom_id: string;
    score: number;
    nivel_riesgo: string;
    recomendacion: string;
    modelo_version: string;
    heatmap_base64?: string | null;
    original_signed_url?: string | null;
    source_slice?: { index: number; total: number } | null;
    lobar_location?: string | null;
};

type ClinicalFeatures = {
    subtlety: number;
    calcification: number;
    sphericity: number;
    margin: number;
    lobulation: number;
    spiculation: number;
    texture: number;
    malignancy: number;
};

type BaselineStudyInfo = {
    id: string;
    patientId: string | null;
    originalName: string;
    studyDate: string | null;
    clinicalStudyDate: string | null;
    createdAt: string;
    lobarLocation: LobarLocation | null;
    aiScore: number | null;
    aiRiskLevel: string | null;
};

const FEATURE_LABELS: { key: keyof ClinicalFeatures; label: string; description: string }[] = [
    { key: "subtlety",      label: "Sutileza",       description: "Qué tan evidente es el nódulo (1=muy sutil, 5=obvio)" },
    { key: "calcification", label: "Calcificación",  description: "Patrón de calcificación (1=popcorn, 6=ausente)" },
    { key: "sphericity",    label: "Esfericidad",    description: "Forma del nódulo (1=lineal, 5=esférico)" },
    { key: "margin",        label: "Margen",         description: "Definición del borde (1=mal definido, 5=bien definido)" },
    { key: "lobulation",    label: "Lobulación",     description: "Irregularidad del contorno (1=ninguna, 5=marcada)" },
    { key: "spiculation",   label: "Espiculación",   description: "Proyecciones en el borde (1=ninguna, 5=marcada)" },
    { key: "texture",       label: "Textura",        description: "Densidad interna (1=vidrio esmerilado, 5=sólido)" },
    { key: "malignancy",    label: "Malignidad",     description: "Sospecha clínica (1=benigno, 5=maligno)" },
];

const DEFAULT_FEATURES: ClinicalFeatures = {
    subtlety: 3,
    calcification: 6,
    sphericity: 4,
    margin: 4,
    lobulation: 1,
    spiculation: 1,
    texture: 5,
    malignancy: 3,
};

const riskColor = (nivel: string) => {
    if (nivel === "ALTO")  return "text-brand-danger bg-brand-danger/10 border-brand-danger/20";
    if (nivel === "MEDIO") return "text-amber-700 bg-amber-50 border-amber-200";
    return "text-emerald-700 bg-emerald-50 border-emerald-200";
};

function localTodayIso(): string {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function UploadDicomContent() {
    const searchParams = useSearchParams();
    const patientIdParam = searchParams.get("patientId")?.trim() ?? "";
    const parentUploadIdParam = searchParams.get("parentUploadId")?.trim() ?? "";

    const [supabase] = useState(() => createClient());

    const [file, setFile]                   = useState<File | null>(null);
    const [fileError, setFileError]         = useState<string | null>(null);
    const [caseRef, setCaseRef]             = useState("");
    const [studyDate, setStudyDate]         = useState(localTodayIso);
    const [patientId, setPatientId]         = useState(patientIdParam);
    const [patientError, setPatientError]   = useState<string | null>(null);
    const [patients, setPatients]           = useState<{ id: string; external_id: string; display_alias: string | null }[]>([]);
    const [loading, setLoading]             = useState(false);
    const [analyzing, setAnalyzing]         = useState(false);
    const [errorMsg, setErrorMsg]           = useState("");
    const [successData, setSuccessData]     = useState<UploadResponse | null>(null);
    const [features, setFeatures]           = useState<ClinicalFeatures>(DEFAULT_FEATURES);
    const [lobarLocation, setLobarLocation] = useState<string>("");
    const [lobarError, setLobarError]       = useState<string | null>(null);
    const [analysisResult, setAnalysisResult] = useState<AnalysisResult | null>(null);
    const [baselineStudy, setBaselineStudy] = useState<BaselineStudyInfo | null>(null);
    // Lectura ciega: null mientras carga. Solo con false se muestra el resultado aquí.
    const blindReading = useBlindReadingPreference();

    const patientSelectRef = useRef<HTMLSelectElement>(null);
    const fileInputRef     = useRef<HTMLInputElement>(null);
    const lobarSelectRef   = useRef<HTMLSelectElement>(null);

    const [modalOpen, setModalOpen] = useState(false);
    const processedPatientId        = useRef<string | null>(null);
    const [modalState, modalAction, modalPending] = useActionState<PatientInlineState, FormData>(
        createPatientInline,
        {},
    );

    useEffect(() => {
        supabase
            .from("patients")
            .select("id, external_id, display_alias")
            .order("created_at", { ascending: false })
            .then(({ data }) => {
                if (data) setPatients(data);
            });
    }, [supabase]);

    useEffect(() => {
        if (patientIdParam) {
            setPatientId((prev) => prev || patientIdParam);
        }
    }, [patientIdParam]);

    useEffect(() => {
        if (!parentUploadIdParam) {
            setBaselineStudy(null);
            return;
        }
        let cancelled = false;
        supabase
            .from("dicom_uploads")
            .select("id, patient_id, original_name, study_date, created_at, ai_score, ai_risk_level, clinical_features, metadata_json")
            .eq("id", parentUploadIdParam)
            .maybeSingle()
            .then(({ data }) => {
                if (cancelled || !data) return;
                const meta = (data.metadata_json ?? null) as Record<string, unknown> | null;
                const resolvedLobe = resolveStudyLobarLocation({
                    metadata_json: meta,
                    clinical_features: (data.clinical_features ?? null) as Record<string, unknown> | null,
                });
                const info: BaselineStudyInfo = {
                    id: data.id,
                    patientId: data.patient_id ?? null,
                    originalName: data.original_name,
                    studyDate: data.study_date ?? null,
                    clinicalStudyDate: typeof meta?.clinical_study_date === "string" ? meta.clinical_study_date : null,
                    createdAt: data.created_at,
                    lobarLocation: resolvedLobe,
                    aiScore: typeof data.ai_score === "number" ? data.ai_score : null,
                    aiRiskLevel: data.ai_risk_level ?? null,
                };
                setBaselineStudy(info);
                if (info.patientId) {
                    setPatientId(info.patientId);
                    setPatientError(null);
                }
                if (info.lobarLocation) {
                    setLobarLocation(info.lobarLocation);
                    setLobarError(null);
                }
            });
        return () => {
            cancelled = true;
        };
    }, [parentUploadIdParam, supabase]);

    useEffect(() => {
        if (!modalState.patient) return;
        if (processedPatientId.current === modalState.patient.id) return;
        processedPatientId.current = modalState.patient.id;
        const p = modalState.patient;
        setPatients((prev) => (prev.some((x) => x.id === p.id) ? prev : [p, ...prev]));
        setPatientId(p.id);
        setPatientError(null);
        setModalOpen(false);
        toast.success("Paciente registrado y seleccionado.");
    }, [modalState.patient]);

    const fetchWithTimeout = async (url: string, options: RequestInit, timeoutMs: number) => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        try {
            return await fetch(url, { ...options, signal: controller.signal });
        } finally {
            clearTimeout(timer);
        }
    };

    const parseErrorResponse = async (response: Response, fallback: string): Promise<string> => {
        try {
            const data = await response.json();
            return typeof data?.detail === "string" ? data.detail : fallback;
        } catch {
            return fallback;
        }
    };

    const handleUpload = async (e: React.FormEvent) => {
        e.preventDefault();
        setErrorMsg("");
        setSuccessData(null);
        setAnalysisResult(null);

        if (!patientId.trim()) {
            const msg = "Debes asociar el estudio a un paciente antes de subirlo.";
            setPatientError(msg);
            patientSelectRef.current?.focus();
            return;
        }

        if (!file) {
            const msg = "Debes seleccionar un archivo DICOM o imagen.";
            setFileError(msg);
            setErrorMsg(msg);
            fileInputRef.current?.focus();
            return;
        }

        const invalidFile = validateUploadFile(file);
        if (invalidFile) {
            setFileError(invalidFile);
            toast.error(invalidFile);
            fileInputRef.current?.focus();
            return;
        }

        const apiUrl = process.env.NEXT_PUBLIC_API_URL;
        if (!apiUrl) {
            setErrorMsg("La URL del backend no está configurada. Contacta al equipo de operaciones.");
            return;
        }

        setLoading(true);

        try {
            const { data, error } = await supabase.auth.getSession();
            if (error || !data.session?.access_token) {
                setErrorMsg("No se pudo obtener la sesión. Por favor recarga la página.");
                return;
            }

            const formData = new FormData();
            formData.append("file", file);
            formData.append("patient_id", patientId.trim());
            if (studyDate.trim()) {
                formData.append("study_date_override", studyDate.trim());
            }
            if (caseRef.trim()) {
                formData.append("case_ref", caseRef.trim());
            }
            if (baselineStudy?.id) {
                formData.append("parent_upload_id", baselineStudy.id);
            }

            const response = await fetchWithTimeout(
                `${apiUrl}/api/v1/dicom/upload`,
                {
                    method: "POST",
                    headers: { Authorization: `Bearer ${data.session.access_token}` },
                    body: formData,
                },
                60_000,
            );

            if (!response.ok) {
                setErrorMsg(await parseErrorResponse(response, `Error ${response.status} subiendo el archivo.`));
                return;
            }

            const result = await response.json();
            setSuccessData(result);
            setFile(null);
        } catch (err) {
            if (err instanceof DOMException && err.name === "AbortError") {
                setErrorMsg("El servidor no respondió a tiempo. Verifica tu conexión o intenta más tarde.");
            } else {
                setErrorMsg("No se pudo conectar con el servidor. Revisa tu conexión e intenta de nuevo.");
            }
        } finally {
            setLoading(false);
        }
    };

    const handleAnalyze = async () => {
        if (!successData?.dicom_id) return;

        if (!lobarLocation.trim()) {
            const msg = "Debes seleccionar la localización lobar anatómica antes de analizar.";
            setLobarError(msg);
            toast.error(msg);
            lobarSelectRef.current?.focus();
            return;
        }

        const apiUrl = process.env.NEXT_PUBLIC_API_URL;
        if (!apiUrl) {
            setErrorMsg("La URL del backend no está configurada. Contacta al equipo de operaciones.");
            return;
        }

        setAnalyzing(true);
        setErrorMsg("");

        try {
            const { data } = await supabase.auth.getSession();
            if (!data.session?.access_token) {
                setErrorMsg("Sesión expirada. Por favor recarga la página.");
                return;
            }

            const response = await fetchWithTimeout(
                `${apiUrl}/api/v1/dicom/analyze/${successData.dicom_id}`,
                {
                    method: "POST",
                    headers: {
                        Authorization: `Bearer ${data.session.access_token}`,
                        "Content-Type": "application/json",
                    },
                    body: JSON.stringify({
                        ...features,
                        lobar_location: lobarLocation,
                    }),
                },
                150_000,
            );

            if (!response.ok) {
                setErrorMsg(await parseErrorResponse(response, `Error ${response.status} al analizar el DICOM.`));
                return;
            }

            const result = await response.json();
            setAnalysisResult(result);
        } catch (err) {
            if (err instanceof DOMException && err.name === "AbortError") {
                setErrorMsg("El análisis tomó demasiado tiempo. El modelo puede estar en cold-start, intenta de nuevo en un minuto.");
            } else {
                setErrorMsg("Error de conexión al analizar. Intenta de nuevo.");
            }
        } finally {
            setAnalyzing(false);
        }
    };

    const handleReset = () => {
        setSuccessData(null);
        setAnalysisResult(null);
        setFeatures(DEFAULT_FEATURES);
        setLobarLocation(baselineStudy?.lobarLocation ?? "");
        setLobarError(null);
        setCaseRef("");
        setStudyDate(localTodayIso());
        setPatientId(baselineStudy?.patientId ?? patientIdParam);
        setPatientError(null);
        setFileError(null);
        setErrorMsg("");
    };

    const patientLocked = Boolean(baselineStudy?.patientId);
    const lobeLocked = Boolean(baselineStudy?.lobarLocation);

    return (
        <PageContainer maxWidth="4xl">
            <SectionHeader
                title={baselineStudy ? "Adjuntar evolución clínica" : "Subir estudio para análisis IA"}
                description="Carga un archivo DICOM (.dcm) o imagen (.png/.jpg). Todos los estudios requieren paciente y localización lobar anatómica."
                action={
                    <Link
                        href={patientId ? `/platform/pacientes/${patientId}` : "/platform/pacientes"}
                        className={buttonVariants({ variant: "secondary", size: "md" })}
                    >
                        {patientId ? "Volver al paciente" : "Cancelar y Volver"}
                    </Link>
                }
            />

            <AlertBanner
                variant="warning"
                title="OncoScan es una herramienta académica de apoyo."
                description="No es un dispositivo médico certificado y su resultado no reemplaza el juicio del especialista."
                className="mb-6"
            />

            {baselineStudy && (
                <div className="mb-6 rounded-2xl border border-brand-primary/25 bg-brand-primary/5 p-5">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="flex items-start gap-3">
                            <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand-primary text-white">
                                <GitBranch className="h-4 w-4" aria-hidden="true" />
                            </div>
                            <div>
                                <p className="text-xs font-bold uppercase tracking-wider text-brand-primary">
                                    Vinculando nuevo control evolutivo
                                </p>
                                <h2 className="mt-0.5 text-sm font-bold text-slate-900">
                                    Estudio base: {baselineStudy.originalName}
                                </h2>
                                <p className="mt-1 text-xs text-slate-600">
                                    Fecha base: {formatStudyDateLabel(baselineStudy.studyDate, baselineStudy.createdAt, baselineStudy.clinicalStudyDate)}
                                    {baselineStudy.lobarLocation && (
                                        <> · Lóbulo: <strong>{getLobarLabel(baselineStudy.lobarLocation, true)}</strong></>
                                    )}
                                    {blindReading === false && baselineStudy.aiScore !== null && (
                                        <>
                                            {" "}· Riesgo previo:{" "}
                                            <strong>
                                                {baselineStudy.aiRiskLevel} ({(baselineStudy.aiScore * 100).toFixed(1)}%)
                                            </strong>
                                        </>
                                    )}
                                </p>
                            </div>
                        </div>
                        <Link
                            href="/platform/upload"
                            className="text-xs font-semibold text-slate-600 hover:text-brand-primary hover:underline"
                        >
                            Subir estudio independiente
                        </Link>
                    </div>
                </div>
            )}

            {/* PASO 1: Upload */}
            <Card>
                <CardHeader className="flex items-center gap-3">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-brand-primary">
                        <Upload className="h-5 w-5" aria-hidden="true" />
                    </div>
                    <div>
                        <h2 className="text-sm font-semibold text-slate-800">Información del estudio</h2>
                        <p className="mt-0.5 text-xs text-slate-500">Asocia un paciente y selecciona el archivo que deseas cargar.</p>
                    </div>
                </CardHeader>
                <CardContent className="p-5 sm:p-8">
                    <form onSubmit={handleUpload} noValidate className="space-y-6">

                        {/* Paciente asociado (OBLIGATORIO) */}
                        <div>
                            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                                <label htmlFor="upload-patient" className="text-sm font-medium text-slate-700">
                                    Paciente asociado{" "}
                                    <span className="text-brand-danger font-bold" aria-hidden="true">*</span>
                                </label>
                                {!patientLocked && (
                                    <button
                                        type="button"
                                        onClick={() => { processedPatientId.current = null; setModalOpen(true); }}
                                        className="text-sm font-medium text-brand-primary hover:text-brand-primary-hover hover:underline transition-colors"
                                    >
                                        + Registrar paciente
                                    </button>
                                )}
                            </div>
                            <select
                                ref={patientSelectRef}
                                id="upload-patient"
                                name="patient_id"
                                required
                                aria-required="true"
                                aria-invalid={patientError ? true : undefined}
                                aria-describedby={patientError ? "upload-patient-error" : "upload-patient-help"}
                                value={patientId}
                                disabled={patientLocked || !!successData}
                                onChange={(e) => {
                                    setPatientId(e.target.value);
                                    if (e.target.value) setPatientError(null);
                                }}
                                className={`form-field disabled:bg-slate-100 disabled:text-slate-600 ${
                                    patientError ? "border-brand-danger ring-1 ring-brand-danger/30" : "border-slate-300"
                                }`}
                            >
                                <option value="">Selecciona un paciente…</option>
                                {patients.map((p) => (
                                    <option key={p.id} value={p.id}>
                                        {p.display_alias ? `${p.display_alias} (${p.external_id})` : p.external_id}
                                    </option>
                                ))}
                            </select>
                            {patientError && (
                                <p id="upload-patient-error" role="alert" className="mt-2 text-sm font-medium text-brand-danger">
                                    {patientError}
                                </p>
                            )}
                            <p id="upload-patient-help" className="text-xs text-slate-500 mt-1.5 flex items-center gap-1">
                                {patientLocked && <Lock className="h-3.5 w-3.5 text-brand-primary" aria-hidden="true" />}
                                {patientLocked
                                    ? "Paciente fijado automáticamente desde el estudio base de evolución."
                                    : "Obligatorio para habilitar el historial longitudinal del paciente."}
                            </p>
                        </div>

                        {/* Referencia del caso y fecha clínica del estudio */}
                        <div className="grid gap-4 md:grid-cols-2">
                            <div>
                                <label htmlFor="upload-case-ref" className="mb-2 block text-sm font-medium text-slate-700">
                                    Referencia del caso <span className="text-slate-400 font-normal">(opcional)</span>
                                </label>
                                <input
                                    id="upload-case-ref"
                                    name="case_ref"
                                    type="text"
                                    value={caseRef}
                                    onChange={(e) => setCaseRef(e.target.value)}
                                    placeholder="Ej: Control-3M, Caso-001..."
                                    className="form-field"
                                />
                                <p className="text-xs text-slate-400 mt-1">
                                    Referencia interna para identificar el control en el expediente.
                                </p>
                            </div>
                            <div>
                                <label htmlFor="upload-study-date" className="mb-2 block text-sm font-medium text-slate-700">
                                    Fecha clínica del estudio
                                </label>
                                <input
                                    id="upload-study-date"
                                    name="study_date_override"
                                    type="date"
                                    value={studyDate}
                                    disabled={!!successData}
                                    onChange={(e) => setStudyDate(e.target.value)}
                                    className="form-field disabled:bg-slate-100"
                                />
                                <p className="text-xs text-slate-400 mt-1">
                                    Por defecto hoy; ajústala si cargas una TAC de otra fecha.
                                </p>
                            </div>
                        </div>

                        {/* Archivo */}
                        <div>
                            <label htmlFor="upload-file" className="mb-2 block text-sm font-medium text-slate-700">
                                Archivo DICOM o imagen{" "}
                                <span className="text-brand-danger font-bold" aria-hidden="true">*</span>
                            </label>
                            <input
                                ref={fileInputRef}
                                id="upload-file"
                                name="file"
                                type="file"
                                required
                                accept={uploadAccept()}
                                aria-invalid={fileError ? true : undefined}
                                aria-describedby={fileError ? "upload-file-error" : undefined}
                                onChange={(e) => {
                                    const chosen = e.target.files?.[0] ?? null;
                                    setFile(chosen);
                                    // El error queda bajo el input (WCAG 3.3.1); el toast solo avisa.
                                    const invalid = chosen ? validateUploadFile(chosen) : null;
                                    setFileError(invalid);
                                    if (invalid) toast.error(invalid);
                                }}
                                className="block w-full min-w-0 cursor-pointer rounded-xl border-2 border-dashed border-slate-200 bg-slate-50/80 p-4 text-sm text-slate-500 outline-none transition-colors file:mr-3 file:cursor-pointer file:rounded-lg file:border-0 file:bg-brand-primary file:px-4 file:py-2.5 file:text-sm file:font-semibold file:text-white hover:border-brand-primary/40 hover:file:bg-brand-primary-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-primary sm:p-6"
                            />
                            {fileError && (
                                <p id="upload-file-error" role="alert" className="mt-2 text-sm font-medium text-brand-danger">
                                    {fileError}
                                </p>
                            )}
                            <p className="text-xs text-slate-500 mt-2">
                                {uploadFormatsLabel()}
                            </p>
                            <p className="text-xs text-amber-600 mt-1 font-medium">
                                ⚠️ Solo compatible con tomografías de tórax (Modality: CT). Otros tipos (OT, MR, CR, etc.) producirán resultados no válidos.
                            </p>
                        </div>

                        <Button
                            type="submit"
                            variant="primary"
                            size="lg"
                            loading={loading}
                            disabled={!!successData}
                        >
                            {loading ? "Procesando archivo..." : "Subir DICOM"}
                        </Button>
                    </form>

                    {errorMsg && (
                        <div className="mt-6">
                            <AlertBanner
                                variant="error"
                                title="No pudimos procesar el archivo"
                                description={errorMsg}
                            />
                        </div>
                    )}

                    {/* Confirmación upload */}
                    {successData && !analysisResult && (
                        <div className="mt-8 rounded-2xl border border-emerald-200 bg-emerald-50 p-6">
                            <h2 className="text-lg font-bold text-emerald-800 border-b border-emerald-200 pb-3 mb-4">
                                Carga procesada exitosamente
                            </h2>
                            <div className="grid gap-4 text-sm text-slate-700 md:grid-cols-2">
                                {caseRef && (
                                    <div className="bg-white p-4 rounded-xl border border-emerald-100 shadow-sm md:col-span-2">
                                        <span className="block text-xs font-bold text-emerald-600 mb-1 uppercase tracking-wider">Referencia del caso</span>
                                        <span className="font-medium">{caseRef}</span>
                                    </div>
                                )}
                                <div className="bg-white p-4 rounded-xl border border-emerald-100 shadow-sm">
                                    <span className="block text-xs font-bold text-emerald-600 mb-1 uppercase tracking-wider">Archivo</span>
                                    <span className="font-medium truncate">{successData.filename}</span>
                                </div>
                                <div className="bg-white p-4 rounded-xl border border-emerald-100 shadow-sm">
                                    <span className="block text-xs font-bold text-emerald-600 mb-1 uppercase tracking-wider">Modalidad</span>
                                    <span className="font-medium">{successData.modality ?? "N/D"}</span>
                                </div>
                                <div className="bg-white p-4 rounded-xl border border-emerald-100 shadow-sm">
                                    <span className="block text-xs font-bold text-emerald-600 mb-1 uppercase tracking-wider">Fecha de estudio</span>
                                    <span className="font-medium">{successData.study_date ?? "N/D"}</span>
                                </div>
                                <div className="bg-white p-4 rounded-xl border border-emerald-100 shadow-sm">
                                    <span className="block text-xs font-bold text-emerald-600 mb-1 uppercase tracking-wider">Patient ID</span>
                                    <span className="font-medium">{successData.patient_id_dicom ?? "N/D"}</span>
                                </div>
                            </div>
                        </div>
                    )}
                </CardContent>
            </Card>

            {/* PASO 2: Formulario features clínicas y localización lobar */}
            {successData && !analysisResult && (
                <Card className="mt-6">
                    <CardContent className="p-5 sm:p-8">
                        <h2 className="text-lg font-bold text-slate-800 mb-1">
                            Parámetros radiológicos
                        </h2>
                        <p className="text-sm text-slate-500 mb-6">
                            Selecciona la localización anatómica del nódulo y ajusta las 8 características clínicas LIDC-IDRI para el análisis IA.
                        </p>

                        {/* Selector de Localización Lobar Anatómica (OBLIGATORIO) */}
                        <div className="mb-6">
                            <label htmlFor="upload-lobar-location" className="mb-2 block text-sm font-medium text-slate-700">
                                Localización lobar anatómica{" "}
                                <span className="text-brand-danger font-bold" aria-hidden="true">*</span>
                            </label>
                            <select
                                ref={lobarSelectRef}
                                id="upload-lobar-location"
                                name="lobar_location"
                                required
                                aria-required="true"
                                disabled={lobeLocked}
                                aria-invalid={lobarError ? true : undefined}
                                aria-describedby={lobarError ? "upload-lobar-error" : "upload-lobar-help"}
                                value={lobarLocation}
                                onChange={(e) => {
                                    setLobarLocation(e.target.value);
                                    if (e.target.value) setLobarError(null);
                                }}
                                className={`form-field font-medium disabled:bg-slate-100 disabled:text-slate-600 ${
                                    lobarError ? "border-brand-danger ring-1 ring-brand-danger/30" : "border-slate-300"
                                }`}
                            >
                                <option value="">Selecciona el lóbulo pulmonar…</option>
                                <optgroup label="Pulmón Derecho">
                                    {LOBAR_LOCATIONS.filter((l) => l.side === "Pulmón Derecho").map((l) => (
                                        <option key={l.value} value={l.value}>
                                            {l.label}
                                        </option>
                                    ))}
                                </optgroup>
                                <optgroup label="Pulmón Izquierdo">
                                    {LOBAR_LOCATIONS.filter((l) => l.side === "Pulmón Izquierdo").map((l) => (
                                        <option key={l.value} value={l.value}>
                                            {l.label}
                                        </option>
                                    ))}
                                </optgroup>
                            </select>
                            {lobarError && (
                                <p id="upload-lobar-error" role="alert" className="mt-2 text-sm font-medium text-brand-danger">
                                    {lobarError}
                                </p>
                            )}
                            <p id="upload-lobar-help" className="text-xs text-slate-500 mt-1.5 flex items-center gap-1">
                                {lobeLocked && <Lock className="h-3.5 w-3.5 text-brand-primary" aria-hidden="true" />}
                                {lobeLocked
                                    ? "Lóbulo fijado automáticamente para mantener trazabilidad anatómica con el estudio base."
                                    : "Obligatorio para construir el mapa pulmonar y comparar controles de la misma zona."}
                            </p>
                        </div>

                        {/* Rasgos Morfológicos LIDC-IDRI */}
                        <h3 className="text-xs font-bold text-slate-600 uppercase tracking-wider mb-4">
                            Rasgos Morfológicos LIDC-IDRI (8 variables cuantitativas)
                        </h3>
                        <div className="grid gap-6 md:grid-cols-2">
                            {FEATURE_LABELS.map(({ key, label, description }) => (
                                <div key={key}>
                                    <label className="block text-sm font-medium text-slate-700 mb-1">
                                        {label}
                                        <span className="ml-2 text-xs font-normal text-slate-400">
                                            (valor actual: {features[key]})
                                        </span>
                                    </label>
                                    <input
                                        type="range"
                                        min={1}
                                        max={key === "calcification" ? 6 : 5}
                                        step={1}
                                        value={features[key]}
                                        onChange={(e) =>
                                            setFeatures((prev) => ({
                                                ...prev,
                                                [key]: Number(e.target.value),
                                            }))
                                        }
                                        className="w-full accent-brand-primary"
                                    />
                                    <p className="text-xs text-slate-400 mt-1">{description}</p>
                                </div>
                            ))}
                        </div>

                        <Button
                            onClick={handleAnalyze}
                            variant="primary"
                            size="lg"
                            loading={analyzing}
                            className="mt-8 w-full"
                        >
                            {analyzing ? "Analizando con IA... (puede tardar hasta 2 min)" : "Analizar con IA"}
                        </Button>
                    </CardContent>
                </Card>
            )}

            {/* PASO 3 con la preferencia aún cargando: no se muestra el resultado. */}
            {analysisResult && blindReading === null && (
                <p role="status" className="mt-6 text-sm text-slate-500">
                    Cargando el resultado…
                </p>
            )}

            {/* PASO 3 con lectura ciega: sin resultado, visor ni valoración; la lectura se hace en el estudio. */}
            {analysisResult && blindReading === true && (
                <Card className="mt-6">
                    <CardContent className="p-5 sm:p-8">
                        <div className="flex items-start gap-3">
                            <EyeOff className="mt-0.5 h-5 w-5 shrink-0 text-slate-500" aria-hidden="true" />
                            <p className="text-sm text-slate-700">
                                Análisis completado. Tienes la lectura ciega activa: abre el estudio para registrar tu impresión antes de ver la IA.
                            </p>
                        </div>
                        <div className="mt-6 flex flex-col sm:flex-row flex-wrap gap-3">
                            <Link
                                href={`/platform/uploads/${analysisResult.dicom_id}`}
                                className={buttonVariants({ variant: "primary", size: "md" })}
                            >
                                Abrir el estudio
                            </Link>
                            {patientId && (
                                <Link
                                    href={`/platform/pacientes/${patientId}`}
                                    className={buttonVariants({ variant: "secondary", size: "md" })}
                                >
                                    Ver evolución del paciente
                                </Link>
                            )}
                            <Button onClick={handleReset} variant="secondary" size="md">
                                Subir otro estudio
                            </Button>
                        </div>
                    </CardContent>
                </Card>
            )}

            {/* PASO 3: Resultado */}
            {analysisResult && blindReading === false && (
                <Card className="mt-6">
                    <CardContent className="p-5 sm:p-8">
                        <h2 className="text-lg font-bold text-slate-800 mb-6">
                            Resultado del análisis IA
                        </h2>

                        <div className="grid gap-4 md:grid-cols-3 mb-6">
                            <div className={`rounded-xl border p-5 text-center ${riskColor(analysisResult.nivel_riesgo)}`}>
                                <p className="text-xs font-bold uppercase tracking-wider mb-1">Nivel de riesgo</p>
                                <p className="text-3xl font-bold">{analysisResult.nivel_riesgo}</p>
                            </div>
                            <div className="rounded-xl border border-slate-200 bg-slate-50 p-5 text-center">
                                <p className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-1">Score IA</p>
                                <p className="text-3xl font-bold text-slate-800">
                                    {(analysisResult.score * 100).toFixed(1)}%
                                </p>
                            </div>
                            <div className="rounded-xl border border-slate-200 bg-slate-50 p-5 text-center">
                                <p className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-1">Modelo</p>
                                <p className="text-sm font-semibold text-slate-700 mt-2">
                                    {analysisResult.modelo_version}
                                </p>
                            </div>
                        </div>

                        <div className="rounded-xl border border-slate-200 bg-slate-50 p-5">
                            <p className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-2">
                                Recomendación clínica
                            </p>
                            <p className="text-slate-700 font-medium">{analysisResult.recomendacion}</p>
                        </div>

                        {analysisResult.heatmap_base64 && (
                            <div className="mt-6">
                                <StudyViewerTabs
                                    uploadId={analysisResult.dicom_id}
                                    beforeUrl={analysisResult.original_signed_url ?? null}
                                    heatmapBase64={analysisResult.heatmap_base64}
                                    fileType={successData?.file_type ?? null}
                                    lobarLocation={lobarLocation || null}
                                    sourceSlice={analysisResult.source_slice ?? null}
                                    modelVersion={analysisResult.modelo_version}
                                    pixelGeometry={pixelGeometryFrom(successData?.volume_metadata)}
                                    summary={{
                                        score: analysisResult.score,
                                        riskLevel: asRiskLevel(analysisResult.nivel_riesgo),
                                        review: null,
                                    }}
                                    annotations={{
                                        uploadId: analysisResult.dicom_id,
                                        initial: [],
                                        save: saveAnnotationAction,
                                        remove: deleteAnnotationAction,
                                    }}
                                />
                                <div className="mt-4 flex flex-col sm:flex-row items-center justify-between gap-3 p-4 bg-slate-50 border border-slate-200 rounded-xl">
                                    <div className="text-xs text-slate-600">
                                        <p className="font-semibold text-slate-800">Estudio procesado con OncoScan 2.0</p>
                                        <p>Puedes acceder al informe anatomopatológico con biomarcadores y validar el caso.</p>
                                    </div>
                                    <Link
                                        href={`/platform/uploads/${analysisResult.dicom_id}/informe`}
                                        className={buttonVariants({ variant: "primary", size: "md" })}
                                    >
                                        Ver Informe Clínico Estandarizado
                                    </Link>
                                </div>
                            </div>
                        )}

                        <p className="mt-4 text-xs text-slate-400">
                            ⚠️ Este resultado es de apoyo diagnóstico y no reemplaza el criterio del especialista.
                        </p>

                        <div className="mt-6 flex flex-col sm:flex-row flex-wrap gap-3">
                            <Link
                                href={`/platform/uploads/${analysisResult.dicom_id}/informe`}
                                className={buttonVariants({ variant: "primary", size: "md" })}
                            >
                                Ver Informe Estandarizado →
                            </Link>
                            {patientId && (
                                <Link
                                    href={`/platform/pacientes/${patientId}`}
                                    className={buttonVariants({ variant: "secondary", size: "md" })}
                                >
                                    Ver evolución del paciente
                                </Link>
                            )}
                            <Link
                                href={`/platform/uploads/${analysisResult.dicom_id}`}
                                className={buttonVariants({ variant: "secondary", size: "md" })}
                            >
                                Ver estudio en historial
                            </Link>
                            <Button
                                onClick={handleReset}
                                variant="secondary"
                                size="md"
                            >
                                Subir otro estudio
                            </Button>
                        </div>
                    </CardContent>
                </Card>
            )}

            {/* PASO 4: Valoración del especialista */}
            {analysisResult && blindReading === false && (
                <div className="mt-6">
                    <ClinicalReviewForm
                        key={analysisResult.dicom_id}
                        uploadId={analysisResult.dicom_id}
                        initial={null}
                        defaultLobarLocation={lobarLocation || null}
                    />
                </div>
            )}

            {/* Modal: registrar paciente */}
            <Modal
                open={modalOpen}
                onClose={() => setModalOpen(false)}
                title="Registrar paciente"
                description="Crea un nuevo paciente para asociarlo a este estudio."
            >
                <form key={String(modalOpen)} action={modalAction} className="space-y-4">
                    <div>
                        <label htmlFor="modal-external-id" className="mb-1.5 block text-sm font-medium text-slate-700">
                            Código de paciente <span className="text-brand-danger">*</span>
                        </label>
                        <input
                            id="modal-external-id"
                            name="external_id"
                            type="text"
                            required
                            maxLength={100}
                            placeholder="Ej: CT-001, PAC-2026-001"
                            className="w-full rounded-xl border border-slate-300 bg-slate-50 px-4 py-3 text-sm text-slate-700 outline-none focus:border-brand-primary focus:ring-1 focus:ring-brand-primary transition-all"
                        />
                        <p className="mt-1 text-xs text-slate-400">
                            Código interno único para identificar a este paciente.
                        </p>
                    </div>
                    <div>
                        <label htmlFor="modal-display-alias" className="mb-1.5 block text-sm font-medium text-slate-700">
                            Alias o descripción <span className="text-slate-400 font-normal">(opcional)</span>
                        </label>
                        <input
                            id="modal-display-alias"
                            name="display_alias"
                            type="text"
                            maxLength={200}
                            placeholder="Ej: Paciente Tórax Estudio 2026"
                            className="w-full rounded-xl border border-slate-300 bg-slate-50 px-4 py-3 text-sm text-slate-700 outline-none focus:border-brand-primary focus:ring-1 focus:ring-brand-primary transition-all"
                        />
                    </div>
                    <div>
                        <label htmlFor="modal-notes" className="mb-1.5 block text-sm font-medium text-slate-700">
                            Notas clínicas <span className="text-slate-400 font-normal">(opcional)</span>
                        </label>
                        <textarea
                            id="modal-notes"
                            name="notes"
                            rows={3}
                            maxLength={1000}
                            placeholder="Notas adicionales sobre el caso..."
                            className="w-full resize-none rounded-xl border border-slate-300 bg-slate-50 px-4 py-3 text-sm text-slate-700 outline-none focus:border-brand-primary focus:ring-1 focus:ring-brand-primary transition-all"
                        />
                    </div>

                    {modalState.error && (
                        <AlertBanner
                            variant="error"
                            title="No se pudo registrar el paciente"
                            description={modalState.error}
                        />
                    )}

                    <div className="flex justify-end gap-3 pt-2">
                        <Button
                            type="button"
                            variant="secondary"
                            size="md"
                            onClick={() => setModalOpen(false)}
                        >
                            Cancelar
                        </Button>
                        <Button
                            type="submit"
                            variant="primary"
                            size="md"
                            loading={modalPending}
                        >
                            {modalPending ? "Registrando..." : "Registrar"}
                        </Button>
                    </div>
                </form>
            </Modal>
        </PageContainer>
    );
}

export default function UploadDicomPage() {
    return (
        <Suspense
            fallback={
                <PageContainer maxWidth="4xl">
                    <div className="py-12 text-sm text-slate-500">Cargando módulo de carga…</div>
                </PageContainer>
            }
        >
            <UploadDicomContent />
        </Suspense>
    );
}
