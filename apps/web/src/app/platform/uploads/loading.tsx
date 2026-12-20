import { PageContainer } from "@/components/ui/PageContainer";

export default function UploadsLoading() {
    return (
        <PageContainer maxWidth="full">
            <div className="mb-8">
                <div className="mb-2 h-7 w-full max-w-72 rounded bg-slate-200 motion-safe:animate-pulse" />
                <div className="h-4 w-full max-w-96 rounded bg-slate-200 motion-safe:animate-pulse" />
            </div>
            <div className="h-12 bg-slate-200 rounded-xl mb-6 animate-pulse" />
            <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
                <div className="h-12 bg-slate-100 animate-pulse" />
                {[0, 1, 2, 3, 4, 5].map((i) => (
                    <div key={i} className="h-14 border-t border-slate-100 bg-white animate-pulse" />
                ))}
            </div>
        </PageContainer>
    );
}
