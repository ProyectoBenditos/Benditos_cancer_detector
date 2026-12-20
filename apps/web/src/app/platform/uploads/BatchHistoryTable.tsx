"use client";

import React, { useState } from "react";
import Link from "next/link";
import { TableRow, TableHeaderCell, TableCell } from "@/components/ui/Table";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { RiskBadge, type RiskLevel } from "@/components/ui/RiskBadge";
import { BlindPendingBadge } from "@/components/ui/BlindPendingBadge";
import { ChevronDown, ChevronRight, Layers } from "lucide-react";
import styles from "./BatchHistoryTable.module.css";

const columns = {
  file: "Archivo / Descripción",
  type: "Tipo",
  reference: "Referencia",
  modality: "Modalidad",
  studyDate: "Fecha estudio",
  risk: "Riesgo IA",
  score: "Score IA",
  status: "Estado",
  createdAt: "Ingresado",
  action: "Acción",
};

type HistoryCellProps = React.ComponentProps<typeof TableCell> & { column: keyof typeof columns };

function HistoryCell({ column, children, ...props }: HistoryCellProps) {
  return (
    <TableCell role="cell" data-column={column} {...props}>
      {column !== "action" && <span className={styles.fieldLabel} aria-hidden="true">{columns[column]}</span>}
      {children}
    </TableCell>
  );
}

export type UploadRecord = {
  id: string;
  original_name: string;
  modality: string | null;
  study_date: string | null;
  patient_id_dicom: string | null;
  upload_status: string;
  created_at: string;
  file_type: string;
  ai_score: number | null;
  ai_risk_level: string | null;
  batch_id: string | null;
  metadata_json: {
    case_ref?: string;
    batch_sequence?: number;
    [key: string]: unknown;
  } | null;
  /** Lectura ciega: el servidor ya quitó la IA; la fila no la muestra aunque llegue. */
  blind_pending?: boolean;
};

type GroupedBatch = {
  batch_id: string;
  batch_sequence?: number;
  created_at: string;
  items: UploadRecord[];
  highest_risk: RiskLevel | null;
  avg_score: number | null;
  /** Sin riesgo revelado y con imágenes pendientes de lectura ciega. */
  all_blind_pending: boolean;
  status: string;
};

type ItemOrGroup =
  | { type: "single"; record: UploadRecord }
  | { type: "batch"; group: GroupedBatch };

const RISK_WEIGHT: Record<string, number> = {
  ALTO: 3,
  MEDIO: 2,
  BAJO: 1,
};

function getHighestRisk(items: UploadRecord[]): RiskLevel | null {
  let highest: string | null = null;
  let maxWeight = 0;

  for (const item of items) {
    if (item.blind_pending) continue;
    if (item.ai_risk_level && RISK_WEIGHT[item.ai_risk_level]) {
      const w = RISK_WEIGHT[item.ai_risk_level];
      if (w > maxWeight) {
        maxWeight = w;
        highest = item.ai_risk_level;
      }
    }
  }
  return highest as RiskLevel | null;
}

