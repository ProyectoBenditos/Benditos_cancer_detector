import React from "react";

interface SectionHeaderProps {
  title: string;
  description?: string;
  action?: React.ReactNode;
}

export function SectionHeader({ title, description, action }: SectionHeaderProps) {
  return (
    <div className="mb-7 flex flex-col justify-between gap-4 border-b border-slate-200/80 pb-6 md:flex-row md:items-center print:mb-4 print:pb-3">
      <div className="min-w-0">
        <h1 className="text-2xl font-bold tracking-tight text-slate-800">{title}</h1>
        {description && (
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-slate-500">{description}</p>
        )}
      </div>
      {action && (
        <div className="flex flex-wrap items-center gap-3 text-sm font-medium md:shrink-0">
          {action}
        </div>
      )}
    </div>
  );
}
