import { PageContainer } from "@/components/ui/PageContainer";

export default function DashboardLoading() {
    return (
        <PageContainer>
            <div className="mb-7 space-y-3 border-b border-slate-200/80 pb-6 motion-safe:animate-pulse" aria-hidden="true">
                <div className="h-7 w-44 rounded bg-slate-200" />
                <div className="h-4 w-full max-w-xl rounded bg-slate-200" />
                <div className="h-9 w-full max-w-xs rounded-lg bg-slate-200" />
            </div>
            <div className="space-y-8 motion-safe:animate-pulse" aria-hidden="true">
                <div>
                    <div className="mb-4 h-3 w-40 rounded bg-slate-200" />
                    <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
                        {[0, 1, 2, 3].map((i) => (
                            <div key={i} className="h-28 rounded-2xl border border-slate-200 bg-white" />
                        ))}
                    </div>
                </div>
                <div>
                    <div className="mb-4 h-3 w-40 rounded bg-slate-200" />
                    <div className="h-56 rounded-2xl border border-slate-200 bg-white" />
                </div>
            </div>
        </PageContainer>
    );
}
