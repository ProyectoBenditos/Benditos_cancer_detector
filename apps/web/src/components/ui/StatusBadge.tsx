import React from "react";

interface StatusBadgeProps {
  status: string;
}

export function StatusBadge({ status }: StatusBadgeProps) {
  const normalizedStatus = status.toLowerCase();

  let styles = "bg-slate-100 text-slate-700 border-slate-200"; // fallback

  if (
    normalizedStatus === "completed" ||
    normalizedStatus === "completado" ||
    normalizedStatus === "success" ||
    normalizedStatus === "ai_completed"
  ) {
    styles = "bg-emerald-50 text-emerald-700 border-emerald-200";
  } else if (
    normalizedStatus === "pending" ||
    normalizedStatus === "pendiente" ||
    normalizedStatus === "processing"
  ) {
    styles = "bg-amber-50 text-amber-700 border-amber-200";
  } else if (
    normalizedStatus === "failed" ||
    normalizedStatus === "error" ||
    normalizedStatus === "critical" ||
    normalizedStatus === "ai_failed"
  ) {
    styles = "bg-brand-danger/10 text-brand-danger border-brand-danger/20";
  }

  return (
    <span
      className={`inline-flex shrink-0 items-center whitespace-nowrap rounded-full border px-2.5 py-1 text-xs font-semibold leading-tight ${styles}`}
      aria-label={`Estado: ${status}`}
    >
      {status}
    </span>
  );
}