export function BatchHistoryTable({ uploads }: { uploads: UploadRecord[] }) {
  const [expandedBatches, setExpandedBatches] = useState<Record<string, boolean>>({});

  const toggleBatch = (batchId: string) => {
    setExpandedBatches((prev) => ({
      ...prev,
      [batchId]: !prev[batchId],
    }));
  };

  // Group uploads by batch_id or keep single
  const itemsOrGroups: ItemOrGroup[] = [];
  const batchMap = new Map<string, UploadRecord[]>();
  const processedBatchIds = new Set<string>();

  // Collect batch items
  for (const upload of uploads) {
    if (upload.batch_id) {
      if (!batchMap.has(upload.batch_id)) {
        batchMap.set(upload.batch_id, []);
      }
      batchMap.get(upload.batch_id)!.push(upload);
    }
  }

  // Build sorted items/groups preserving order of latest created_at
  for (const upload of uploads) {
    if (upload.batch_id) {
      if (!processedBatchIds.has(upload.batch_id)) {
        processedBatchIds.add(upload.batch_id);
        const batchItems = batchMap.get(upload.batch_id)!;
        const highestRisk = getHighestRisk(batchItems);
        // Las imágenes pendientes de lectura ciega no cuentan en el riesgo ni en el promedio.
        const scores = batchItems
          .filter((i) => !i.blind_pending)
          .map((i) => i.ai_score)
          .filter((s): s is number => s !== null);
        const avgScore = scores.length > 0 ? scores.reduce((a, b) => a + b, 0) / scores.length : null;

        // Sequence number from metadata or 1
        const seq = batchItems[0]?.metadata_json?.batch_sequence;

        itemsOrGroups.push({
          type: "batch",
          group: {
            batch_id: upload.batch_id,
            batch_sequence: seq,
            created_at: upload.created_at,
            items: batchItems,
            highest_risk: highestRisk,
            avg_score: avgScore,
            all_blind_pending: highestRisk === null && batchItems.some((i) => i.blind_pending),
            status: batchItems.every((i) => i.upload_status === "analyzed" || i.upload_status === "ai_completed")
              ? "analyzed"
              : batchItems.some((i) => i.upload_status === "processing")
              ? "processing"
              : "queued",
          },
        });
      }
    } else {
      itemsOrGroups.push({
        type: "single",
        record: upload,
      });
    }
  }

  return (
    <div className={`${styles.history} rounded-2xl border border-slate-200/80 bg-white shadow-panel`}>
      <table role="table" aria-label="Historial de estudios" className={`${styles.table} text-left text-sm tabular-nums`}>
        <thead role="rowgroup" className="border-b border-slate-200/80 bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-600">
          <tr role="row">
            {Object.entries(columns).map(([key, label]) => (
              <TableHeaderCell key={key} role="columnheader" scope="col" className={key === "action" ? "text-right" : ""}>
                {label}
              </TableHeaderCell>
            ))}
          </tr>
        </thead>
        <tbody role="rowgroup" className="divide-y divide-slate-200/80">
          {itemsOrGroups.map((entry) => {
            if (entry.type === "single") {
              const upload = entry.record;
              const isAnalysis = upload.file_type === "png_analysis";
              const detailHref = isAnalysis
                ? `/platform/analyze/${upload.id}`
                : `/platform/uploads/${upload.id}`;

              return (
                <TableRow key={upload.id} role="row">
                  <HistoryCell column="file" className="font-semibold text-slate-800">
                    {upload.original_name}
                  </HistoryCell>
                  <HistoryCell column="type">
                    <span className={`inline-block rounded-md border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${
                      upload.file_type === "dicom_series"
                        ? "bg-indigo-50 text-indigo-700 border-indigo-200"
                        : upload.file_type === "nifti_volume"
                        ? "bg-cyan-50 text-cyan-700 border-cyan-200"
                        : isAnalysis
                        ? "bg-brand-primary/10 text-brand-primary border-brand-primary/20"
                        : "bg-slate-100 text-slate-700 border-slate-200"
                    }`}>
                      {upload.file_type === "dicom_series"
                        ? "SERIE 3D"
                        : upload.file_type === "nifti_volume"
                        ? "NIfTI 3D"
                        : isAnalysis
                        ? "IA"
                        : "DICOM"}
                    </span>
                  </HistoryCell>
                  <HistoryCell column="reference" className="text-slate-600">
                    {upload.metadata_json?.case_ref ? (
                      <span className="inline-block rounded-md border border-blue-200 bg-blue-50 px-2 py-0.5 text-xs font-medium text-blue-700">
                        {upload.metadata_json.case_ref}
                      </span>
                    ) : (
                      <span className="text-slate-400 text-xs">—</span>
                    )}
                  </HistoryCell>
                  <HistoryCell column="modality">{upload.modality ?? "N/D"}</HistoryCell>
                  <HistoryCell column="studyDate" className="text-slate-500">{upload.study_date ?? "N/D"}</HistoryCell>
                  <HistoryCell column="risk">
                    {upload.blind_pending ? (
                      <BlindPendingBadge />
                    ) : (
                      <RiskBadge level={upload.ai_risk_level as RiskLevel | null} />
                    )}
                  </HistoryCell>
                  <HistoryCell column="score" className="text-slate-700 font-medium">
                    {!upload.blind_pending && upload.ai_score != null ? `${(upload.ai_score * 100).toFixed(1)}%` : <span className="text-slate-400 text-xs">—</span>}
                  </HistoryCell>
                  <HistoryCell column="status">
                    <StatusBadge status={upload.upload_status} />
                  </HistoryCell>
                  <HistoryCell column="createdAt" className="text-slate-500 text-xs">
                    {new Date(upload.created_at).toLocaleDateString()}
                  </HistoryCell>
                  <HistoryCell column="action" className="text-right font-medium">
                    <Link
                      href={detailHref}
                      className="text-brand-primary hover:text-brand-primary-hover hover:underline transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary focus-visible:ring-offset-1 rounded text-xs font-semibold"
                    >
                      Ver detalle
                    </Link>
                  </HistoryCell>
                </TableRow>
              );
            }

            // Render Grouped Batch Row (Accordion)
            const group = entry.group;
            const isExpanded = !!expandedBatches[group.batch_id];
            const batchCode = group.batch_sequence ? `batch_${String(group.batch_sequence).padStart(3, "0")}` : `batch_001`;

            return (
              <React.Fragment key={`batch-${group.batch_id}`}>
                <TableRow role="row" className="bg-slate-50/70 hover:bg-slate-100/80 transition-colors">
                  <HistoryCell column="file" className="font-semibold text-slate-800">
                    <button
                      type="button"
                      onClick={() => toggleBatch(group.batch_id)}
                      aria-expanded={isExpanded}
                      className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 rounded text-left hover:text-brand-primary focus-visible:outline-2 focus-visible:outline-brand-primary"
                    >
                      {isExpanded ? (
                        <ChevronDown className="size-4 shrink-0 text-brand-primary" aria-hidden="true" />
                      ) : (
                        <ChevronRight className="size-4 shrink-0 text-slate-400" aria-hidden="true" />
                      )}
                      <Layers className="size-4 shrink-0 text-brand-primary" aria-hidden="true" />
                      <span className="font-mono">{batchCode}</span>
                      <span className="text-xs font-normal text-slate-500">({group.items.length} imágenes)</span>
                    </button>
                  </HistoryCell>
                  <HistoryCell column="type">
                    <span className="px-2 py-0.5 rounded-md text-[10px] font-bold border uppercase tracking-wider bg-brand-primary/10 text-brand-primary border-brand-primary/20">
                      Lote
                    </span>
                  </HistoryCell>
                  <HistoryCell column="reference">
                    <span className="inline-block rounded-md border border-blue-200 bg-blue-50 px-2 py-0.5 font-mono text-xs font-medium text-blue-700">
                      {group.items[0]?.metadata_json?.case_ref || batchCode}
                    </span>
                  </HistoryCell>
                  <HistoryCell column="modality">
                    <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase border bg-slate-200 text-slate-700">
                      Lote
                    </span>
                  </HistoryCell>
                  <HistoryCell column="studyDate" className="text-slate-500">
                    {group.items[0]?.study_date ?? "N/D"}
                  </HistoryCell>
                  <HistoryCell column="risk">
                    {group.all_blind_pending ? <BlindPendingBadge /> : <RiskBadge level={group.highest_risk} />}
                  </HistoryCell>
                  <HistoryCell column="score" className="text-slate-700 font-medium">
                    {group.avg_score !== null ? (
                      <span title="Promedio del lote">{(group.avg_score * 100).toFixed(1)}%</span>
                    ) : (
                      <span className="text-slate-400 text-xs">—</span>
                    )}
                  </HistoryCell>
                  <HistoryCell column="status">
                    <StatusBadge status={group.status} />
                  </HistoryCell>
                  <HistoryCell column="createdAt" className="text-slate-500 text-xs">
                    {new Date(group.created_at).toLocaleDateString()}
                  </HistoryCell>
                  <HistoryCell column="action" className="text-right font-medium">
                    <button
                      type="button"
                      onClick={() => toggleBatch(group.batch_id)}
                      aria-expanded={isExpanded}
                      className="inline-flex items-center gap-1 rounded text-xs font-semibold text-brand-primary hover:underline focus-visible:outline-2 focus-visible:outline-brand-primary"
                    >
                      {isExpanded ? "Ocultar" : "Ver detalle"}
                      <ChevronDown className={`size-3.5 shrink-0 transition-transform ${isExpanded ? "rotate-180" : ""}`} aria-hidden="true" />
                    </button>
                  </HistoryCell>
                </TableRow>

                {/* Sub-table when accordion is expanded */}
                {isExpanded && (
                  <TableRow role="row" className="bg-slate-100/50">
                    <TableCell role="cell" colSpan={Object.keys(columns).length} className={styles.batchDetails}>
                      <div className="rounded-lg bg-slate-100/60 px-3 py-3 sm:px-5">
                        <div className="mb-2 flex items-center justify-between">
                          <p className="text-xs font-bold text-slate-600 uppercase tracking-wider">
                            Imágenes en este lote ({group.items.length})
                          </p>
                        </div>
                        <div className="space-y-1.5">
                          {group.items.map((subItem) => {
                            const subDetailHref = `/platform/uploads/${subItem.id}`;
                            return (
                              <div
                                key={subItem.id}
                                className="flex flex-wrap items-center justify-between gap-2.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs"
                              >
                                <div className="flex min-w-0 flex-wrap items-center gap-2">
                                  <span className="font-semibold text-slate-700">
                                    {subItem.original_name}
                                  </span>
                                  {subItem.patient_id_dicom && (
                                    <span className="font-mono text-[11px] text-slate-500 bg-slate-100 px-2 py-0.5 rounded">
                                      {subItem.patient_id_dicom}
                                    </span>
                                  )}
                                </div>
                                <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
                                  {subItem.blind_pending ? (
                                    <BlindPendingBadge />
                                  ) : (
                                    <>
                                      {subItem.ai_score !== null && (
                                        <span className="font-bold text-slate-700">
                                          {(subItem.ai_score * 100).toFixed(1)}%
                                        </span>
                                      )}
                                      <RiskBadge level={subItem.ai_risk_level as RiskLevel | null} />
                                    </>
                                  )}
                                  <StatusBadge status={subItem.upload_status} />
                                  <Link
                                    href={subDetailHref}
                                    className="text-brand-primary hover:underline font-semibold"
                                  >
                                    Ver detalle
                                  </Link>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    </TableCell>
                  </TableRow>
                )}
              </React.Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
