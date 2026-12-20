import Link from "next/link";
import { redirect } from "next/navigation";
import { FileStack, Search } from "lucide-react";
import { createClient } from "@/utils/supabase/server";
import { loadBlindContext, maskBlindPending } from "@/lib/blindReading";
import { PageContainer } from "@/components/ui/PageContainer";
import { SectionHeader } from "@/components/ui/SectionHeader";
import { Card, CardContent } from "@/components/ui/Card";
import { Button, buttonVariants } from "@/components/ui/Button";
import { AlertBanner } from "@/components/ui/AlertBanner";
import { BatchHistoryTable, type UploadRecord } from "./BatchHistoryTable";

type PageProps = {
    searchParams: Promise<{ q?: string }>;
};

// La tabla es un Client Component: sus props viajan al navegador. De metadata_json
// solo pasan las claves que lee; el resto (salida de la IA, email de quien subió) no sale.
function tableMetadata(meta: UploadRecord["metadata_json"]): UploadRecord["metadata_json"] {
    if (!meta) return null;
    const out: NonNullable<UploadRecord["metadata_json"]> = {};
    if (meta.case_ref !== undefined) out.case_ref = meta.case_ref;
    if (meta.batch_sequence !== undefined) out.batch_sequence = meta.batch_sequence;
    return out;
}

export default async function UploadsPage({ searchParams }: PageProps) {
    const { q } = await searchParams;
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) redirect("/login");

    let query = supabase
        .from("dicom_uploads")
        .select("id, original_name, modality, study_date, patient_id_dicom, upload_status, created_at, file_type, ai_score, ai_risk_level, batch_id, metadata_json")
        .order("created_at", { ascending: false });

    if (q && q.trim()) {
        const escaped = q
            .trim()
            .replace(/\\/g, "\\\\")
            .replace(/[%_]/g, "\\$&")
            .replace(/[,()'"]/g, "");
        query = query.or(
            `original_name.ilike.%${escaped}%,metadata_json->>case_ref.ilike.%${escaped}%`
        );
    }

    const { data: uploads, error } = await query;
    // Lectura ciega: el riesgo y el score de los pendientes no salen del servidor.
    // Si no se puede saber qué está revelado, loadBlindContext lanza (falla cerrado).
    const blind = await loadBlindContext(supabase, user.id);
    const filtered: UploadRecord[] = maskBlindPending((uploads as unknown as UploadRecord[]) || [], blind)
        .map((row) => ({ ...row, metadata_json: tableMetadata(row.metadata_json) }));

    return (
        <PageContainer maxWidth="full">
            <SectionHeader
                title="Historial de cargas y análisis"
                description="Listado centralizado de estudios DICOM, cargas individuales y lotes de análisis IA."
                action={
                    <>
                        <Link
                            href="/platform/upload"
                            className={buttonVariants({ variant: "primary", size: "md" })}
                        >
                            Subir DICOM
                        </Link>
                        <Link
                            href="/platform/analyze/batch"
                            className={buttonVariants({ variant: "secondary", size: "md" })}
                        >
                            Análisis por Lote
                        </Link>
                    </>
                }
            />

            {/* Buscador */}
            <form method="GET" className="mb-6 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-panel">
                <div className="flex flex-wrap items-center gap-3">
                    <div className="relative min-w-0 flex-1 basis-56">
                        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />
                        <label htmlFor="uploads-search" className="sr-only">Buscar estudios</label>
                        <input
                            id="uploads-search"
                            type="text"
                            name="q"
                            defaultValue={q ?? ""}
                            placeholder="Buscar por nombre de archivo o referencia del caso..."
                            className="form-field py-2.5 pl-9"
                        />
                    </div>
                    <Button type="submit" variant="primary" size="md">
                        Buscar
                    </Button>
                    {q && (
                        <Link
                            href="/platform/uploads"
                            className={buttonVariants({ variant: "secondary", size: "md" })}
                        >
                            Limpiar
                        </Link>
                    )}
                </div>
                {q && (
                    <p className="text-xs text-slate-500 mt-2">
                        {filtered.length} resultado(s) para &quot;{q}&quot;
                    </p>
                )}
            </form>

            {error && (
                <div className="mb-6">
                    <AlertBanner
                        variant="error"
                        title="Error cargando historial"
                        description={error.message}
                    />
                </div>
            )}

            {!filtered || filtered.length === 0 ? (
                <Card>
                    <CardContent className="px-6 py-12 text-center sm:p-16">
                        <div className="mx-auto mb-5 flex h-14 w-14 items-center justify-center rounded-2xl border border-slate-200 bg-slate-50">
                            <FileStack className="h-6 w-6 text-slate-400" aria-hidden="true" />
                        </div>
                        <h3 className="text-xl font-bold text-slate-800 mb-2">
                            {q ? "Sin resultados" : "No hay estudios registrados"}
                        </h3>
                        <p className="mx-auto mb-7 max-w-sm text-sm leading-relaxed text-slate-500">
                            {q
                                ? `No se encontraron estudios que coincidan con "${q}".`
                                : "Aún no se ha realizado ninguna carga exitosa."}
                        </p>
                        {!q && (
                            <Link
                                href="/platform/upload"
                                className={buttonVariants({ variant: "primary", size: "lg" })}
                            >
                                Realizar la primera carga
                            </Link>
                        )}
                    </CardContent>
                </Card>
            ) : (
                <BatchHistoryTable uploads={filtered} />
            )}
        </PageContainer>
    );
}
