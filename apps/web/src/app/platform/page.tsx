import Link from "next/link";
import { after } from "next/server";
import { createClient } from "@/utils/supabase/server";
import {
    Upload, FileStack, Brain, FileText, CheckCircle2, ShieldAlert, Users
} from "lucide-react";
import { Card, CardContent } from "@/components/ui/Card";
import { PageContainer } from "@/components/ui/PageContainer";
import { RiskBadge, type RiskLevel } from "@/components/ui/RiskBadge";
import { AlertBanner } from "@/components/ui/AlertBanner";
import { buttonVariants } from "@/components/ui/Button";
import { SourceLink } from "@/components/referencias/SourceLink";
import { REFERENCES } from "@/lib/references";

type RecentUpload = {
    id: string;
    original_name: string;
    ai_risk_level: string | null;
    ai_score: number | null;
    upload_status: string;
    created_at: string;
    file_type: string;
    metadata_json: Record<string, unknown> | null;
};

function asRiskLevel(level: string | null): RiskLevel | null {
    if (level === "ALTO" || level === "MEDIO" || level === "BAJO") return level;
    return null;
}

export default async function PlatformPage() {
    // Render Free duerme el backend tras 15 min sin tráfico; este ping lo despierta antes de que el médico suba un estudio.
    after(() =>
        fetch(`${process.env.API_URL}/api/v1/health`, {
            cache: "no-store",
            signal: AbortSignal.timeout(10_000),
        }).catch(() => { })
    );

    const supabase = await createClient();

    const { data: { user } } = await supabase.auth.getUser();

    const { data: userProfile } = await supabase
        .from("profiles")
        .select("role")
        .eq("id", user?.id ?? "")
        .single();

    const isAdmin = userProfile?.role === "admin";

    let pendingCount: number | null = null;
    if (isAdmin) {
        const { count } = await supabase
            .from("profiles")
            .select("*", { count: "exact", head: true })
            .eq("status", "pending");
        pendingCount = count;
    }

    const { count: totalUploads } = await supabase
        .from("dicom_uploads")
        .select("*", { count: "exact", head: true });

    const { count: altosRiesgo } = await supabase
        .from("dicom_uploads")
        .select("*", { count: "exact", head: true })
        .eq("ai_risk_level", "ALTO");

    const { count: analizados } = await supabase
        .from("dicom_uploads")
        .select("*", { count: "exact", head: true })
        .eq("upload_status", "analyzed");

    const { data: recientes } = await supabase
        .from("dicom_uploads")
        .select("id, original_name, ai_risk_level, ai_score, upload_status, created_at, file_type, metadata_json")
        .order("created_at", { ascending: false })
        .limit(5)
        .returns<RecentUpload[]>();

    return (
        <PageContainer>
            <header className="mb-7 border-b border-slate-200/80 pb-6">
                <h1 className="text-2xl font-bold tracking-tight text-slate-800">Dashboard general</h1>
                <p className="mt-2 max-w-2xl text-sm text-slate-600">
                    Plataforma de apoyo diagnóstico oncológico mediante inteligencia artificial. Los resultados son referenciales y no sustituyen el criterio médico.
                </p>
                <nav aria-label="Acciones rápidas" className="mt-5 flex flex-wrap items-center gap-2.5">
                    <Link href="/platform/upload" className={`${buttonVariants({ size: "lg" })} min-h-12 gap-2.5 sm:min-w-40`}>
                        <Upload className="size-5" aria-hidden="true" />
                        Subir DICOM
                    </Link>
                    <Link href="/platform/uploads" className={`${buttonVariants({ variant: "secondary", size: "lg" })} min-h-12 gap-2.5 sm:min-w-40`}>
                        <FileStack className="size-5" aria-hidden="true" />
                        Historial DICOM
                    </Link>
                    <Link href="/platform/reportes" className={`${buttonVariants({ variant: "secondary", size: "lg" })} min-h-12 gap-2.5 sm:min-w-40`}>
                        <FileText className="size-5" aria-hidden="true" />
                        Exportar reportes
                    </Link>
                </nav>
            </header>

            {isAdmin && (
                <div className="mb-8">
                    <h2 className="text-xs font-bold uppercase tracking-widest text-slate-500 mb-4">
                        Administración
                    </h2>
                    <Card>
                        <CardContent className="p-5">
                            <div className="flex flex-col sm:flex-row sm:items-center gap-4">
                                <div className="flex-1">
                                    <AlertBanner
                                        variant={pendingCount && pendingCount > 0 ? "warning" : "info"}
                                        title={
                                            pendingCount && pendingCount > 0
                                                ? `${pendingCount} médico${pendingCount !== 1 ? "s" : ""} pendiente${pendingCount !== 1 ? "s" : ""} de aprobación`
                                                : "No hay médicos pendientes de aprobación"
                                        }
                                        description={
                                            pendingCount && pendingCount > 0
                                                ? "Revisa y aprueba las solicitudes de acceso a la plataforma."
                                                : undefined
                                        }
                                    />
                                </div>
                                <Link
                                    href="/platform/admin/medicos"
                                    className={buttonVariants({ variant: "secondary", size: "md" })}
                                >
                                    <Users className="w-4 h-4 mr-2" aria-hidden="true" />
                                    Ir a aprobaciones
                                </Link>
                            </div>
                        </CardContent>
                    </Card>
                </div>
            )}

            <div className="space-y-8">
                {/* KPIs reales */}
                <div>
                    <h2 className="text-xs font-bold uppercase tracking-widest text-slate-500 mb-4">Métricas Operativas</h2>
                    <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
                        <Card>
                            <CardContent className="flex flex-col gap-2 p-4 sm:p-5">
                                <div className="flex items-center justify-between gap-2">
                                    <p className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Total Estudios</p>
                                    <FileStack className="size-4 shrink-0 text-slate-400" aria-hidden="true" />
                                </div>
                                <p className="text-3xl font-bold tracking-tight tabular-nums text-slate-800">{totalUploads ?? 0}</p>
                                <Link href="/platform/uploads" className="text-xs text-brand-primary font-medium hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary focus-visible:ring-offset-1 rounded">Ver historial →</Link>
                            </CardContent>
                        </Card>

                        <Card>
                            <CardContent className="flex flex-col gap-2 p-4 sm:p-5">
                                <div className="flex items-center justify-between gap-2">
                                    <p className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Analizados</p>
                                    <CheckCircle2 className="size-4 shrink-0 text-emerald-600" aria-hidden="true" />
                                </div>
                                <p className="text-3xl font-bold tracking-tight tabular-nums text-emerald-600">{analizados ?? 0}</p>
                                <p className="text-xs text-slate-500 font-medium">Con resultado IA</p>
                            </CardContent>
                        </Card>

                        <Card className="border-brand-danger/20 bg-brand-danger/5">
                            <CardContent className="flex flex-col gap-2 p-4 sm:p-5">
                                <div className="flex items-center justify-between gap-2">
                                    <p className="text-xs font-semibold text-brand-danger uppercase tracking-wider">Riesgo Alto</p>
                                    <ShieldAlert className="size-4 shrink-0 text-brand-danger" aria-hidden="true" />
                                </div>
                                <p className="text-3xl font-bold tracking-tight tabular-nums text-brand-danger">{altosRiesgo ?? 0}</p>
                                <Link href="/platform/alertas" className="text-xs text-brand-danger font-medium hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-danger focus-visible:ring-offset-1 rounded">Ver alertas →</Link>
                            </CardContent>
                        </Card>

                        <Card>
                            <CardContent className="flex h-full flex-col gap-2 p-4 sm:p-5">
                                <div className="flex items-center justify-between gap-2">
                                    <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">Modelo activo</p>
                                    <Brain className="size-4 shrink-0 text-slate-400" aria-hidden="true" />
                                </div>
                                <p className="my-auto text-sm font-semibold text-slate-800 [overflow-wrap:anywhere]">multimodal-v1.2</p>
                                <Link href="/platform/modelo" className="rounded text-xs font-medium text-brand-primary hover:underline focus-visible:ring-2 focus-visible:ring-brand-primary">Ver detalles →</Link>
                            </CardContent>
                        </Card>
                    </div>
                </div>

                {/* Actividad reciente */}
                <div>
                    <div className="flex items-center justify-between mb-4">
                        <h2 className="text-xs font-bold uppercase tracking-widest text-slate-500">Actividad Reciente</h2>
                        <Link href="/platform/uploads" className="text-xs text-brand-primary font-semibold hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary focus-visible:ring-offset-1 rounded">Ver todo →</Link>
                    </div>
                    <Card>
                        <CardContent className="p-0">
                            {!recientes || recientes.length === 0 ? (
                                <div className="flex flex-col items-center px-6 py-10 text-center text-sm">
                                    <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl border border-slate-200 bg-slate-50">
                                        <FileStack className="h-5 w-5 text-slate-400" aria-hidden="true" />
                                    </div>
                                    <p className="font-semibold text-slate-700">Tu historial comienza aquí</p>
                                    <p className="mt-1 text-slate-500">No hay estudios aún. <Link href="/platform/upload" className="rounded font-medium text-brand-primary underline underline-offset-4 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary focus-visible:ring-offset-1">Sube el primero</Link>.</p>
                                </div>
                            ) : (
                                <ul className="divide-y divide-slate-100">
                                    {recientes.map((u) => {
                                        const isAnalysis = u.file_type === "png_analysis";
                                        const href = isAnalysis ? `/platform/analyze/${u.id}` : `/platform/uploads/${u.id}`;
                                        return (
                                            <li key={u.id}>
                                                <Link
                                                    href={href}
                                                    className="flex items-center gap-4 px-5 py-3.5 hover:bg-slate-50 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary focus-visible:ring-inset"
                                                >
                                                    <div className="w-8 h-8 rounded-lg bg-slate-100 flex items-center justify-center shrink-0">
                                                        {isAnalysis
                                                            ? <Brain className="w-4 h-4 text-brand-primary" aria-hidden="true" />
                                                            : <FileStack className="w-4 h-4 text-slate-500" aria-hidden="true" />
                                                        }
                                                    </div>
                                                    <div className="flex-1 min-w-0">
                                                        <p className="text-sm font-medium text-slate-800 truncate">{u.original_name}</p>
                                                        <p className="text-xs text-slate-500">{new Date(u.created_at).toLocaleString()}</p>
                                                    </div>
                                                    <RiskBadge level={asRiskLevel(u.ai_risk_level)} />
                                                </Link>
                                            </li>
                                        );
                                    })}
                                </ul>
                            )}
                        </CardContent>
                    </Card>
                </div>
                <p className="text-xs leading-relaxed text-slate-500">
                    Modelo entrenado con{" "}
                    <SourceLink href={REFERENCES.lidcData.url}>LIDC-IDRI</SourceLink>. Seguimiento clínico según la{" "}
                    <SourceLink href={REFERENCES.gpc36.url}>GPC No. 36 MinSalud</SourceLink>.{" "}
                    <Link
                        href="/platform/modelo#referencias"
                        className="rounded text-brand-primary underline underline-offset-2 focus-visible:ring-2 focus-visible:ring-brand-primary"
                    >
                        Todas las fuentes →
                    </Link>
                </p>
            </div>
        </PageContainer>
    );
}
