import Link from "next/link";
import { PageContainer } from "@/components/ui/PageContainer";
import { ArrowLeft } from "lucide-react";
import LocalTwin from "./LocalTwin";

export const metadata = { title: "Gemelo pulmonar 3D (MONAI + v3) · OncoScan" };

/** Research visualization only. Static CT cannot establish patient physiology. */
export default function LocalTwinPage() {
  return (
    <main className="min-h-dvh bg-brand-bg px-3 py-5 sm:px-6">
      <PageContainer maxWidth="7xl">
        <header className="mb-4 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-brand-primary sm:text-3xl">Gemelo pulmonar 3D</h1>
            <p className="mt-1 text-xs text-slate-600 sm:text-sm">Visualización exploratoria sin uso diagnóstico.</p>
          </div>
          <Link href="/demo/pulmon-3d" className="inline-flex min-h-8 items-center gap-2 rounded-lg text-xs font-medium text-brand-primary hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-primary">
            <ArrowLeft className="size-3.5" aria-hidden="true" /> Visor volumétrico
          </Link>
        </header>
        <LocalTwin />
      </PageContainer>
    </main>
  );
}
